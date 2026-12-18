# Changelog

All notable changes to openleaf will be documented in this file.

## [Unreleased]

## [0.12.0] - 2026-12-19

### Added

- Link previews. A link to a page pasted into WhatsApp, Telegram, Slack, Discord, iMessage and other apps shows a card
  with the page's own title and text: its first heading, line, list item or quote is the title, and the text after
  it the description (list items and a table's header cells joined with " · "); a long first paragraph gives its
  first sentence; code, block equations and dividers are skipped. Our cuts are at a word, by visible character, with
  "…": the title about 60 characters at most, the description about 155. An empty page shows its name and a general
  description. `openleaf.xyz`, the info page and the 404 page show the general card, "openleaf: notes in seconds".
  Every card has one static image (1200×630), served as a file: no database read
- `openleaf.xyz` sends chat apps' link previews and search and AI crawlers (`agent` `preview`, `search`,
  `ai-crawler`) to the info page, logged as `home.redirect`, instead of a new random page: they showed a blank page,
  and a name was picked for nothing. People always get a new page, as before, and so does any visitor on none of
  those lists

### Notes

- Still one database read per page load and no writes: the page and its card share the read
- Nothing on any page changes: the tab title, the address box, saving and `noindex, nofollow` stay as they were. The
  card's text is only in the Open Graph and Twitter tags; search engines' description is the site's, as before
- Chat apps keep a card for a while, and may shorten its text their own way

## [0.11.0] - 2026-12-18

### Added

- The logs say who asked. `document.load`, `slug.create`, `page.not_found`, `document.save` and `legacy-save` carry
  `agent`: `browser`, `preview` (a chat or social app's link preview), `search`, `ai-crawler`, `ai-user` (an AI
  fetching a page because a person asked it to), `seo`, `monitor`, `script`, `scanner`, `bot` or `none` (no User-Agent
  header). For anything but a browser they also carry `user_agent`, the header cut to 200 characters. A browser's user
  agent is never logged. Our lists (`server/agent.ts`), each entry checked against a real user agent, decide the kind;
  [isbot](https://github.com/omrilotan/isbot) decides what else is a bot, on the server only: nothing is added to what
  visitors download. `page.not_found` is now in the README's table of server events

### Notes

- A scanner or bot that pretends to be a browser is logged as `browser`: telling them apart would take Cloudflare's
  paid bot scores
- Nothing users see changes

## [0.10.2] - 2026-12-17

### Fixed

- Save as PDF: the same pages from any screen. In Safari's Responsive Design Mode (and wherever Safari's engine
  prints with a phone's width) the narrow screen's smaller headings and quote indent printed, so the pages broke
  elsewhere than from a desktop window. Paper now always gets the desktop's sizes, in every browser
- Save as PDF in Firefox: full size, with Chrome's page breaks. A justified line ends in a space that hung just past
  the paper's edge, and Firefox printed every page about 0.7% smaller to fit it. An equation too wide for the paper
  still makes the browser shrink the print to show it whole, as before; so does a paragraph holding an
  equation, whose justified lines can still shrink Firefox's print slightly

### Notes

- Safari still prints its own header and footer when its "Print headers and footers" option is ticked: Safari 17
  ignores the margins a page asks for, and in Safari 18 the only way to hide them would leave every page after the
  first without top and bottom margins. Safari's engine also doesn't repeat a long table's header row on the pages
  it continues on (Chrome, Edge and Firefox do)

## [0.10.1] - 2026-12-17

### Fixed

- Save as PDF: no blank last page. Safari printed one whenever a document's last line ended within 18 mm of a
  page's bottom (the page's spacing, meant for Chrome and Firefox, printed once after the last line); Safari now
  keeps ordinary page margins. In every browser, nothing after a document's last line takes room on paper any more:
  the last block's margin (code, quotes, tables, dividers, block equations: a blank last page in Firefox and
  Safari), empty lines and a final line break after the text (the editor leaves an empty line after code, tables
  and dividers), or the room a heading keeps for what follows when nothing follows. A divider that ends a document
  goes to a new page with the line before it rather than alone (Chrome; Firefox and Safari can still print it
  alone)
