// pnpm umami:local: a self-hosted Umami on this machine, for seeing what openleaf sends it and what
// its reports make of it. Never Umami Cloud: every URL it uses is loopback, and it refuses any other.
//
//   pnpm umami:local up      Umami (official image) and Postgres in Docker, on 127.0.0.1:3100 only;
//                            a website "openleaf-local" with its goals and funnel; the Cloud tracker
//                            copy (tests/e2e/fixtures/umami-script.js) served on 127.0.0.1:3101 and
//                            pointed at the local Umami; and `pnpm dev:local` on 127.0.0.1:3200 with
//                            analytics on. Ctrl+C stops the dev server; Umami keeps its data.
//   pnpm umami:local data    Empties the website, then drives known visitors through the running app
//                            (Playwright, Chromium), and checks Umami's numbers and reports against
//                            the expected ones below. --out <dir> keeps the API answers and screenshots.
//   pnpm umami:local down    Removes the containers, their network and the data volume.
//
// The dashboard: http://127.0.0.1:3100, login admin / umami (this local container's default, nothing
// else's). Umami asks to change it at the first login in a browser; the API takes it as it is.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { ROOT } from './local-db.mjs';

// Umami 3.5.1, as ghcr.io/umami-software/umami:latest was on 2026-12-13
const UMAMI_IMAGE = 'ghcr.io/umami-software/umami@sha256:3a7d6bc4a873db874c0674fd38cddb2507d416dc7beccacd19e2d196d02222a0';
// postgres:15-alpine, as on 2026-12-13
const POSTGRES_IMAGE = 'postgres@sha256:d8b7ec839863b06e7767043b78fe457abac4a467d515669f33db72fa6a232f0d';
const NAMES = {
  network: 'openleaf-umami-local',
  volume: 'openleaf-umami-local-data',
  db: 'openleaf-umami-local-db',
  app: 'openleaf-umami-local',
};
const UMAMI = 'http://127.0.0.1:3100';
const TRACKER = 'http://127.0.0.1:3101';
const APP = 'http://127.0.0.1:3200';
const WEBSITE = 'openleaf-local';
const LOGIN = { username: 'admin', password: 'umami' };
const TRACKER_FILE = path.join(ROOT, 'tests', 'e2e', 'fixtures', 'umami-script.js');
// The funnel window, in minutes: the owner's Cloud funnel uses the same (REPORT.md)
const FUNNEL_WINDOW = 60;
const FUNNEL = [
  { type: 'path', value: '/info' },
  { type: 'event', value: 'address-open' },
  { type: 'event', value: 'first-edit' },
  { type: 'event', value: 'long-session' },
];
const GOALS = ['first-edit', 'address-open'];

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}(\/|$)/;

function fail(message) {
  console.error(`umami:local: ${message}`);
  process.exit(1);
}

/** Every URL this tool sends to or serves must be loopback */
function loopback(url) {
  if (!LOOPBACK.test(url)) fail(`refusing ${url}: only loopback URLs`);
  return url;
}

function docker(args, { quiet = false } = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8' });
  if (result.error) fail(`docker isn't available: ${result.error.message}`);
  if (result.status !== 0 && !quiet) fail(`docker ${args.join(' ')}: ${result.stderr.trim()}`);
  return result;
}

