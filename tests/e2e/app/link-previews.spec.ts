/*
 * Link previews (0.12.0): the card a chat app shows for an openleaf link. A document's card has its
 * own title and text, by the content rules (server/preview.ts), cut at a word with "…"; /, /info,
 * the 404 page and pages with nothing of their own get the general card; every card has the one
 * static image. The page, its tab title and noindex don't change. / sends preview fetchers and
 * crawlers to /info, and everyone else to a new page as before. Still one read per load, no write.
 *
 * Cards are read from the HTML as a chat app gets it (WhatsApp's fetcher unless said otherwise),
 * with every tag taken from the page's <head>.
 */
import { createHash } from 'node:crypto';

import { AGENT_EXAMPLES, BROWSER_EXAMPLES, requestAs } from '../support/agents';
import { newSlug, putRow } from '../support/db';
import {
  autolink, br, cell, code, doc, equation, heading, hr, li, link, list, p, quote, table, tableOf,
  text,
} from '../support/doc';
import { ENV } from '../support/env';
import { LogRecord, records, waitForRecords } from '../support/logs';
import { scenario } from '../support/scenario';
import { App, DynamoProxy, startApp, startDynamoProxy } from '../support/servers';
import { expect, test } from '../support/test';

const SITE = 'https://www.openleaf.xyz';
// The agreed wording and image (owner, 2026-12-18), character for character
const GENERAL_TITLE = 'openleaf: notes in seconds';
const GENERAL_DESCRIPTION = 'The easiest online notepad: open any address and write. No sign-up, with Markdown, '
  + 'tables, code and LaTeX built in.';
const IMAGE_PATH = '/link-preview/opengraph-image.png';
const IMAGE_URL = `${SITE}${IMAGE_PATH}`;
const IMAGE_ALT = 'openleaf: A notepad at any address';
const IMAGE_SHA256 = '23dcadf06c86e055b32615a61cf7a882fd0795977692f22a276bcfcb0040d6a7';
const INFO_TITLE = 'openleaf: free online notepad and rich text editor, no signup';
const NOT_FOUND_TITLE = 'openleaf | not available';

// As WhatsApp's documentation shows it (support/agents.ts)
const WHATSAPP = AGENT_EXAMPLES.find((example) => example.name === 'WhatsApp (and Signal)')!.userAgent;
const CHROME = BROWSER_EXAMPLES[0].userAgent;

const TITLE_MAX = 60;
const DESCRIPTION_MAX = 155;

// Reading a card ---------------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', '#39': '\'', '#x27': '\'' };
const decodeEntities = (value: string) => value.replace(/&(#?\w+);/g, (all, name) => ENTITIES[name] ?? all);

interface Card {
  status: number;
  /** The <title> */
  title: string;
  /** Every meta tag in <head>, by its property or name (each must appear once) */
  tags: Record<string, string>;
  /** The meta tags in <head>, raw, in order */
  raw: string[];
  html: string;
}

/** A page as a user agent gets it, and the card its <head> holds */
async function cardOf(path: string, userAgent: string | null = WHATSAPP): Promise<Card> {
  const headers: Record<string, string> = {};
  if (userAgent !== null) headers['user-agent'] = userAgent;
  const response = await fetch(new URL(path, ENV.baseURL), { headers, redirect: 'manual' });
  const html = await response.text();
  const head = /<head>([\s\S]*?)<\/head>/.exec(html)?.[1] ?? '';
  const raw = head.match(/<meta [^>]*>/g) ?? [];
  const tags: Record<string, string> = {};
  const robots: string[] = [];
  for (const tag of raw) {
    const key = /(?:property|name)="([^"]*)"/.exec(tag)?.[1];
    const content = /content="([^"]*)"/.exec(tag)?.[1];
    if (key === undefined || content === undefined) continue;
    // On a 404 page Next.js adds a robots tag of its own ("noindex"), as in 0.11.0
    if (key === 'robots') robots.push(decodeEntities(content));
    else expect(tags, `${key} appears once in <head>`).not.toHaveProperty([key]);
    tags[key] = decodeEntities(content);
  }
  if (robots.length) tags.robots = robots.join(' + ');
  const title = decodeEntities(/<title>([\s\S]*?)<\/title>/.exec(head)?.[1] ?? '');
  return { status: response.status, title, tags, raw, html };
}

/** The title and description a card shows */
const textOf = (card: Card) => ({ title: card.tags['og:title'], description: card.tags['og:description'] });

/** A document stored with this content (null: a row with no content), and its card */
async function cardFor(
  content: object | null,
  options: { slug?: string; readOnly?: boolean } = {},
) {
  const slug = options.slug ?? newSlug();
  const readOnly = options.readOnly ?? false;
  await putRow({ slug: slug.toLowerCase(), content, read_only: readOnly }, { compressed: true });
  const card = await cardOf(`/${slug}`);
  expect(card.status).toBe(200);
  return { slug, card, ...textOf(card) };
}