- Save as PDF in Safari: no empty line after each block equation (the editor's caret marker took a line on paper)

## [0.10.0] - 2026-12-16

### Added

- Save as PDF: a third icon in the navbar, before Info and GitHub, on document pages (empty and read-only ones
  included) and the info page; not on the 404 page, where nothing else moves. It opens the browser's print, where
  "Save as PDF" makes the file: no library, nothing loaded, real text and working links. Ctrl/Cmd+P and the browser's
  menu print the same way
- Print styles: only the document prints, on white paper, formatted as in the editor, with its colours, code
  backgrounds and checkboxes. Long code lines wrap (without line numbers), wide tables, equations and long addresses
  stay on the paper, a long table's header row starts each page it continues on, and table rows, equations, quotes
  and checklist items never split. Headings and lines that lead into code, a table or an equation stay with what
  follows, and no paragraph leaves one line alone (Chrome, Edge, Safari; Firefox has no such rule)
- No browser header or footer (date, title, address, page numbers) in Chrome, Edge and Firefox, even with their
  option ticked: the page leaves them no room, and keeps its 16 mm and 18 mm margins inside each page (checked with
  Chromium's and Firefox's own print code). Safari keeps ordinary page margins, so its header and footer depend on
  its "Print headers and footers" option (not checked automatically)
- The PDF is named after the document: the page's title is the document's name while it prints, then comes back
- Umami event `save-pdf` (`how`: `button` / `browser`): once per print, never two for one print, within the per-tab
  caps

## [0.9.0] - 2026-12-13

### Added

- Umami custom events, so analytics shows what visitors do, not only which pages they open. Never what anyone writes:
  each event carries its name, the page's path and at most one or two fixed properties.
  - `first-edit` (`state`: `new` / `existing`): the first change a writer makes to a document, once per document per
    tab. Not on loading, merging another tab's edits, recovering a draft, or on read-only pages (the info page)
  - `long-session`: the first edit 5 minutes or more after `first-edit`, once per document per tab
  - `feature-use` (`kind`: `equation`, `inline-equation`, `table`, `code`, `checklist`, `slash-menu`): the first of
    each a writer adds to a document, by any path (slash menu, markdown, paste), and the first time the slash menu
    opens. Not those a document already has
  - `address-open` (`page`: `info` / `404`; `how`: `typed` / `random`): a page opened with the address box
  - `info-link` (`to`: `home`, `example`, `katex`, `releases`, `issues`, `license`, `other`): a link followed in the
    info page's content
  - `nav-logo`, `nav-info`, `nav-github`: the navbar's links (all open a new tab), as `data-umami-event` attributes:
    Umami's tracker sends them itself, in the click, and without the caps below (a new tab is never held)
- The other events never slow anything down: they are sent a second later, when the browser is idle, never awaited,
  never while the page handles an event, and a tab sends at most 20 of a kind and 100 in all (Umami Cloud's free
  plan counts each event and property). Events from before the tracker has loaded wait up to 15 s for it. A hidden
  page sends what is waiting right after; nothing is sent as a page is left, so an event from the last second before
  a tab closes may be lost
- `pnpm umami:local`: a self-hosted Umami in Docker, on 127.0.0.1 only, with the app sending to it, and a scripted
  set of visitors whose goals, funnel and UTM numbers it checks (CONTRIBUTING.md, "Checking analytics locally")

## [0.8.1] - 2026-12-12

### Changed

- The info page's address box opens the document in the same tab, as on the 404 page, instead of a new tab

## [0.8.0] - 2026-12-12

### Added

- The info page has the address box under "Welcome to openleaf". It opens the visitor's own document in a new tab, and
  an empty box opens a new document with a random name. The title is now part of the page, no longer of
  `content/info.json`

### Changed

- The address box, on the info and 404 pages: example names (`give-it-a-try`, `grocery-list`, ...) type themselves
  in a loop, with a caret, while it is empty and not focused (still, for visitors who prefer reduced motion), and it
  empties when focused. Its hint always shows: "Type any name, or press Enter for a random page"
- The 404 page: the box's example names replace the random suggestion drawn on every request, so the page is built
  once. An empty box opens a new document with a random name (→ is no longer disabled), and Tab no longer puts a name
  in. The "Give me a blank page" link is gone (an empty box does it); "What is openleaf?" stays, centred
- `info` typed in the address box opens the info page instead of being refused. The names crawlers ask for
  (`robots.txt`, `sitemap.xml`, ...) stay refused
- The address box is one component for both pages (`app/components/address-form`)
- Every page: a gap under the editor's sheet (16px, 12px on phones), so that its rounded bottom ends above the bottom
  of the page

## [0.7.6] - 2026-12-02

### Changed

- Once a page is up, every query parameter leaves the address bar, not only ad tags: other sites' tracking parameters
  (`?ref=`, `?si=`, ...) go too, so an address is always just the page's name. Analytics still gets the address as it
  arrived, once, on the first pageview. The `#` part stays. A parameter a future feature reads can be kept by adding
  it to `KEPT_PARAMS` (`app/utils/queryParams.ts`, empty today)
- An address that ends in a bare `?` loses it too

## [0.7.5] - 2026-12-02

### Changed

- The info page's "Try it out: openleaf.xyz" link and the README's Live Demo badge point at `www.openleaf.xyz`, where
  openleaf is served, so a click no longer goes through the redirect from `openleaf.xyz` first

## [0.7.4] - 2026-12-01

### Changed

- An ad link's campaign tags and click IDs leave the address bar once the page is up (no reload, no new history
  entry), so a shared link is clean and doesn't count for the same ad again. Analytics still gets them, once, on the
  visit's first pageview. Other parameters and the `#` part of the address stay. A reload is counted as a plain visit