const exists = (kind, name) => docker([kind, 'inspect', name], { quiet: true }).status === 0;
const running = (name) => docker(['inspect', '-f', '{{.State.Running}}', name], { quiet: true }).stdout.trim() === 'true';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function api(method, route, { token, body, query } = {}) {
  const url = new URL(loopback(`${UMAMI}${route}`));
  for (const [key, value] of Object.entries(query ?? {})) {
    url.searchParams.set(key, typeof value === 'string' ? value : JSON.stringify(value));
  }
  const response = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function waitFor(url, label, seconds = 120) {
  for (let i = 0; i < seconds * 2; i += 1) {
    try {
      const response = await fetch(loopback(url));
      if (response.ok) return;
    } catch {
      // not yet
    }
    await sleep(500);
  }
  fail(`${label} did not answer on ${url}`);
}

async function startUmami() {
  if (!exists('network', NAMES.network)) docker(['network', 'create', NAMES.network]);
  if (!exists('volume', NAMES.volume)) docker(['volume', 'create', NAMES.volume]);
  if (!exists('container', NAMES.db)) {
    docker(['run', '-d', '--name', NAMES.db, '--network', NAMES.network,
      '-e', 'POSTGRES_DB=umami', '-e', 'POSTGRES_USER=umami', '-e', 'POSTGRES_PASSWORD=umami',
      '-e', 'TZ=UTC', '-v', `${NAMES.volume}:/var/lib/postgresql/data`, POSTGRES_IMAGE]);
  } else if (!running(NAMES.db)) docker(['start', NAMES.db]);
  // Umami exits if its database doesn't answer when it starts
  for (let i = 0; docker(['exec', NAMES.db, 'pg_isready', '-U', 'umami', '-d', 'umami'], { quiet: true }).status !== 0; i += 1) {
    if (i > 120) fail(`${NAMES.db} did not get ready`);
    await sleep(500);
  }
  if (!exists('container', NAMES.app)) {
    docker(['run', '-d', '--name', NAMES.app, '--network', NAMES.network,
      // Loopback only: nothing outside this machine can reach it
      '-p', '127.0.0.1:3100:3000',
      '-e', `DATABASE_URL=postgresql://umami:umami@${NAMES.db}:5432/umami`,
      '-e', 'APP_SECRET=openleaf-local-umami-only-not-a-secret-0123456789',
      // Headless browsers look like bots, and Umami would drop their visits
      '-e', 'DISABLE_BOT_CHECK=1',
      '-e', 'DISABLE_TELEMETRY=1',
      UMAMI_IMAGE]);
  } else if (!running(NAMES.app)) docker(['start', NAMES.app]);
  await waitFor(`${UMAMI}/api/heartbeat`, 'Umami');
}

async function login() {
  // Umami creates the admin user while it migrates, which can end after the heartbeat answers
  for (let i = 0; ; i += 1) {
    try {
      return (await api('POST', '/api/auth/login', { body: LOGIN })).token;
    } catch (error) {
      if (i > 60) throw error;
      await sleep(1000);
    }
  }
}

/** The local website, its goals and its funnel, created if missing */
async function website(token) {
  const list = await api('GET', '/api/websites', { token, query: { pageSize: '100' } });
  let site = (list.data ?? list).find((one) => one.name === WEBSITE);
  if (!site) site = await api('POST', '/api/websites', { token, body: { name: WEBSITE, domain: 'localhost' } });
  const range = { startDate: '2026-01-01T00:00:00.000Z', endDate: '2027-12-31T00:00:00.000Z' };
  const goals = await api('GET', `/api/websites/${site.id}/goals`, { token });
  for (const value of GOALS) {
    if ((goals.data ?? goals).some((goal) => goal.name === value)) continue;
    await api('POST', `/api/websites/${site.id}/goals`, {
      token, body: { name: value, parameters: { ...range, type: 'event', value } },
    });
  }
  const funnels = await api('GET', `/api/websites/${site.id}/funnels`, { token });
  if (!(funnels.data ?? funnels).some((funnel) => funnel.name === 'writers')) {
    await api('POST', `/api/websites/${site.id}/funnels`, {
      token, body: { name: 'writers', parameters: { ...range, window: FUNNEL_WINDOW, steps: FUNNEL } },
    });
  }
  return site;
}

/** Serves the Cloud tracker copy, as production loads it from Umami Cloud */
function serveTracker() {
  const code = fs.readFileSync(TRACKER_FILE);
  const server = http.createServer((request, response) => {
    if (request.url !== '/script.js') {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }).end(code);
  });
  server.listen(3101, '127.0.0.1');
  return server;
}