const graphemes = (value: string) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)]
  .map(({ segment }) => segment);

/**
 * A cut, checked by its rules: whole graphemes of the text, then "…"; at most `max` graphemes in
 * all; and at a word's end (the text goes on with a space), unless the text's first word is
 * longer than the room
 */
function expectCutAtWord(cut: string, full: string, max: number) {
  expect(cut.endsWith('…')).toBe(true);
  const kept = cut.slice(0, -1);
  expect(graphemes(cut).length).toBeLessThanOrEqual(max);
  expect(full.startsWith(kept)).toBe(true);
  // Never inside a grapheme: the kept part is the text's first graphemes, whole
  const all = graphemes(full);
  expect(graphemes(kept)).toEqual(all.slice(0, graphemes(kept).length));
  // At a word: what follows is a space
  expect(full[kept.length]).toBe(' ');
  // And as long as it can be: the next word would not fit
  const next = full.indexOf(' ', kept.length + 1);
  const longer = next < 0 ? full : full.slice(0, next);
  expect(graphemes(longer).length + 1).toBeGreaterThan(max);
}

// The tags ----------------------------------------------------------------------------------------

test('link previews: a document has every card tag in its head, its own title and noindex as before', async () => {
  const slug = newSlug();
  const { card } = await cardFor(doc(heading(1, 'Trip plan'), p('Day one: museums.')), { slug });
  expect(card.title).toBe(`openleaf | ${slug}`);
  expect(card.tags).toMatchObject({
    'robots': 'noindex, nofollow',
    'og:title': 'Trip plan',
    'og:description': 'Day one: museums.',
    'og:url': `${SITE}/${slug}`,
    'og:site_name': 'openleaf',
    'og:locale': 'en_US',
    'og:type': 'website',
    'og:image': IMAGE_URL,
    'og:image:width': '1200',
    'og:image:height': '630',
    'og:image:type': 'image/png',
    'og:image:alt': IMAGE_ALT,
    'twitter:card': 'summary_large_image',
    'twitter:title': 'Trip plan',
    'twitter:description': 'Day one: museums.',
    'twitter:image': IMAGE_URL,
    'twitter:image:alt': IMAGE_ALT,
  });
  // Search engines' description is the site's, as before; the card's text is only in og: and twitter:
  expect(card.tags.description).toBe('openleaf is a free, open-source online notepad and rich text editor. '
    + 'Open any URL and write, no account needed: Markdown, tables, code and LaTeX equations.');
  expect(card.html).not.toContain('application/ld+json');
  expect(card.html).not.toContain('rel="canonical"');
});

test('link previews: a browser gets the same head as a chat app, card tags included', async () => {
  const slug = newSlug();
  await putRow({ slug, content: doc(heading(1, 'Same for all'), p('text')) }, { compressed: true });
  const asChat = await cardOf(`/${slug}`);
  const asBrowser = await cardOf(`/${slug}`, CHROME);
  expect(asBrowser.title).toBe(asChat.title);
  expect(asBrowser.tags).toEqual(asChat.tags);
});

test.describe('link previews: every preview fetcher finds the card in <head>', () => {
  for (const example of AGENT_EXAMPLES.filter((one) => one.agent === 'preview')) {
    test(`${example.name}`, async () => {
      const slug = newSlug();
      await putRow({ slug, content: doc(heading(1, 'Shared page'), p('Its text')) }, { compressed: true });
      const card = await cardOf(`/${slug}`, example.userAgent);
      expect(card.status).toBe(200);
      expect(textOf(card)).toEqual({ title: 'Shared page', description: 'Its text' });
      expect(card.tags['og:image']).toBe(IMAGE_URL);
    });
  }
});

test('link previews: the image\'s URL serves the approved 1200×630 PNG', async () => {
  const response = await fetch(new URL(IMAGE_PATH, ENV.baseURL), { headers: { 'user-agent': WHATSAPP } });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/png');
  const bytes = Buffer.from(await response.arrayBuffer());
  // PNG's signature, then IHDR: width and height
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(bytes.subarray(12, 16).toString('ascii')).toBe('IHDR');
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1200, 630]);
  // The very file the owner approved: never re-rendered or recompressed
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(IMAGE_SHA256);
});

// The content rules: one test per row of the agreed table ---------------------------------------

test('link previews rule: a page that starts with a heading has it as the title, and the text after it as the description', async () => {
  expect(await cardFor(doc(heading(2, 'Trip plan'), p('Day one: museums.'), p('Day two: the coast.'))))
    .toMatchObject({ title: 'Trip plan', description: 'Day one: museums. Day two: the coast.' });
});

