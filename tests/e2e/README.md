# End-to-end tests

The suite drives a production build of openleaf in Chromium, Firefox and WebKit, against DynamoDB Local. It proves that
what users do keeps working: typing, formatting, markdown, lists, links, code, equations, tables, the slash menu, the
clipboard, history, saving, read-only documents, URLs, the info page, printing (Save as PDF), what search engines read,
the server's defenses, documents saved by 0.3.0, the logs, the local tools, and the look.

**The rule: the baselines are what `main` does today.** A change that alters any recorded behavior fails until it is
re-recorded on purpose, reviewed, and explained in the PR.

## Run

You need Docker (Docker Desktop on a Mac) and bash. Nothing else is installed or started by hand.

```bash
pnpm test:e2e                                  # everything, all 3 browsers (about 45 minutes on 8 CPUs)
pnpm test:e2e --project=chromium               # one browser
pnpm test:e2e --grep "table"                   # tests whose title matches
pnpm test:e2e tests/e2e/editor/code.spec.ts    # one file
pnpm test:e2e --grep @B8                       # one tag
```

Any `playwright test` argument passes through. Write `--grep`, not `-g`: Volta's `pnpm` refuses any command with
`-g`. A tag like `@B1` also matches `@B10`-`@B18`; write `--grep "@B1\b"` for exactly one.

The command builds a runner image (the first time downloads about 2 GB), copies the working tree into a container (tracked and new files, never ignored ones or env files), installs,
builds, starts DynamoDB Local, a local log receiver and the app, runs Playwright, and returns its exit code. Uncommitted changes are tested.

Results:
- `tests/e2e/playwright-report/index.html`: the HTML report. Open it with `npx playwright show-report tests/e2e/playwright-report`.
- `tests/e2e/test-results/`: the JSON report, failure screenshots and diffs, and `logs/` (install, build, app).

Both are ignored by git.

`E2E_WORKERS` changes the number of workers (default 6, measured on 8 CPUs and 8 GB: memory peaks near 5 GB).

Native runs, for debugging only. Start DynamoDB Local on 127.0.0.1:8000, then, in a shell with only local settings
(they take precedence over `.env.local`, which may point at production):

```bash
export AWS_ENDPOINT_URL_DYNAMODB=http://127.0.0.1:8000 AWS_REGION=ap-south-1 AWS_ACCESS_KEY_ID=local \
  AWS_SECRET_ACCESS_KEY=local DOCUMENTS_TABLE=openleaf-local-e2e NEXT_PUBLIC_UMAMI_WEBSITE_ID= NEXT_PUBLIC_UMAMI_SCRIPT_URL= \
  OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318 OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic%20ZmFrZTpmYWtl \
  VERCEL_ENV= VERCEL_GIT_COMMIT_SHA= VERCEL_REGION=
node tests/e2e/docker/create-table.mjs openleaf-local-e2e
node tests/e2e/docker/otlp-receiver.mjs &          # the local log receiver, on 127.0.0.1:4318
pnpm build && pnpm start -H 127.0.0.1 -p 4200     # then, in another terminal:
npx playwright test -c tests/e2e/playwright.config.ts --project=chromium --grep "<title>"
```

Fonts, pixels and some keys differ from Linux, so screenshots, element boxes and a few scenarios fail there; only
Docker results count.

## What is where