async function up(args) {
  // The app stays on 127.0.0.1:3200: its host and port are not for changing
  if (args.some((arg) => /^(-H|--hostname|-p|--port)(=|$)/.test(arg))) fail('up takes no host or port');
  await startUmami();
  const token = await login();
  const site = await website(token);
  const tracker = serveTracker();
  const umami = { websiteId: site.id, scriptUrl: loopback(`${TRACKER}/script.js`), hostUrl: loopback(UMAMI) };
  console.log(`umami:local: Umami at ${UMAMI} (admin / umami), website ${site.id}`);
  console.log(`umami:local: the app at ${APP}, sending to it`);
  const dev = spawn(process.execPath, [path.join(ROOT, 'scripts', 'dev-local.mjs'),
    '-H', '127.0.0.1', '-p', '3200', ...args], {
    cwd: ROOT,
    env: { ...process.env, OPENLEAF_LOCAL_UMAMI: JSON.stringify(umami) },
    stdio: 'inherit',
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => dev.kill(signal));
  dev.on('exit', (code, signal) => {
    tracker.close();
    process.exit(code ?? (signal ? 1 : 0));
  });
}

function down() {
  for (const name of [NAMES.app, NAMES.db]) docker(['rm', '-f', '-v', name], { quiet: true });
  docker(['network', 'rm', NAMES.network], { quiet: true });
  docker(['volume', 'rm', NAMES.volume], { quiet: true });
  const left = [NAMES.app, NAMES.db].filter((name) => exists('container', name));
  if (left.length || exists('volume', NAMES.volume)) fail(`could not remove ${left.join(', ')}`);
  console.log('umami:local: containers, network and volume removed');
}

// The scripted data set ------------------------------------------------------------------------------

const UTM = (campaign) => `utm_source=ads&utm_medium=cpc&utm_campaign=${campaign}`;

/**
 * The visitors, each in a browser of its own (its own Umami session: Umami tells visitors apart by
 * IP and user agent, and here they share the IP). What each does is in EXPECTED's comments.
 */
const VISITORS = [
  { id: 1, campaign: 'a', steps: ['form-typed', 'write', 'equation', 'table', 'wait-5-minutes', 'write'] },
  { id: 2, campaign: 'a', steps: ['form-random', 'write'] },
  { id: 3, campaign: 'a', steps: ['form-typed'] },
  { id: 4, campaign: 'a', steps: ['info-link-katex'] },
  { id: 5, campaign: 'b', steps: ['form-typed', 'write', 'code', 'checklist'] },
  { id: 6, campaign: 'b', steps: ['nav-github', 'nav-logo', 'nav-info'] },
  { id: 7, campaign: null, steps: ['direct', 'write', 'inline-equation'] },
];

/** What Umami must report for VISITORS, worked out by hand before the first run */
const EXPECTED = {
  // 7 landings, the 4 pages the form opened, the 2 tabs visitor 6 opens from the navbar (a new
  // document, /info), and one more: the empty box opens / , which redirects to a new name, and the
  // tracker counts the new page once per change of address (before 0.9.0 too)
  pageviews: 14,
  visitors: 7,
  events: {
    'address-open': 4, // visitors 1, 2, 3, 5
    'first-edit': 4, // 1, 2, 5, 7
    'long-session': 1, // 1
    'feature-use': 6, // 1: slash-menu, equation, table; 5: code, checklist; 7: inline-equation
    'info-link': 1, // 4
    'nav-github': 1, // 6
    'nav-logo': 1, // 6
    'nav-info': 1, // 6
  },
  properties: {
    'address-open.page': { info: 4 },
    'address-open.how': { typed: 3, random: 1 },
    'first-edit.state': { new: 4 },
    'feature-use.kind': { 'slash-menu': 1, equation: 1, table: 1, code: 1, checklist: 1, 'inline-equation': 1 },
    'info-link.to': { katex: 1 },
  },
  goals: { 'first-edit': { num: 4, total: 7 }, 'address-open': { num: 4, total: 7 } },
  // /info: 1-6; address-open: 1, 2, 3, 5; first-edit: 1, 2, 5; long-session: 1
  funnel: [6, 4, 3, 1],
  // Landing pageviews by campaign (the UTM report counts pageviews; one landing per visitor here), and
  // the visitors who wrote, by campaign: the Attribution report, first
  // click, on first-edit. Tags are on the landing pageview only, so the UTM report filtered to the
  // event finds none, and last click (a later, clean pageview) none either
  utm: { all: { a: 4, b: 2 }, 'first-edit': { a: 2, b: 1 } },
};

/** Hosts of the requests refused because they would have left the machine, and how many */
const blocked = {};

async function visit(browser, visitor, userAgent) {
  const context = await browser.newContext({ userAgent: `${userAgent} openleaf-visitor-${visitor.id}` });
  // Nothing leaves the machine, even a link a visitor follows
  await context.route((url) => !LOOPBACK.test(url.href), (route) => {
    const { host } = new URL(route.request().url());
    blocked[host] = (blocked[host] ?? 0) + 1;
    return route.abort('blockedbyclient');
  });
  const page = await context.newPage();
  const settle = () => page.waitForTimeout(1200);
  const editor = page.locator('.editor-input[contenteditable="true"]');
  const ready = async () => {
    await editor.waitFor();
    await page.waitForFunction(() => typeof window.umami === 'object');
    await settle();
  };
  const type = async (text) => {
    await page.keyboard.type(text, { delay: 20 });
    await settle();
  };
  const form = async (name) => {
    await page.locator('.address-form-example').waitFor();
    await page.locator('.address-form-input').click();
    if (name) await page.keyboard.type(name, { delay: 20 });
    await page.keyboard.press('Enter');
    await page.waitForURL((url) => url.pathname !== '/info');
    await ready();
  };
  if (visitor.steps.includes('wait-5-minutes')) await page.clock.install();
  if (visitor.campaign) {
    await page.goto(loopback(`${APP}/info?${UTM(visitor.campaign)}`));
    await page.waitForFunction(() => typeof window.umami === 'object');
    await page.locator('.address-form-example').waitFor();
    await settle();
  }
  for (const step of visitor.steps) {
    switch (step) {
      case 'direct':
        await page.goto(loopback(`${APP}/`));
        await ready();
        break;
      case 'form-typed':
        await form(`umami-local-${Date.now().toString(36)}-${visitor.id}`);
        break;
      case 'form-random':
        await form('');
        break;
      case 'write':
        await editor.click();
        await page.keyboard.press('ControlOrMeta+End');
        await type(' written by a visitor');
        break;
      case 'equation':
        await page.keyboard.press('Enter');
        await type('/display');
        await page.keyboard.press('Enter');
        await type('a+b');
        await page.keyboard.press('Enter');
        await settle();
        break;
      case 'table':
        await page.keyboard.press('Enter');
        await type('/2x2');
        await page.keyboard.press('Enter');
        await settle();
        await editor.click({ position: { x: 5, y: 5 } });
        break;
      case 'code':
        await page.keyboard.press('Enter');
        await type('```');
        await type('let a = 1;');
        break;
      case 'checklist':
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ControlOrMeta+End');
        await page.keyboard.press('Enter');
        await type('[] task');
        break;
      case 'inline-equation':
        await type(' $x$ ');
        break;
      case 'wait-5-minutes':
        await page.clock.fastForward(5 * 60_000);
        await settle();
        break;
      case 'info-link-katex': {
        const opened = context.waitForEvent('page');
        await page.locator('.editor-input a[href*="katex"]').first().click();
        await (await opened).close();
        await settle();
        break;
      }
      case 'nav-github':
      case 'nav-logo':
      case 'nav-info': {
        const link = {
          'nav-github': 'a[aria-label="openleaf on GitHub"]',
          'nav-logo': '.navbar-logo a',
          'nav-info': 'a[aria-label="How does it work?"]',
        }[step];
        const opened = context.waitForEvent('page');
        await page.locator(link).click();
        const tab = await opened;
        // A tab of the app counts its own pageview before it goes
        if (step !== 'nav-github') {
          await tab.waitForFunction(() => typeof window.umami === 'object');
          await tab.waitForTimeout(1500);
        }
        await tab.close();
        await settle();
        break;
      }
      default:
        throw new Error(`unknown step ${step}`);
    }
  }
  // Idle sends go within 2 s
  await page.waitForTimeout(3000);
  await context.close();
}

/** Counts of a property's values, as { value: count } */
function valuesOf(rows) {
  return Object.fromEntries((rows ?? []).map((row) => [row.value, Number(row.total ?? row.count ?? row.y)]));
}

async function data(args) {
  const outIndex = args.indexOf('--out');
  const out = outIndex >= 0 ? path.resolve(args[outIndex + 1]) : null;
  if (out) fs.mkdirSync(out, { recursive: true });
  const save = (name, value) => {
    if (out) fs.writeFileSync(path.join(out, name), typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
  };
  if (!running(NAMES.app)) fail('Umami is not running: start `pnpm umami:local up` first');
  await waitFor(`${APP}/robots.txt`, 'the app (pnpm umami:local up)', 300);
  const token = await login();
  const site = await website(token);
  await api('POST', `/api/websites/${site.id}/reset`, { token });

  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch();
  const userAgent = await (async () => {
    const page = await browser.newPage();
    const agent = await page.evaluate(() => navigator.userAgent);
    await page.close();
    return agent;
  })();
  const startAt = Date.now() - 60_000;
  // The first visit also waits for next dev to compile each page
  for (const visitor of VISITORS) {
    console.log(`umami:local: visitor ${visitor.id} (${visitor.campaign ? `campaign ${visitor.campaign}` : 'direct'}): ${visitor.steps.join(', ')}`);
    await visit(browser, visitor, userAgent);
  }
  await sleep(3000);
  const endAt = Date.now() + 60_000;
  const range = { startAt: String(startAt), endAt: String(endAt) };
  const w = `/api/websites/${site.id}`;
  const get = (route, query = {}) => api('GET', `${w}${route}`, { token, query: { ...range, ...query } });

  const actual = {};
  const raw = {};
  raw.stats = await get('/stats');
  actual.pageviews = Number(raw.stats.pageviews?.value ?? raw.stats.pageviews);
  actual.visitors = Number(raw.stats.visitors?.value ?? raw.stats.visitors);
  raw.events = await get('/metrics', { type: 'event' });
  actual.events = Object.fromEntries(raw.events.map((row) => [row.x, Number(row.y)]));
  actual.properties = {};
  for (const key of Object.keys(EXPECTED.properties)) {
    const [eventName, propertyName] = key.split('.');
    raw[`values ${key}`] = await get('/event-data/values', { eventName, propertyName });
    actual.properties[key] = valuesOf(raw[`values ${key}`]);
  }
  actual.goals = {};
  for (const value of GOALS) {
    raw[`goal ${value}`] = await get('/goals/stats', { type: 'event', value });
    const { num, total } = raw[`goal ${value}`];
    actual.goals[value] = { num: Number(num), total: Number(total) };
  }
  raw.funnel = await get('/funnels/stats', { window: String(FUNNEL_WINDOW), steps: FUNNEL });
  actual.funnel = raw.funnel.map((step) => Number(step.visitors));
  raw['utm all'] = await get('/utm/metrics', { type: 'utm_campaign' });
  // Recorded for the report: empty, as the event rows carry no tags
  raw['utm filtered to event first-edit'] = await get('/utm/metrics', { type: 'utm_campaign', event: 'first-edit' });
  raw['attribution first-click first-edit'] = await get('/attribution', { model: 'first-click', type: 'event', step: 'first-edit' });
  raw['attribution last-click first-edit'] = await get('/attribution', { model: 'last-click', type: 'event', step: 'first-edit' });
  const byCampaign = (rows) => Object.fromEntries(rows.map((row) => [row.utm ?? row.x ?? row.name, Number(row.views ?? row.visitors ?? row.y ?? row.value)]));
  actual.utm = {
    all: byCampaign(raw['utm all']),
    'first-edit': byCampaign(raw['attribution first-click first-edit'].utm_campaign),
  };
  raw['event-data events'] = await get('/event-data/events');
  save('api.json', raw);
  save('blocked-requests.json', blocked);
  console.log(`umami:local: requests refused as not loopback: ${JSON.stringify(blocked)}`);
  save('expected.json', EXPECTED);
  save('actual.json', actual);

  // Expected against actual, one line each
  const lines = [];
  let failed = 0;
  const compare = (label, want, got) => {
    const same = JSON.stringify(want) === JSON.stringify(got);
    if (!same) failed += 1;
    lines.push(`| ${label} | ${JSON.stringify(want)} | ${JSON.stringify(got)} | ${same ? 'ok' : 'DIFFERS'} |`);
  };
  const sorted = (value) => Object.fromEntries(Object.entries(value ?? {}).sort(([a], [b]) => a.localeCompare(b)));
  compare('pageviews', EXPECTED.pageviews, actual.pageviews);
  compare('visitors', EXPECTED.visitors, actual.visitors);
  for (const name of Object.keys(EXPECTED.events)) compare(`event ${name}`, EXPECTED.events[name], actual.events[name]);
  compare('no other events', [], Object.keys(actual.events).filter((name) => !(name in EXPECTED.events)));
  for (const key of Object.keys(EXPECTED.properties)) {
    compare(`property ${key}`, sorted(EXPECTED.properties[key]), sorted(actual.properties[key]));
  }
  for (const value of GOALS) compare(`goal ${value}`, EXPECTED.goals[value], actual.goals[value]);
  compare(`funnel ${FUNNEL.map((step) => step.value).join(' > ')} (${FUNNEL_WINDOW} min)`, EXPECTED.funnel, actual.funnel);
  compare('utm_campaign, landing pageviews (UTM report)', sorted(EXPECTED.utm.all), sorted(actual.utm.all));
  compare('utm_campaign of first-edit (attribution, first click)', sorted(EXPECTED.utm['first-edit']), sorted(actual.utm['first-edit']));
  const table = ['| Check | Expected | Actual | |', '|---|---|---|---|', ...lines].join('\n');
  console.log(table);
  save('expected-vs-actual.md', `${table}\n`);

  if (out) {
    // The dashboard, as the owner will see it in Umami Cloud
    const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    await context.route((url) => !LOOPBACK.test(url.href), (route) => route.abort('blockedbyclient'));
    await context.addInitScript((auth) => {
      localStorage.setItem('umami.auth', JSON.stringify(auth));
    }, token);
    const page = await context.newPage();
    const shots = [
      ['dashboard', `${w.replace('/api', '')}`],
      ['events', `${w.replace('/api', '')}/events`],
      ['goals', `${w.replace('/api', '')}/goals`],
      ['funnels', `${w.replace('/api', '')}/funnels`],
      ['utm', `${w.replace('/api', '')}/utm`],
    ];
    for (const [name, route] of shots) {
      try {
        await page.goto(loopback(`${UMAMI}${route}`));
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(1500);
        // Umami asks to change the default password over every page; the picture is of the report
        await page.evaluate(() => {
          for (const dialog of document.querySelectorAll('[role="dialog"]')) {
            let layer = dialog;
            while (layer.parentElement && layer.parentElement !== document.body) layer = layer.parentElement;
            layer.remove();
          }
          // The dialog hid the rest of the page from assistive technology and input while open
          for (const hidden of document.querySelectorAll('[aria-hidden="true"], [inert]')) {
            hidden.removeAttribute('aria-hidden');
            hidden.removeAttribute('inert');
          }
        });
        await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
      } catch (error) {
        console.error(`umami:local: no screenshot of ${name}: ${error.message}`);
      }
    }
    await context.close();
  }
  await browser.close();
  if (failed) fail(`${failed} check(s) differ from the expected numbers`);
  console.log('umami:local: every number is as expected');
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'up') await up(rest);
else if (command === 'data') await data(rest);
else if (command === 'down') down();
else fail('usage: pnpm umami:local up | data [--out <dir>] | down');