### Development

- End-to-end tests for ad links run a copy of Umami's real tracker (MIT, in THIRD_PARTY_NOTICES.md) and catch what it
  sends: nothing leaves the machine

## [0.7.3] - 2026-12-01

### Fixed

- Opening `/` (a new blank page) keeps an ad link's campaign tags on the new document's address, so analytics can tell
  which ad or post a visit came from. The redirect used to drop the whole query string. It now keeps the UTM tags
  (`utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`) and the ad click IDs (`gclid`, `fbclid`,
  `msclkid`, `ttclid`, `li_fat_id`, `twclid`, `rdt_cid`), and drops every other parameter. Plain `/` still opens a
  bare address

## [0.7.2] - 2026-12-01

0.7.1 was never released on its own: its changes are part of 0.7.2.

### Added

- openleaf's own 404 page, instead of the framework's default. It shows for names that can never be documents (reserved
  names such as `favicon.ico`, and names over 2048 bytes) and for paths no route serves (such as `/a/b`). It keeps the
  navbar and says "This page isn't available.", then offers:
  - "Choose your own address": `openleaf.xyz/` and a box for the name, with a random name as a suggestion (new on
    every load; Tab or → puts it in). Names that can never be documents are refused with a one-line reason
  - "Give me a blank page", which opens a new empty document in the same tab
  - "What is openleaf?", which opens `/info`
- It still answers 404, is kept out of search results, and costs no database read
- Reserved and too-long names are logged as `page.not_found`, with the reason

### Changed

- The navbar shows two links, "How does it work?" and "openleaf on GitHub" (it said "Star us on GitHub"). The
  Reddit link is hidden, and the README, CONTRIBUTING.md, `/info`, `llms.txt` and the schema.org data no longer mention
  Reddit
- The navbar's icons shrink with the logo on narrow screens: full size (32 px) from 356 px wide, down to 20 px

### Security

- cross-spawn 7.1.2, a development dependency (through ESLint), for GHSA-ghv9-86vm-4v8m, a command injection on
  Windows. It is not part of the app

### Development

- Screenshot tests show a still navbar logo on every page they open, which fixed a screenshot that depended on timing
- CI is paused: the end-to-end suite and lint run locally before every pull request and release

## [0.7.0] - 2026-11-30

### Added

- The info page (`/info`) is built from the repo (`content/info.json`) as static HTML that holds its whole content, so
  search engines and AI assistants can read it without running JavaScript. It looks and behaves exactly as before:
  visitors can type and play in it, nothing is ever sent or saved, and a reload restores it. It is served without a
  database read. `/Info` and other spellings redirect to `/info`
- Search basics: a sitemap listing `/info`, `robots.txt` that lets crawlers load the page's files and names the sitemap,
  an `llms.txt` summary for AI agents, a description and Open Graph tags, a canonical URL and schema.org data on
  `/info`, and `noindex` on every document, which keeps user documents out of search results
