/*
 * Who made a request (0.11.0): document.load, slug.create, page.not_found, document.save and
 * legacy-save carry `agent`, the kind of visitor its User-Agent header names, and `user_agent`, that
 * header cut to 200 characters, for anything but a browser. Every example is a real user agent,
 * with its source (support/agents.ts). server/agent.ts holds the lists.
 */
import { AGENT_EXAMPLES, BROWSER_EXAMPLES, requestAs } from '../support/agents';
import { newSlug, putRow } from '../support/db';
import { doc, p } from '../support/doc';
import { LogRecord, records, waitForRecords } from '../support/logs';
import { scenario } from '../support/scenario';
import { expect, test } from '../support/test';

const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const CURL = 'curl/8.7.1';

/** Opens a new document as this user agent (null: no header), and returns its document.load */
async function loadAs(userAgent: string | null): Promise<LogRecord> {
  const slug = newSlug();
  expect((await requestAs(userAgent, `/${slug}`)).status).toBe(200);
  const [record] = await waitForRecords({ slug, event: 'document.load' });
  return record;
}

// Rules ------------------------------------------------------------------------------------------

test.describe('each kind of visitor, by a real user agent, on document.load', () => {
  for (const example of AGENT_EXAMPLES) {
    test(`${example.agent}: ${example.name}`, async () => {
      const record = await loadAs(example.userAgent);
      expect(record.attributes.agent).toBe(example.agent);
      expect(record.attributes.user_agent).toBe(example.userAgent.slice(0, 200));
    });
  }
});

test('every kind of agent but browser and none has a real example', () => {
  const kinds = new Set(AGENT_EXAMPLES.map((example) => example.agent));
  expect([...kinds].sort()).toEqual([
    'ai-crawler', 'ai-user', 'bot', 'monitor', 'preview', 'scanner', 'script', 'search', 'seo',
  ]);
});

test('a request without a User-Agent header is none, with no user_agent', async () => {
  const record = await loadAs(null);
  expect(record.attributes.agent).toBe('none');
  expect(record.attributes).not.toHaveProperty('user_agent');
});

test('a blank User-Agent header is none, with no user_agent', async () => {
  const record = await loadAs('   ');
  expect(record.attributes.agent).toBe('none');
  expect(record.attributes).not.toHaveProperty('user_agent');
});

test.describe('browsers are browser, and their user agent is never logged', () => {
  for (const example of BROWSER_EXAMPLES) {
    test(`browser: ${example.name}`, async () => {
      const record = await loadAs(example.userAgent);
      expect(record.attributes.agent).toBe('browser');
      expect(record.attributes).not.toHaveProperty('user_agent');
      // Nowhere in what was sent, in any field
      expect(record.request.body).not.toContain(JSON.stringify(example.userAgent).slice(1, -1));
    });
  }
});

test('the test browsers themselves are browser, with no user_agent', async ({ ed }) => {
  await ed.open();
  const [record] = await waitForRecords({ slug: ed.slug, event: 'document.load' });
  expect(record.attributes.agent).toBe('browser');
  expect(record.attributes).not.toHaveProperty('user_agent');
});

test('a user agent over 200 characters is logged as its first 200', async () => {
  const long = `${GOOGLEBOT} ${'x'.repeat(300 - GOOGLEBOT.length - 1)}`;
  expect(long).toHaveLength(300);
  const record = await loadAs(long);
  expect(record.attributes.agent).toBe('search');
  expect(record.attributes.user_agent).toBe(long.slice(0, 200));
  expect(String(record.attributes.user_agent)).toHaveLength(200);
});

test('a user agent naming two kinds of agent always gets the same one, the more specific', async () => {
  // iMessage names three preview fetchers in one user agent (isbot's fixtures; Apple documents none)
  const imessage = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) '
    + 'Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0';
  // KakaoTalk's fetcher names facebookexternalhit too (both preview)
  const kakao = 'facebookexternalhit/1.1; kakaotalk-scrap/1.0; +https://devtalk.kakao.com/t/scrap/33984';
  // Googlebot rendering in a headless Chrome (isbot's fixtures): search, not script
  const rendering = 'Mozilla/5.0 (Android 11; CPH2269 Build/RP1A.200720.011; 30; REL) AppleWebKit/537.36 '
    + '(KHTML, like Gecko) HeadlessChrome/123.0.6312.118 Mobile Safari/537.36 (compatible; Googlebot/2.1; '
    + '+http://www.google.com/bot.html)';
  for (let round = 0; round < 2; round += 1) {
    expect((await loadAs(imessage)).attributes.agent).toBe('preview');
    expect((await loadAs(kakao)).attributes.agent).toBe('preview');
    expect((await loadAs(rendering)).attributes.agent).toBe('search');
  }
});

test('matching ignores case', async () => {
  expect((await loadAs('GOOGLEBOT/2.1 (+HTTP://WWW.GOOGLE.COM/BOT.HTML)')).attributes.agent).toBe('search');
  expect((await loadAs('CURL/8.7.1')).attributes.agent).toBe('script');
});

// Each of the five events, as a bot, a browser and with no header --------------------------------