test('link previews rule: text before a heading further down: the first line is the title, the text after it the description', async () => {
  expect(await cardFor(doc(p('Notes from Monday'), heading(1, 'Budget'), p('Rent and food'))))
    .toMatchObject({ title: 'Notes from Monday', description: 'Budget Rent and food' });
});

test('link previews rule: one short line is the title, with the general description', async () => {
  expect(await cardFor(doc(p('Call the bank')))).toMatchObject({ title: 'Call the bank', description: GENERAL_DESCRIPTION });
});

test('link previews rule: one long paragraph: its first sentence is the title, and the rest the description, cut with …', async () => {
  const rest = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
  const { title, description } = await cardFor(doc(p(`We met at noon. ${rest}`)));
  expect(title).toBe('We met at noon.');
  expectCutAtWord(description, rest, DESCRIPTION_MAX);
});

test('link previews rule: a first sentence may end with "!" or "?" too', async () => {
  const rest = Array.from({ length: 12 }, (_, i) => `word${i}`).join(' ');
  expect(await cardFor(doc(p(`What a day! ${rest}`)))).toMatchObject({ title: 'What a day!', description: rest });
  expect(await cardFor(doc(p(`Where do we meet? ${rest}`)))).toMatchObject({ title: 'Where do we meet?', description: rest });
});

test('link previews rule: one long paragraph with no sentence that fits: about 60 characters cut at a word, with …, and the rest after it', async () => {
  const words = Array.from({ length: 40 }, (_, i) => `word${i}`);
  const full = words.join(' ');
  const { title, description } = await cardFor(doc(p(full)));
  expectCutAtWord(title, full, TITLE_MAX);
  // The description goes on where the title stopped, cut in its turn
  const kept = title.slice(0, -1);
  expectCutAtWord(description, full.slice(kept.length + 1), DESCRIPTION_MAX);
  // A first sentence longer than the title is not used
  const long = `${'Long sentence '.repeat(6)}ends here. Then more text follows on.`;
  const second = await cardFor(doc(p(long)));
  expectCutAtWord(second.title, long, TITLE_MAX);
});

test('link previews rule: a bulleted or numbered list first: the first item is the title, the next items joined with " · "', async () => {
  expect(await cardFor(doc(list('bullet', li(1, 'Milk'), li(2, 'Eggs'), li(3, 'Bread')))))
    .toMatchObject({ title: 'Milk', description: 'Eggs · Bread' });
  expect(await cardFor(doc(list('number', li(1, 'Plan'), li(2, 'Build'), li(3, 'Ship')))))
    .toMatchObject({ title: 'Plan', description: 'Build · Ship' });
});

test('link previews rule: a checklist: the first item is the title, the next items joined with " · "', async () => {
  const checked = (value: number, label: string) => ({ ...li(value, label), checked: true });
  expect(await cardFor(doc(list('check', checked(1, 'Pack'), li(2, 'Book taxi'), li(3, 'Water plants')))))
    .toMatchObject({ title: 'Pack', description: 'Book taxi · Water plants' });
});

test('link previews rule: a quote first is the title, and the text after it the description', async () => {
  expect(await cardFor(doc(quote('Less is more'), p('A note on design'))))
    .toMatchObject({ title: 'Less is more', description: 'A note on design' });
});

test('link previews rule: code blocks are skipped: the next text is used', async () => {
  expect(await cardFor(doc(code('const a = 1;\nconst b = 2;', 'js'), p('Setup notes'), code('rm -rf build'), p('Then run it'))))
    .toMatchObject({ title: 'Setup notes', description: 'Then run it' });
});

test('link previews rule: only a table: the page\'s name is the title, and the header cells joined with " · " the description', async () => {
  const slug = newSlug();
  expect(await cardFor(doc(table([['Name', 'Age', 'City'], ['Ann', '31', 'Pune']])), { slug }))
    .toMatchObject({ title: slug, description: 'Name · Age · City' });
});

test('link previews rule: an inline equation in text gives its LaTeX as typed', async () => {
  expect(await cardFor(doc(p('Area is ', equation('\\pi r^2'), ' here'), p('and ', equation('e^{i\\pi}'), ' too'))))
    .toMatchObject({ title: 'Area is \\pi r^2 here', description: 'and e^{i\\pi} too' });
});

test('link previews rule: only block equations, divider lines or empty lines: the page\'s name and the general description', async () => {
  const slug = newSlug();
  expect(await cardFor(doc(p(equation('E = mc^2', false)), hr(), p(), p(), equation('x^2', false)), { slug }))
    .toMatchObject({ title: slug, description: GENERAL_DESCRIPTION });
});