- `pnpm dev:local` runs the app against a local database in Docker, whatever `.env.local` holds. `pnpm info:edit` and
  `pnpm info:save` edit the info page in the local editor. They refuse any database but the local one
- `TRADEMARKS.md` and `THIRD_PARTY_NOTICES.md`

### Changed

- New copy on the info page and in the README: plainer wording, the Markdown shortcuts as a table, and feature
  names in the words people search for. The roadmap and the "PRs welcome" badge are gone
- openleaf is licensed under the GNU AGPL v3 (AGPL-3.0-only). The name "openleaf" and its logo are trademarks
- Bug reports and ideas are welcome; code from others isn't accepted for now (see `CONTRIBUTING.md`)
- The two Android icon links pointed to files that don't exist; they now point to the existing icons

### Security

- The API refuses saves to `info`, in any case, before any database call, as for a locked document
- Reserved names are never documents, in any case. `info`, `robots.txt`, `sitemap.xml` and `llms.txt` are served by the
  app, and other spellings redirect to them. `ads.txt`, `app-ads.txt`, `humans.txt`, `security.txt`, `llms-full.txt`,
  `favicon.ico`, `apple-touch-icon.png`, `apple-touch-icon-precomposed.png`, `browserconfig.xml`, `site.webmanifest`
  and `manifest.json` answer 404 without a database read. The API refuses saves to all of them, before any database call

## [0.6.0] - 2026-11-29

### Added