const VISITORS = [
  ['a bot', CURL, 'script'],
  ['a browser', BROWSER_EXAMPLES[0].userAgent, 'browser'],
  ['no header', null, 'none'],
] as const;

/** Checks the visitor fields of a record */
function expectVisitor(record: LogRecord, userAgent: string | null, agent: string): void {
  expect(record.attributes.agent).toBe(agent);
  if (agent === 'browser' || agent === 'none') expect(record.attributes).not.toHaveProperty('user_agent');
  else expect(record.attributes.user_agent).toBe(userAgent);
}

/** A first save of a new document, as a tab sends it */
function saveBody(slug: string): string {
  return JSON.stringify({ slug, tab: 'agent-tab', seq: 1, revision: null, content: doc(p('saved by an agent')) });
}

for (const [who, userAgent, agent] of VISITORS) {
  test.describe(`the five events carry the fields, from ${who}`, () => {
    test(`slug.create from ${who}`, async () => {
      const answer = await requestAs(userAgent, '/');
      expect(answer.status).toBe(307);
      const slug = new URL(String(answer.headers.location), 'http://x').pathname.slice(1);
      const [record] = await waitForRecords({ slug, event: 'slug.create' });
      expectVisitor(record, userAgent, agent);
    });

    test(`document.load from ${who}`, async () => {
      expectVisitor(await loadAs(userAgent), userAgent, agent);
    });

    test(`page.not_found from ${who}`, async () => {
      const slug = `${newSlug()}${'a'.repeat(2100)}`;
      expect((await requestAs(userAgent, `/${slug}`)).status).toBe(404);
      const [record] = await waitForRecords({ slug: slug.slice(0, 200), event: 'page.not_found' });
      expectVisitor(record, userAgent, agent);
    });

    test(`document.save from ${who}`, async () => {
      const slug = newSlug();
      const answer = await requestAs(userAgent, '/api/documents', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: saveBody(slug),
      });
      expect(answer.status).toBe(200);
      const [record] = await waitForRecords({ slug, event: 'document.save' });
      expect(record.attributes.status).toBe('saved');
      expectVisitor(record, userAgent, agent);
    });

    test(`legacy-save from ${who}`, async () => {
      const slug = newSlug();
      const answer = await requestAs(userAgent, `/${slug}`, {
        method: 'POST',
        headers: { 'next-action': 'x'.repeat(42), 'content-type': 'text/plain;charset=UTF-8', accept: 'text/x-component' },
        body: JSON.stringify([slug, doc(p('saved by an old tab')), false, true]),
      });
      expect(answer.status).toBe(204);
      const [record] = await waitForRecords({ slug, event: 'legacy-save' });
      expect(record.attributes.result).toBe('saved');
      expectVisitor(record, userAgent, agent);
    });
  });
}

test('a refused save still says who sent it', async () => {
  // An invalid save names no document: its record is found by a user agent no other test sends
  const userAgent = `${GOOGLEBOT} ${newSlug()}`;
  const answer = await requestAs(userAgent, '/api/documents', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ slug: 'x' }),
  });
  expect(answer.status).toBe(400);
  let found: LogRecord[] = [];
  await expect.poll(async () => {
    found = (await records({ event: 'document.save' })).filter((record) => record.attributes.user_agent === userAgent);
    return found.length;
  }, { timeout: 15_000 }).toBe(1);
  expect(found[0].attributes).toMatchObject({ status: 'invalid', agent: 'search', user_agent: userAgent });
  expect(found[0].attributes).not.toHaveProperty('slug');
});

test('other events don\'t get the fields: save.unreadable and request.error from a script', async () => {
  const slug = newSlug();
  await putRow({ slug, content_gz: Buffer.from('damaged') });
  expect((await requestAs(CURL, `/${slug}`)).status).toBe(500);
  const [unreadable] = await waitForRecords({ slug, event: 'save.unreadable' });
  expect(unreadable.attributes).toEqual({ event: 'save.unreadable', slug });
  let errors: LogRecord[] = [];
  await expect.poll(async () => {
    errors = (await records({ event: 'request.error' })).filter((record) => record.attributes.path === `/${slug}`);
    return errors.length;
  }, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(errors[0].attributes).not.toHaveProperty('agent');
  expect(errors[0].attributes).not.toHaveProperty('user_agent');
});

// Scenarios: what visitors do, and the records it gives -------------------------------------------

test.describe(() => {
  // WhatsApp's link preview fetcher: it opens the page like a browser, and is logged as a preview
  // As WhatsApp's documentation shows it (developers.facebook.com, WhatsApp link previews)
  const WHATSAPP = 'WhatsApp/2.22.20.72 A';
  test.use({ userAgent: WHATSAPP });

  scenario('logging: a link opened by a chat app\'s preview fetcher logs agent preview, and the page is the same', async (ed) => {
    const [record] = await waitForRecords({ slug: ed.slug, event: 'document.load' });
    expect(record.attributes).toMatchObject({ agent: 'preview', user_agent: WHATSAPP });
    return `document.load agent=${JSON.stringify(record.attributes.agent)} user_agent=${JSON.stringify(record.attributes.user_agent)}`;
  }, { persist: false });
});