test('link previews rule: an empty page has its name as the title, with the general description', async () => {
  const slug = newSlug();
  expect(await cardFor(doc(p()), { slug }))
    .toMatchObject({ title: slug, description: GENERAL_DESCRIPTION });
  // A row with no content at all
  const bare = newSlug();
  expect(await cardFor(null, { slug: bare }))
    .toMatchObject({ title: bare, description: GENERAL_DESCRIPTION });
});

test('link previews rule: a page never saved has its name as the title, with the general description', async () => {
  const slug = newSlug();
  const card = await cardOf(`/${slug}`);
  expect(card.status).toBe(200);
  expect(textOf(card)).toEqual({ title: slug, description: GENERAL_DESCRIPTION });
});

test('link previews rule: a pasted link only: the link\'s text is the title, with the general description', async () => {
  expect(await cardFor(doc(p(autolink('https://example.com/a/b')))))
    .toMatchObject({ title: 'https://example.com/a/b', description: GENERAL_DESCRIPTION });
  expect(await cardFor(doc(p(link('https://example.com', 'Our wiki')))))
    .toMatchObject({ title: 'Our wiki', description: GENERAL_DESCRIPTION });
});

test('link previews rule: Hindi, Arabic and emoji are cut by visible character, never inside one', async () => {
  const hindi = 'नमस्ते दुनिया, यह क्षेत्र हिंदी में लिखा गया एक लंबा शीर्षक है जो साठ अक्षरों से अधिक है, '
    + 'और इसलिए इसे किसी शब्द पर काटा जाना चाहिए';
  expect(graphemes(hindi).length).toBeGreaterThan(TITLE_MAX);
  expectCutAtWord((await cardFor(doc(heading(1, hindi)))).title, hindi, TITLE_MAX);

  const arabic = 'مَرْحَبًا بِكُمْ فِي هٰذِهِ الصَّفْحَةِ الطَّوِيلَةِ جِدًّا الَّتِي تَحْتَوِي عَلَى عُنْوَانٍ أَطْوَلَ مِنْ سِتِّينَ حَرْفًا';
  expect(graphemes(arabic).length).toBeGreaterThan(TITLE_MAX);
  expectCutAtWord((await cardFor(doc(heading(1, arabic)))).title, arabic, TITLE_MAX);

  // Emoji with skin tones and ZWJ sequences: each is one visible character
  const emoji = Array.from({ length: 30 }, () => '👍🏽 👨‍👩‍👧‍👦').join(' ');
  expect(graphemes(emoji).length).toBeGreaterThan(TITLE_MAX);
  expectCutAtWord((await cardFor(doc(heading(1, emoji)))).title, emoji, TITLE_MAX);
});

test('link previews rule: a word with no spaces longer than the limit is cut hard, with …', async () => {
  expect((await cardFor(doc(heading(1, 'x'.repeat(100))))).title).toBe(`${'x'.repeat(TITLE_MAX - 1)}…`);
  expect((await cardFor(doc(heading(1, '👨‍👩‍👧‍👦'.repeat(70))))).title).toBe(`${'👨‍👩‍👧‍👦'.repeat(TITLE_MAX - 1)}…`);
  expect((await cardFor(doc(heading(1, '👍🏽'.repeat(70))))).title).toBe(`${'👍🏽'.repeat(TITLE_MAX - 1)}…`);
  expect((await cardFor(doc(heading(1, 'T'), p('y'.repeat(300))))).description).toBe(`${'y'.repeat(DESCRIPTION_MAX - 1)}…`);
});

test('link previews rule: an encoded name is shown decoded', async () => {
  const slug = `nlp%40ia-${newSlug()}`;
  const card = await cardOf(`/${slug}`);
  expect(card.status).toBe(200);
  expect(textOf(card)).toEqual({ title: `nlp@ia-${slug.slice('nlp%40ia-'.length)}`, description: GENERAL_DESCRIPTION });
  const hindi = `${encodeURIComponent('नोट्स')}-${newSlug()}`;
  expect(textOf(await cardOf(`/${hindi}`)).title).toBe(decodeURIComponent(hindi));
});

test('link previews: a name is decoded once, and its card\'s address keeps ?, # and % in the name', async () => {
  const id = newSlug();
  const twice = await cardOf(`/a%3Fb%2541-${id}`);
  expect(twice.status).toBe(200);
  expect(twice.tags['og:title']).toBe(`a?b%41-${id}`);
  expect(twice.tags['og:url']).toBe(`${SITE}/a%3Fb%2541-${id}`);
  expect((await cardOf(`/x%23y-${id}`)).tags['og:url']).toBe(`${SITE}/x%23y-${id}`);
  expect((await cardOf(`/nlp%40ia-${id}`)).tags['og:url']).toBe(`${SITE}/nlp%40ia-${id}`);
});