| Path | What it is for | What may change it |
| --- | --- | --- |
| `editor/` | Typing, formatting, markdown, lists, links, code, equations, tables, slash menu, clipboard, history, blocks | Any editor change: add tests with it |
| `saving/` | Autosave, reload, two tabs, read-only documents, empty values, the save log, how documents are stored (compressed since 0.5.0, and the formats before), saves that send only the changed blocks, the notices saving shows (too large stays until closed; a conflict closes by itself) | Changes to saving or the documents API |
| `server/` | Forged requests (`security`) and crafted requests that must not crash or stall (`hardening`), including crafted change sets | Server changes |
| `app/` | URLs and slugs (`/` keeps the UTM tags and ad click IDs on the new document's URL and drops other parameters); clean addresses (`clean-addresses`: once the page is up, every query parameter not in `KEPT_PARAMS` (none today) leaves the address bar, ad tags included, and Umami still gets the address as it arrived, once, on the first pageview, whether the app or the tracker loads first; it runs a copy of Umami's real tracker, `fixtures/umami-script.js`, through `support/umami.ts`, and catches what it sends; before-send passes every request that is not a pageview unchanged), Umami's custom events (`umami-events`, 0.9.0: with the variables empty nothing loads or is sent, the script tag's exact attributes; `track()`: the path where the action happened, sent when idle and never inside the key press or submit, nothing without a tracker or when it throws, events from before it loaded wait 15 s, 20 of a kind and 100 in all per tab, once-per rules across reloads and per document; `first-edit`, `long-session`, `feature-use` by every path, `address-open`, `info-link`, `save-pdf` (0.10.0: `how` button or browser, one per print, never two, the per-tab cap, nothing on the 404 page, the button prints inside its click and the event is sent outside it), the navbar's `data-umami-event` links, nothing typed or pasted ever in a request, events unchanged by before-send; scenarios record the events of an ad visitor, a writer and a 404 visitor; no latency: a send that never answers, or a tracker that throws or busy-waits, never slows typing, saving or navigating), the page around the editor (navbar links and the Save as PDF button, where they go, their tooltips, and icons that shrink on narrow screens), metadata, widths; the address form on the info and 404 pages (`address-form`: the title and the box above the editor in the info page's HTML, `give-it-a-try` in both pages' HTML, the example names typed in a loop, in order, letter by letter with a caret drawn in CSS right after the last letter, the last name shown longer before the loop starts again, two names in a row never sharing a word, still and without a caret with reduced motion, the box empties and stops when focused, the Enter tip, an empty box opens a random name, a name opens, Tab and → put nothing in, `info` allowed, crawler names and broken addresses refused; in the same tab on both pages, and Back comes back); the info page (`info`: its HTML holds the whole content, its links to openleaf go straight to `www`, the editor takes over with nothing moving, nothing is ever sent, the API refuses saves to it, other spellings redirect, no database read); what search engines read (`search`: sitemap, llms.txt, metadata, structured data, noindex on documents, icons); link previews (`link-previews`, 0.12.0: the card a chat app reads from a page's `<head>`, fetched as WhatsApp's fetcher: every Open Graph and Twitter tag, the same head for a browser, every preview fetcher of `support/agents.ts` finding it in `<head>`; one test per row of the content rules (a heading, text before a heading, one short line, a long paragraph's first sentence or word cut, lists and checklists joined with " · ", a quote, code skipped, only a table, inline equations, only block equations or dividers, empty and never-saved pages, a pasted link, Hindi, Arabic and emoji cut by visible character, long words cut hard, encoded names decoded, read-only pages); the cuts (an exact fit keeps no "…", one character more is cut at a word), whitespace, escaping of `"`, `<` and `&`, a very long page, unknown and malformed nodes, nested lists, a table's header cells; the general card on the info page, the 404 page and reserved and too-long names; the image's URL serves the approved 1200×630 PNG, byte for byte; `/` sends every `preview`, `search` and `ai-crawler` example to `/info` with `home.redirect` and no `slug.create`, and every browser example (desktop, mobile, in-app), `ai-user`, `script`, other bots and no header to a new page as before, ad parameters kept both ways, `Cache-Control` private and no-store; through a call-counting DynamoDB proxy: one read and one `document.load` (with that read's units) per page load by a browser or a chat app, no write, no read for `/` as a chat app, the info page or the 404 page; a scenario shares a page written in the editor); reserved names (`reserved-names`: names a route serves redirect to lowercase, names crawlers and browsers ask for answer 404, saves to any of them are refused before any database call); the 404 page (`not-found`: 404 for reserved, too-long and unrouted paths, Tab with a name typed moves on, names refused with a hint, Enter opens a name, the info page centred under the box as the only link; the address box itself is in `address-form`) | Page and routing changes |
| `tools/` | The local tools: `pnpm info:edit` and `pnpm info:save` (the round trip, and their refusal of any database but DynamoDB Local), and the environment `pnpm dev:local` gives the dev server (only local settings, whatever `.env.local` holds; analytics only for a loopback Umami that `pnpm umami:local` names, any other URL refused) | Changes to `scripts/` |
| `compat/` | Documents and clipboard contents saved by 0.3.0, which must keep opening and pasting | Only new old-format cases |
| `logging/` | The logs (0.6.0): server events (`server`), DynamoDB units, call counts and errors (`dynamo`), browser events (`browser`), what `/api/log` accepts (`api`), what logging must never do (`safety`), the first load (`first-load`), and who asked (`agent`, 0.11.0: `agent` and `user_agent` on `document.load`, `slug.create`, `page.not_found`, `document.save` and `legacy-save`; a real user agent for each list entry tested, from its operator's documentation or isbot's fixtures, each giving its kind and its user agent; no header and a blank one are `none`; desktop, mobile and in-app browsers are `browser` and their user agent is nowhere in what is sent; a user agent over 200 characters is cut; one naming two kinds always gets the same, more specific one; case is ignored; each of the five events from a bot, a browser and no header; other events get neither field; a scenario opens a document as WhatsApp's preview fetcher). The `server` scenarios leave `agent` out of their recorded notes and check it is `browser` instead | Logging changes, and any new event |
| `print/` | Save as PDF (0.10.0; where a document ends, 0.10.1). `button`: the navbar's button (first, before Info and GitHub; its exact icon, label, tooltip, size and colours; shown on documents, empty, read-only and the info page, before and after the editor takes over; hidden on the 404 page with nothing else moving; the logo and three icons fit at 200 to 1280 px; a click, Enter and Space print once; the title is the document's name while printing, by the button or the browser, and comes back; scenarios print with the button and with Ctrl/Cmd+P). `print`: print emulation in all 3 browsers at the width of A4's text (only the document, the colours, plain blocks, code, tables and their header row, equations, the page-break rules, nothing past the paper's edge, a screenshot), and what may be open when a print starts (menus, the /table input, a tooltip, a notice, selections, an equation being edited) or what a document may hold (empty, read-only, the info page, wide tables and equations, long addresses and words, deep lists and indents, right-to-left text, one long code block); where a document starts and ends (0.10.1): in WebKit nothing above its first line or below its last (Safari repeats no body spacing on each page), in Chromium and Firefox the 16 mm and 18 mm spacing as the body's cloned padding (each page keeping it is shown by the multi-page PDFs with no browser header or footer), and for each way a document can end (`DOCUMENT_ENDINGS`: code, a quote, a table, a list, a divider, a heading, a block equation, empty lines, a final line break, code or a table then the empty line the editor leaves) only the page's spacing below its last mark and its last words still printed; with the caret after a final divider (the editor's block cursor) the divider is still the last block; an empty line and a line break in the middle still print; a final heading keeps no room after it, a final divider asks to stay with the line before it (Chrome keeps it); nothing after a block equation in its paragraph takes room (Safari's caret marker included), while a line break typed after text in that paragraph still prints. The same print from any window (0.10.2): every element of the every-feature document has the same print styles at 320, 390, 430 and 639 px as at 1280 px (Safari applies the narrow window's rules, `max-sm:`, from the window's width while printing); lines that fill the paper's width leave the page no wider than the paper (a justified line's last space hangs past it unseen; Firefox shrank every page to fit it), while an equation too wide to break still widens it, so browsers still shrink the print to show it whole. `pdf`: real PDFs with the browser's own header and footer switched on: Chromium's (Chrome's print code, through the DevTools protocol) in the chromium project and Firefox's (its real print to its PDF printer) in the firefox project, each skipped in the other projects, as WebKit can't print to a file here: A4, every section in order, no header or footer on any page, and a control that finds them when the page leaves them room, links, the long table's header row on each page, a header row elsewhere never repeated, one long code block, an empty document, the page count, and each page as an image (Chromium's PDF viewer draws it: the full Chromium has one); Letter paper (every page Letter, every section, none blank); a phone-width window prints the same pages as a desktop one, and (0.10.2) a phone in the browser's device mode (Chrome's mobile view: a mobile viewport at 3 device pixels per CSS pixel, with touch; Firefox at 3) prints every page of the desktop's, as text and as images; justified text 3 px taller than a page's room goes on to a second page (prints at full size); and (0.10.1) each of `DOCUMENT_ENDINGS` on paper made to end 6 px below the document's last mark prints no page after it, on that paper, with its last words, and in Chromium a final divider with no room left goes over with the line before it (Firefox can't keep a block with the one before) | Print styles (`app/print.css`), `components/print`, the navbar |
| `visual/` | Screenshots of the editor, the info page (whole, at 1280 and 390 px, with reduced motion; its address box focused and with a name refused), the navbar's links hovered and focused, the notices, and the 404 page (empty, focused, a reserved name; at 1280 and 390 px, with reduced motion) | Intended look changes, and every change to `content/info.json` |
| `support/` | `test.ts` (fixtures), `editor.ts` (`ed`), `doc.ts` (document builders), `db.ts` (rows), `scenario.ts`, `env.ts` (guards), `logs.ts` (what the log receiver got), `agents.ts` (requests with exactly the User-Agent a test chooses, or none, and the real user agents of each kind), `servers.ts` (more servers of the build, and a DynamoDB proxy), `umami.ts` (Umami's tracker in a page, and what it sends), `print.ts` (the every-feature document, a window.print stand-in, Chromium's and Firefox's PDFs on any paper and window width, the ways a document can end and where its last mark is), `pdf.ts` (a PDF's pages, text and links, with zlib only) | Test infrastructure |
| `expected/<browser>.json` | Scenario baselines | Only `pnpm test:e2e:update` |
| `screenshots/<browser>/` | Screenshot baselines | Only `pnpm test:e2e:update` |
| `fixtures/` | Documents and clipboard data saved by 0.3.0; `umami-script.js`, a copy of Umami's tracker (clean addresses, Umami events, and `pnpm umami:local`) | Never: they are history. The tracker copy only to follow a new Umami tracker |
| `docker/` | The runner: image, compose file, `run.sh` (host), `inner.sh` (container) and `otlp-receiver.mjs` (the local log receiver) | Runner changes |
| `perf.mjs` | Typing latency and page load against a reference build | Perf method changes |

Each area file holds `scenario()`s, which record behavior, and plain `test()`s, which state rules with `expect`.
The test browser scrolls at once instead of smoothly, as animations are off for screenshots, so captures never catch a
scroll halfway. Firefox's system font fallback is synchronous, for the same reason. The navbar logo blinks (an SVG
`<animate>`, which disabling animations does not stop), so `visual/` serves it without its `<animate>` to every page of
a screenshot test's browser context, pages the test opens itself included: screenshots always show its first frame.
The app's own logo still blinks.
Steps that need platform-specific editing keys use `support/keys.ts` (delete a word, go to the line start...).

A scenario performs a user's steps, then records everything observable: the text, focus, caret, scroll, every element's
box and style, floating UI, the document tree, the saved row, what a reload shows, and console errors. Every run must
reproduce `expected/<browser>.json`. Element boxes and page scroll allow 1 px, and only console errors the baseline
does not have fail; styles and everything else must match exactly. A
paragraph's `textFormat` and `textStyle` are left out where it holds text (Lexical works them out from the text; see
`withoutDerivedTextFormat` in `support/tree.ts`).

## Adding tests

**A new feature:**
1. Add scenarios for what users do with it, in its area file (or a new file in its area).
2. Add plain `test()`s with explicit `expect`s for its rules, such as "a table never has more than 500 rows".
3. If it adds UI, add a screenshot in `visual/screenshots.spec.ts`.
4. Record: `pnpm test:e2e:update --grep "<new test names>"`. Look at every recorded entry and PNG, then commit them.

A new scenario or screenshot without a baseline fails with the command that records it.

**An existing feature you change that has no tests:** add tests for today's behavior first, on `main`'s behavior, and
record them. Then make the change, so that the tests show what it changed.

**A bug fix:** add a test in the area file, titled by the behavior it checks, that fails without the fix: write it
first, run it before fixing, and see it fail. Tag it with the GitHub issue: `test('pasting a URL over a word links the
word', { tag: '@issue-42' }, ...)` (open an issue if there is none; the `@B`/`@U` tags below are history and are not
continued). Add tests for what the fix must not break, and update or add a screenshot if the fix changes how
something looks.

**Helpers:**
- `ed` (`support/editor.ts`): `open`, `type`, `press`, `select`, `caretAfter`, `paste`, `copy`, `pick` (slash menu),
  `cell`, `tree`, `row`, `saved`, `doubleClick` (a double click with a person's timing, where the first click changes
  the layout)...
- `doc` builders (`support/doc.ts`): `doc(p('text'), heading(2, 'Title'), table([['a', 'b']]))`.
- `getRow`, `putRow`, `storedText` (`support/db.ts`): read and seed the local table. Since 0.5.0 content is stored
  compressed, in `content_gz`; `getRow` decodes it into `content`, so rows read, compare and record the same in either
  format. `getStoredItem` returns the row exactly as stored. `putRow` seeds the format of 0.3.0 to 0.4.1 (a `content`
  map), or with `{ compressed: true }` the format of 0.5.0; `ed.open({ content, compressed: true })` does the same.
- `postSave`, `tabHash` (`support/requests.ts`): send a save to the documents API as a tab does, and the id the save log
  keeps of a tab.
- `records`, `waitForRecords`, `received`, `shape` (`support/logs.ts`): the log records the app sent to the local
  receiver, picked out by slug and event, and every request as it arrived (headers, body). Tests share the receiver,
  so a test finds its own records by its slug, never by clearing it.
- `startApp`, `startDynamoProxy` (`support/servers.ts`): another server of the same build on a free loopback port, with
  other settings (no log endpoint, a backend that is down or slow, other headers), and a proxy to DynamoDB Local that
  counts calls by slug and answers some slugs with DynamoDB's errors (`THROTTLED`, `ALWAYS_CHANGED`, `SLOW`). The
  app holds no code for tests: errors are made this way.

```ts
import { doc, p } from '../support/doc';
import { scenario } from '../support/scenario';
import { expect, test } from '../support/test';

// Records everything the steps lead to; compared with expected/<browser>.json on every run.
scenario('lists: Tab indents a bullet', async (ed) => {
  await ed.type('- one');
  await ed.press('Tab');
});

// States one rule explicitly.
test('a pasted URL over a word links the word', { tag: '@issue-42' }, async ({ ed }) => {
  await ed.open({ content: doc(p('read the docs')) });
  await ed.select('docs');
  await ed.paste({ 'text/plain': 'https://example.com' });
  expect(await ed.tree()).toContain('url="https://example.com"');
});
```

## Changing behavior on purpose

1. Run the related tests and see them fail. The report shows what changed, field by field.
2. Re-record exactly those: `pnpm test:e2e:update --grep "<their names>"` (a `--grep` or file filter is required; `--all`
   re-records everything).
3. Review the diff of `expected/*.json` and look at every changed PNG.
4. Explain every difference in the PR, and agree it with the owner.

Never update a baseline to silence a failure you cannot explain. Update mode records Linux results from Docker, so
baselines are the same on every machine and in CI.

## CI

**CI is paused for now.** The `CI` workflow (`.github/workflows/ci.yml`) is disabled on GitHub, and the
`required-checks` ruleset is disabled, so nothing runs on pull requests or pushes and no check is required. Run the
full suite and `pnpm lint` locally before opening or updating a PR, and on `develop` before `main` is fast-forwarded.

To turn it back on: `gh workflow enable CI`, set the `required-checks` ruleset to Active, and update this section,
`CLAUDE.md` and `CONTRIBUTING.md`. When it runs, its 4 checks are `lint`, `e2e (chromium)`, `e2e (firefox)` and
`e2e (webkit)`.

- **A failure:** open the run, download the `e2e-report-<browser>` artifact, unzip it, and run
  `npx playwright show-report <folder>/playwright-report`.
- **Baselines from CI:** if GitHub's runners ever render differently from local Docker, run the workflow by hand with
  `update_baselines` set. It records everything and uploads `e2e-baselines-<browser>`. Diff that against the local
  recording and explain the difference before committing it.
- PRs that touch `.github/`, `tests/e2e/expected/` or `tests/e2e/screenshots/` deserve the closest review: they change
  what is checked.

## perf

For dependency upgrades and editor-core changes:

```bash
pnpm test:perf               # this working tree against origin/main
pnpm test:perf v0.4.1        # against any ref
```

It builds and serves both in Docker, each with its own table, measures page load and typing latency in interleaved
rounds, and prints both sets of numbers. It exits 1 if this tree is more than 10% (and more than 0.5 ms) slower on any
measure. It is not run in CI.

## Logs

The runner starts `docker/otlp-receiver.mjs` on 127.0.0.1:4318, OTLP/HTTP's own port, and gives the app
`OTEL_EXPORTER_OTLP_ENDPOINT` pointing at it, with `OTEL_EXPORTER_OTLP_HEADERS` in the format production uses and a
fake value (`Authorization=Basic%20<base64 of fake:fake>`). The receiver keeps every request, answers it, and forwards
nothing. Under the path `/slow/` it answers after 5 s, as a backend that hangs. `pnpm test:perf` sends the candidate's
logs to it too, so that perf measures logging as production runs it.

## Safety

- The suite refuses any URL that is not loopback and any table not named `openleaf-local*` (`support/env.ts`). That
  includes the app's log endpoint: a run with a non-loopback `OTEL_EXPORTER_OTLP_ENDPOINT` stops before any test, and
  `startApp` refuses one too. Every other request is answered locally, and a dead proxy catches anything that slips
  through.
- No env file reaches Docker: `run.sh` leaves them out of the copied tree, and the container refuses to start if one
  is there. The app gets only a local endpoint, dummy credentials and an `openleaf-local-*` table.
- Never point the suite at production, `.env.local`, or a Vercel preview: they all use the production table.

## Limits

- Linux Chromium, Firefox and WebKit, not macOS Safari or Chrome, and no real mobile IME or touch keyboard.
- No print dialog: PDFs come from Chromium's print code and Firefox's real print; WebKit can't print to a file, so
  Safari's PDF and its header and footer are checked by hand (the PR's checklist). Its page breaks are covered by
  print emulation only (the WebKit rules in `print`), which can't show Safari's own page geometry: Safari 17 ignores
  `@page` margins (its print dialog's apply), and WebKit doesn't repeat a table's header row on later pages.
- Before printing a PDF after print emulation, set the media back with `emulateMedia({ media: null })`, not
  `'screen'`: Chromium's PDF follows an emulated media type, and printed the screen's layout.
- Baselines are ARM64 Linux (Apple Silicon Docker and GitHub's `ubuntu-24.04-arm`). On an x86 machine, Docker
  emulates ARM slowly.
- Timing tests (autosave, B12's under-a-second) assume an unloaded machine.

## Bug history

Tests of bugs fixed after 0.3.0 carry their number as a tag, so `pnpm test:e2e --grep @B8` runs them.

| Tag | Bug in 0.3.0 |
| --- | --- |
| `@B1` | A request could lock any document for good |
| `@B2` | A request could overwrite any document, even a locked one, through exposed server functions |
| `@B3` | A document holding only an empty table or code block vanished on reload |
| `@B4` | Edits made less than 2 s before leaving were lost |
| `@B5` | Typing without a pause was never saved, and failed saves were not shown |
| `@B6` | Two tabs editing one document overwrote each other |
| `@B7` | Read-only documents can be edited and are never saved. Kept on purpose: its tests pin that |
| `@B8` | Three backticks put the code block inside its paragraph, breaking shortcuts after it |
| `@B9` | Copying an equation with non-Latin characters threw |
| `@B10` | `costs $5 and $` became math |
| `@B11` | Pasting a sentence with a URL over a selection made a broken link |
| `@B12` | Pasting a very long word froze the page |
| `@B13` | Escape in the table size widget lost the caret, and the widget was saved |
| `@B14` | `/center` offered Block Equation before Align center |
| `@B15` | Strikethrough, H4 and H5 had no styling |
| `@B16` | `/100x3` did nothing, and the add-column button never showed from the bottom-right cell |
| `@B17` | Empty strings were saved as null |
| `@B18` | Links opened in a new tab could control the editor tab |
| `@U1` | Clicking away from an equation being edited kept neither the edit nor the caret (fixed by Lexical 0.53) |
| `@U2` | After pasting several blocks, the caret stayed in an earlier block (fixed by Lexical 0.53) |
| `@U3` | ArrowDown on the last line of code showed the caret below, but typing stayed in the code (fixed by Lexical 0.53) |
| `@U4` | In Firefox, Enter that closes an equation also added a line break after it (fixed by Lexical 0.53) |
| U5 | Not a bug: Chrome drew a word typed into a heading 2 px wider than when loaded. No tag; the baselines now hold 0.4.x |