- Logs of errors, warnings and information, from the server and the browser: every save and page load (with the
  DynamoDB units it used and how long it took), new documents, saves from old tabs, database errors, and errors and
  failed, stuck or recovered saves in the browser. They go to the console and, when `OTEL_EXPORTER_OTLP_ENDPOINT` is
  set, to any OpenTelemetry backend over OTLP/HTTP. No new dependency. See [Logging](README.md#logging)
- Logs never hold document content, IP addresses or tab ids
- The page gains an inline script of under 600 bytes, and its first-load JavaScript about 500 bytes compressed; the
  code that sends the browser's logs loads after the page. Nothing changes for users

## [0.5.1] - 2026-11-29

### Added

- The navbar's icons show what they lead to, on hover and on keyboard focus: "How does it work?", "Join the community" and "Star us on GitHub". Screen readers announce the same words

### Changed

- The notice that both versions of a line edited in two tabs were kept now closes by itself after 5 seconds, or on its ×. A later conflict shows it again
- The notice that a document is too large to save now has an ×. It stays until it is closed, as the edits are not saved, and comes back on the next refused save
- Pointing at a notice, or focusing it, keeps it open while it is read

## [0.5.0] - 2026-11-28

### Changed

- Each save sends only the blocks that changed since the last save, instead of the whole document, so saving a large document costs about as much as saving a small one
- Documents are stored compressed, about 7 times smaller. Documents over the old limit of 400 KB, about 1,000 to 2,000 lines, can be saved again: the limit is now 400 KB compressed. A document is converted the next time it is saved; nothing has to be run
- A save that fails also keeps the edit in the browser until a save succeeds, as hiding the tab already did, so a crash or a tab closed while offline loses nothing. Failed saves are still not shown
- Lists indented as deep as the editor allows are saved. Until now they were refused as too deeply nested, a limit of the old storage format. Tabs still running 0.3.0 keep the old limits
- Each document's save log keeps one entry per tab, for the 10 most recent tabs, instead of the last 100 saves
- This version can't be rolled back to 0.4.1, which can't read compressed documents: fix forward

### Fixed

- Deleting a selected equation with Backspace or Delete no longer deletes the character next to it too, and undo brings the equation back
- Inserting an equation near the bottom of a long page leaves the page at the same place every time

## [0.4.1] - 2026-11-24

### Changed

- A save that fails no longer shows "Changes not saved. Retrying…". It is retried quietly, and the next save sends the whole document
- A document locked while it is open no longer freezes or shows "this document is now read-only". Like a document that opens locked, it can still be edited and is never saved
- Documents too large to save still show their notice

## [0.4.0] - 2026-11-23

### Security

- Saving goes through a single guarded route. Internal server functions were public, so anyone could overwrite, lock or unlock any document, including locked ones
- Upgraded to Next.js 16 and React 19.3, which fix a remote code execution flaw and other advisories in Next.js 15.3
- Crafted save requests are refused without slowing or crashing the server

### Fixed

- Nobody can lock, unlock or overwrite a locked document from outside the app any more. Locked documents, such as the info page, can still be edited to try things out, and are never saved, as before
- Documents holding only an empty table or code block no longer vanish on reload
- Edits made just before closing the tab are saved
- Typing without a pause still saves, at least every 5 seconds, and failed saves are shown
- Two tabs editing the same document no longer overwrite each other: both edits are kept
- Three backticks create a code block in the right place, so markdown shortcuts, slash commands and lists keep working after it
- Copying equations with non-Latin characters works
- Prices such as `$5 and $` are no longer turned into math
- Pasting a sentence that contains a web address over selected text pastes the sentence, instead of turning the selection into a broken link. Pasting just an address with `https://` or `www.` still makes the selection a link
- Pasting very long words no longer freezes the page
- Escape in the table size widget keeps the caret, and the widget is never saved into documents
- `/center` offers Align center first
- Strikethrough, H4 and H5 have visible styling
- `/NxM` works beyond single digits, as the README says: either number up to 99, or up to 500 while the table has at most 1000 cells. The bottom-right cell offers add-column too
- Empty text styles and equations are saved as empty strings, not null
- Links opened in a new tab cannot control the editor tab
- Clicking away from an equation keeps the edit and puts the caret where you clicked
- After pasting several blocks, or pressing Down on the last line of a code block, typing goes where the caret is
- In Firefox, Enter in an equation no longer adds a line break after it

### Changed

- Documents open faster: KaTeX loads only when a document has an equation, and code highlighting loads right after the page
- Upgraded Lexical to 0.53, Tailwind CSS to 4, TypeScript to 6, ESLint to 9.39, KaTeX to 0.19, the AWS SDK and every other dependency to its latest stable version
- Requires Node.js 26 LTS and pnpm 12. Delete `node_modules` before the first install
- Added a Playwright test suite that compares every editor behavior with 0.3.0 in Chromium, Firefox and WebKit

## [0.3.0] - 2025-05-19

### Added

- Code component with syntax highlighting and line numbers
- LaTeX equation support (inline and block) with KaTeX integration
- Triple backtick code block trigger (```)
- Horizontal divider component via component picker and markdown syntax
- SVG icons component and dedicated icons folder
- Keyboard shortcuts in command menu

### Changed

- Improved dropdown UI with borders, icons and shortcut commands
- Enhanced text formatting for bold, italic, underline, and inline-code
- Upgraded Lexical packages and removed custom link transformer
- Improved mobile UI margins and sizes

### Fixed

- Table component improvements:
  - Fixed row/column hover button positioning
  - Fixed vertical rendering of menu action buttons
  - Combined table plugins into a single custom plugin
  - Fixed scrolling to page top on clearTableSelection
- Fixed editor placeholder positioning in smaller screens
- Fixed typeahead popover rendering on scrolled windows
- Fixed server not saving empty nodes
- Fixed equation alignments and overflow
- Fixed number lines height in code blocks

## [0.2.0] - 2025-04-26

### Added

- Link support with multiple creation methods:
  - Markdown syntax `[text](url)`
  - Automatic URL detection
  - Convert selected text to link by pasting URL
- Checklist markdown support (type `[]` or `[x]` followed by space)
- Social and GitHub icons with correct links
- Contributing guidelines (CONTRIBUTING.md)

### Changed

- Improved UI with better color contrast
- Updated automatic URL creation for more user-friendly and readable links
- Renamed backend code's folder from 'libs' to 'server' for better organization
- Updated README with more detailed information

### Performance

- Optimized asset delivery by reducing key image size from 20KB to 1.5KB after compression
- Improved bundle size through tree shaking and removal of unnecessary dependencies
- Switched from Vercel analytics to Umami analytics for smaller footprint and improved page load times

### Accessibility

- Added ARIA labels to improve screen reader compatibility

## [0.1.0] - Initial Release

### Features

- Minimalist browser-based editor with instant access via URL
- Auto-saving content as you type
- Markdown shortcuts support:
  - Headings (3 levels)
  - Bullet points
  - Numbered lists
  - Blockquotes
- Command menu (access via '/')
- Table creation via command menu or `/NxM` shortcut
- Basic project documentation