test('link previews rule: a read-only page follows the same rules', async () => {
  expect(await cardFor(doc(heading(1, 'Locked notes'), p('Read only')), { readOnly: true }))
    .toMatchObject({ title: 'Locked notes', description: 'Read only' });
});

// Cuts --------------------------------------------------------------------------------------------

test('link previews cut: text that fits exactly is never given …, one character more is cut at a word', async () => {
  const exact = 'x'.repeat(TITLE_MAX);
  expect((await cardFor(doc(heading(1, exact)))).title).toBe(exact);
  const over = `${'abcd '.repeat(12)}a`;
  expect(graphemes(over)).toHaveLength(TITLE_MAX + 1);
  expect((await cardFor(doc(heading(1, over)))).title).toBe(`${'abcd '.repeat(12).trim()}…`);

  const description = 'y'.repeat(DESCRIPTION_MAX);
  expect((await cardFor(doc(heading(1, 'T'), p(description)))).description).toBe(description);
  const longer = `${'abcd '.repeat(31)}a`;
  expect(graphemes(longer)).toHaveLength(DESCRIPTION_MAX + 1);
  expect((await cardFor(doc(heading(1, 'T'), p(longer)))).description).toBe(`${'abcd '.repeat(31).trim()}…`);
});

test('link previews cut: a long list item is cut at a word, and a long name with no spaces is cut hard', async () => {
  const long = 'The quarterly planning meeting notes for the design and engineering teams';
  const { title } = await cardFor(doc(list('bullet', li(1, long), li(2, 'next'))));
  expectCutAtWord(title, long, TITLE_MAX);
  const name = `${'name-'.repeat(20)}${newSlug()}`;
  expect((await cardOf(`/${name}`)).tags['og:title']).toBe(`${name.slice(0, TITLE_MAX - 1)}…`);
});

test('link previews cut: a block too long to read whole never splits a character, and adds no … where nothing was cut', async () => {
  // Over 2,000 UTF-16 units of wide emoji (11 units each): the kept text ends on a whole one
  const family = '👨🏽‍👩🏽‍👧🏽‍👦🏽';
  const { title } = await cardFor(doc(heading(1, `${family.repeat(120)}`), p('Short text.')));
  expect(title).toBe(`${family.repeat(TITLE_MAX - 1)}…`);
  const wide = await cardFor(doc(heading(1, 'T'), p(Array.from({ length: 120 }, () => family).join(' '))));
  expect(graphemes(wide.description).slice(0, -1).every((g) => g === family || g === ' ')).toBe(true);
  // A heading over 2,000 characters: the text after it is whole, with no …
  expect((await cardFor(doc(heading(1, 'h'.repeat(2100)), p('Short text.')))).description).toBe('Short text.');
});

test('link previews text: a name of spaces only is shown as typed', async () => {
  const card = await cardOf('/%20%20');
  expect(card.status).toBe(200);
  expect(card.tags['og:title']).toBe('%20%20');
  expect(card.tags['og:url']).toBe(`${SITE}/%20%20`);
});

// Text --------------------------------------------------------------------------------------------

test('link previews text: whitespace collapses, line breaks and tabs are spaces, formatting is ignored', async () => {
  const tab = { ...text('\t'), type: 'tab' };
  expect(await cardFor(doc(heading(1, 'Line  one', br(), 'line\ttwo'), p(text('bold', 1), tab, text('italic', 2), '   end'))))
    .toMatchObject({ title: 'Line one line two', description: 'bold italic end' });
});

test('link previews text: ", <, & and new lines are escaped in the tags', async () => {
  const { card, title, description } = await cardFor(doc(heading(1, 'Say "hi" <b>&amp; co'), p('a\nb </title> & "c"')));
  expect(title).toBe('Say "hi" <b>&amp; co');
  expect(description).toBe('a b </title> & "c"');
  const titleTag = card.raw.find((tag) => tag.includes('property="og:title"'))!;
  expect(titleTag).toContain('content="Say &quot;hi&quot; &lt;b&gt;&amp;amp; co"');
  expect(card.html).not.toContain('<b>&amp;');
});

test('link previews text: a very long page gives the same card as its start', async () => {
  const blocks = Array.from({ length: 5000 }, (_, i) => p(`Paragraph number ${i} of a long page`));
  const long = await cardFor(doc(heading(1, 'Long page'), ...blocks));
  const short = await cardFor(doc(heading(1, 'Long page'), ...blocks.slice(0, 8)));
  expect({ title: long.title, description: long.description })
    .toEqual({ title: short.title, description: short.description });
  expect(long.description.endsWith('…')).toBe(true);
});

test('link previews text: unknown and malformed nodes are skipped, and never break the page', async () => {
  const content = {
    root: {
      type: 'root',
      children: [
        // What the editor's loading already accepts (a block whose children are not a list fails
        // the page before any card is made, as in 0.11.0: see REPORT.md)
        { type: 'youtube', videoID: 'x' },
        { type: 'paragraph' },
        { type: 'paragraph', children: [{ type: 'text', text: 42 }, { type: 'mystery', text: 'hidden' }] },
        { type: 'quote', children: [{ type: 'link' }, { type: 'equation', inline: true }] },
        { type: 'heading', tag: 'h1', children: [text('Real title')] },
        { type: 'table', children: [{ type: 'tablerow' }, { type: 'tablerow', children: [{ type: 'tablecell' }] }] },
        { type: 'list', listType: 'bullet', children: [{ type: 'listitem' }, { type: 'listitem', children: [] }] },
        { type: 'code' },
        p('Real text'),
      ],
    },
  };
  expect(await cardFor(content)).toMatchObject({ title: 'Real title', description: 'Real text' });
});

test('link previews text: a nested list gives its items in order', async () => {
  const nested = list('bullet', li(1, 'Fruit'), { ...li(2), children: [list('bullet', li(1, 'Apple'), li(2, 'Pear'))] }, li(3, 'Veg'));
  expect(await cardFor(doc(nested))).toMatchObject({ title: 'Fruit', description: 'Apple · Pear · Veg' });
});

test('link previews text: a table\'s header cells, else its header column, else its first row', async () => {
  const slug = newSlug();
  const column = tableOf([[cell([p('Mon')], 2), cell([p('gym')])], [cell([p('Tue')], 2), cell([p('rest')])]]);
  expect(await cardFor(doc(column), { slug })).toMatchObject({ title: slug, description: 'Mon · Tue' });
  const plain = tableOf([[cell([p('a')]), cell([p('b')])], [cell([p('c')]), cell([p('d')])]]);
  const other = newSlug();
  expect(await cardFor(doc(plain), { slug: other })).toMatchObject({ title: other, description: 'a · b' });
  // Text after a table is the title; the table's header cells follow it
  expect(await cardFor(doc(table([['Name', 'Age'], ['Ann', '31']]), p('People'), table([['Day', 'Plan']]))))
    .toMatchObject({ title: 'People', description: 'Day · Plan' });
});

// The general card --------------------------------------------------------------------------------

/** The general card's tags, with the image */
function expectGeneralCard(card: Card, url?: string) {
  expect(card.tags).toMatchObject({
    'og:title': GENERAL_TITLE,
    'og:description': GENERAL_DESCRIPTION,
    'og:site_name': 'openleaf',
    'og:type': 'website',
    'og:locale': 'en_US',
    'og:image': IMAGE_URL,
    'og:image:width': '1200',
    'og:image:height': '630',
    'og:image:alt': IMAGE_ALT,
    'twitter:card': 'summary_large_image',
    'twitter:title': GENERAL_TITLE,
    'twitter:description': GENERAL_DESCRIPTION,
    'twitter:image': IMAGE_URL,
  });
  if (url) expect(card.tags['og:url']).toBe(url);
  else expect(card.tags).not.toHaveProperty(['og:url']);
}

test('link previews: the info page has the general card, its title, canonical URL and no robots tag as before', async () => {
  const card = await cardOf('/info');
  expect(card.status).toBe(200);
  expect(card.title).toBe(INFO_TITLE);
  expectGeneralCard(card, `${SITE}/info`);
  expect(card.tags).not.toHaveProperty(['robots']);
  expect(card.html).toContain(`<link rel="canonical" href="${SITE}/info"/>`);
});

test('link previews: the 404 page has the general card, its title and noindex as before', async () => {
  for (const path of ['/a/path/no/route/serves', `/${'x'.repeat(2100)}`, '/ads.txt', '/Humans.TXT']) {
    const card = await cardOf(path);
    expect(card.status, path).toBe(404);
    expect(card.title, path).toBe(NOT_FOUND_TITLE);
    expect(card.tags.robots.split(' + '), path).toContain('noindex, nofollow');
    expectGeneralCard(card);
  }
});

// / for chat apps and crawlers --------------------------------------------------------------------

/** Where / sends this user agent, and the path of that address */
async function homeAs(userAgent: string | null, query = '') {
  const answer = await requestAs(userAgent, `/${query}`);
  expect(answer.status).toBe(307);
  const location = new URL(String(answer.headers.location), 'http://x');
  return { answer, location, path: location.pathname };
}

/** The home.redirect record of a request from this user agent, and no slug.create from it */
async function expectSentToInfo(userAgent: string) {
  let found: LogRecord[] = [];
  await expect.poll(async () => {
    found = (await records({ event: 'home.redirect' })).filter((record) => record.attributes.user_agent === userAgent.slice(0, 200));
    return found.length;
  }, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(found[0].attributes).toMatchObject({ to: 'info' });
  // No name was picked for it
  expect((await records({ event: 'slug.create' })).filter((record) => record.attributes.user_agent === userAgent.slice(0, 200)))
    .toEqual([]);
  return found[0];
}

test.describe('link previews /: preview fetchers, search and AI crawlers go to /info, with no new page', () => {
  for (const example of AGENT_EXAMPLES.filter((one) => ['preview', 'search', 'ai-crawler'].includes(one.agent))) {
    test(`${example.agent}: ${example.name}`, async () => {
      const { path, location } = await homeAs(example.userAgent);
      expect(path).toBe('/info');
      expect(location.search).toBe('');
      const record = await expectSentToInfo(example.userAgent);
      expect(record.attributes.agent).toBe(example.agent);
    });
  }
});

test('link previews /: each redirect to /info is logged once, as home.redirect', async () => {
  // A user agent no other test sends: still WhatsApp's fetcher by its first word
  const userAgent = `${WHATSAPP} ${newSlug()}`;
  expect((await homeAs(userAgent)).path).toBe('/info');
  const record = await expectSentToInfo(userAgent);
  expect(record.attributes).toEqual({ event: 'home.redirect', to: 'info', agent: 'preview', user_agent: userAgent });
  expect((await records({ event: 'home.redirect' })).filter((one) => one.attributes.user_agent === userAgent))
    .toHaveLength(1);
});

test.describe('link previews /: every browser gets a new page, as before, never /info', () => {
  for (const example of BROWSER_EXAMPLES) {
    test(`browser: ${example.name}`, async () => {
      const { path } = await homeAs(example.userAgent);
      expect(path).not.toBe('/info');
      const [record] = await waitForRecords({ slug: path.slice(1), event: 'slug.create' });
      expect(record.attributes.agent).toBe('browser');
    });
  }
});

test.describe('link previews /: AI users, scripts, other bots and no header get a new page, as before', () => {
  const others = AGENT_EXAMPLES.filter((one) => !['preview', 'search', 'ai-crawler'].includes(one.agent));
  for (const { agent, name, userAgent } of [...others, { agent: 'none', name: 'no User-Agent header', userAgent: null }]) {
    test(`${agent}: ${name}`, async () => {
      const { path } = await homeAs(userAgent);
      expect(path).not.toBe('/info');
      const [record] = await waitForRecords({ slug: path.slice(1), event: 'slug.create' });
      expect(record.attributes.agent).toBe(agent);
    });
  }
});

test('link previews /: the general card is what a chat app shows for openleaf.xyz', async () => {
  const { location } = await homeAs(WHATSAPP);
  expectGeneralCard(await cardOf(location.pathname), `${SITE}/info`);
});

test('link previews /: ad parameters survive both ways, other parameters are dropped', async () => {
  const query = '?utm_source=reddit&utm_campaign=launch&gclid=abc&other=drop';
  const kept = '?utm_source=reddit&utm_campaign=launch&gclid=abc';
  const bot = await homeAs(WHATSAPP, query);
  expect(`${bot.path}${bot.location.search}`).toBe(`/info${kept}`);
  const person = await homeAs(CHROME, query);
  expect(person.path).not.toBe('/info');
  expect(person.location.search).toBe(kept);
});

test('link previews /: no cache may keep its answer: it differs by user agent', async () => {
  for (const userAgent of [WHATSAPP, CHROME, null]) {
    const { answer } = await homeAs(userAgent);
    const cacheControl = String(answer.headers['cache-control']);
    expect(cacheControl, String(userAgent)).toContain('no-store');
    expect(cacheControl, String(userAgent)).toContain('private');
  }
});

/** What DynamoDB Local itself reports for a call (as in logging/dynamo.spec.ts) */
async function unitsReported(operation: string, body: object): Promise<number | undefined> {
  const response = await fetch(ENV.dbURL, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-amz-json-1.0',
      'x-amz-target': `DynamoDB_20120810.${operation}`,
      authorization: 'AWS4-HMAC-SHA256 Credential=local/20260101/ap-south-1/dynamodb/aws4_request'
        + ', SignedHeaders=host, Signature=0',
    },
    body: JSON.stringify({ TableName: ENV.table, ReturnConsumedCapacity: 'TOTAL', ...body }),
  });
  return (await response.json()).ConsumedCapacity?.CapacityUnits;
}

// One read per load, no writes --------------------------------------------------------------------

test.describe('link previews: one read per load', () => {
  // One server of the build, reaching DynamoDB Local through a proxy that counts calls
  test.describe.configure({ mode: 'default' });
  let proxy: DynamoProxy;
  let app: App;

  test.beforeAll(async () => {
    proxy = await startDynamoProxy();
    app = await startApp({ AWS_ENDPOINT_URL: proxy.url, AWS_ENDPOINT_URL_DYNAMODB: proxy.url });
  });

  test.afterAll(async () => {
    await app?.stop();
    await proxy?.close();
  });

  for (const [who, userAgent] of [['a browser', CHROME], ['a chat app\'s preview fetcher', WHATSAPP]] as const) {
    test(`a page load by ${who}: one read, one document.load with the read's units, no write`, async () => {
      const slug = newSlug();
      await putRow({ slug, content: doc(heading(1, 'Counted'), p('once')) }, { compressed: true });
      const response = await fetch(`${app.url}/${slug}`, { headers: { 'user-agent': userAgent } });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('content="Counted"');
      expect(proxy.calls(slug).map((call) => call.op)).toEqual(['GetItem']);
      // A request's records are sent together, once its page is: one batch holds them all
      const [loaded] = await waitForRecords({ slug, event: 'document.load' });
      expect(await records({ slug, event: 'document.load' })).toHaveLength(1);
      expect(await records({ slug, event: 'document.save' })).toHaveLength(0);
      // The units of that one read, as 0.11.0 logged them, and who asked
      expect(loaded.attributes.rcu).toBeGreaterThan(0);
      expect(loaded.attributes).toMatchObject({ found: true, read_only: false });
      if (userAgent === CHROME) {
        expect(loaded.attributes.agent).toBe('browser');
        expect(loaded.attributes).not.toHaveProperty('user_agent');
      } else {
        expect(loaded.attributes).toMatchObject({ agent: 'preview', user_agent: WHATSAPP });
      }
    });
  }

  test('a page load logs the units of one read of the document, as before', async () => {
    // A document over 4 KB, so that one read costs more than one unit
    const slug = newSlug();
    await putRow({ slug, content: doc(heading(1, 'Big'), ...Array.from({ length: 400 }, (_, i) => p(`line ${i} ${'z'.repeat(40)}`))) });
    for (const userAgent of [CHROME, WHATSAPP]) {
      expect((await fetch(`${app.url}/${slug}`, { headers: { 'user-agent': userAgent } })).status).toBe(200);
    }
    expect(proxy.calls(slug).map((call) => call.op)).toEqual(['GetItem', 'GetItem']);
    const loads = await waitForRecords({ slug, event: 'document.load' }, { count: 2 });
    expect(loads).toHaveLength(2);
    // What DynamoDB Local reports for one read of it, as the page reads (logging/dynamo.spec.ts)
    const one = await unitsReported('GetItem', { Key: { slug: { S: slug }, version: { N: '1' } }, ConsistentRead: true });
    expect(one).toBeGreaterThan(1);
    expect(loads.map((load) => load.attributes.rcu)).toEqual([one, one]);
  });

  test('/ as a chat app reads nothing; as a browser, one read as before', async () => {
    const before = proxy.all().length;
    const bot = await fetch(app.url, { redirect: 'manual', headers: { 'user-agent': WHATSAPP } });
    expect(bot.status).toBe(307);
    expect(new URL(bot.headers.get('location')!, app.url).pathname).toBe('/info');
    expect(proxy.all().length).toBe(before);
    const person = await fetch(app.url, { redirect: 'manual', headers: { 'user-agent': CHROME } });
    expect(person.status).toBe(307);
    expect(proxy.all().slice(before).map((call) => call.op)).toEqual(['GetItem']);
  });

  test('the info page, the 404 page, reserved and too-long names and the image read nothing', async () => {
    const before = proxy.all().length;
    for (const path of ['/info', '/Info', '/ads.txt', '/a/b/c', `/${'x'.repeat(2100)}`, IMAGE_PATH]) {
      await fetch(`${app.url}${path}`, { headers: { 'user-agent': WHATSAPP } });
    }
    expect(proxy.all().length).toBe(before);
  });
});

// Scenarios ---------------------------------------------------------------------------------------

scenario('link previews: a page written and shared shows its own card in a chat app', async (ed) => {
  await ed.type('# Trip to Goa');
  await ed.press('Enter');
  await ed.type('Flights on Friday, then the beach.');
  await ed.saved();
  const card = await cardOf(`/${ed.slug}`);
  return ['og:title', 'og:description', 'og:image', 'twitter:card']
    .map((key) => `${key}=${JSON.stringify(card.tags[key])}`).join('\n');
});
