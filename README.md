# openleaf

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)
[![Beta Status](https://img.shields.io/badge/Status-Beta-yellow.svg)](https://github.com/AashishRichhariya/openleaf)
[![Live Demo](https://img.shields.io/badge/Live-Demo-brightgreen.svg)](https://www.openleaf.xyz/info)

## A minimalist online editor

**openleaf** is a free, minimalist online notepad and rich text editor. Open any URL and start writing: no account,
download or setup.

![The openleaf info page: choose your own address, or press Enter for a random page](docs/info-page.png)

**Try it out:** [openleaf.xyz](https://www.openleaf.xyz)

## How It Works

- Open any address, such as `openleaf.xyz/anything-you-want`.
- Start typing. Your writing saves automatically.
- Share the URL, or come back to it later.

## Features

### Markdown shortcuts

Type a shortcut, then press space:

| Shortcut | Result |
| --- | --- |
| `#`, `##`, `###` | Large, medium and small headings |
| `-` | Bulleted list |
| `1.` | Numbered list |
| `[]` or `[x]` | Checklist item |
| `>` | Quote |
| `---` | Divider |
| `[text](url)` | Link |
| `` `code` `` | Inline code |
| ` ``` ` | Code block (on the third backtick) |
| `$x$` | Inline equation |
| `$$x$$` | Block equation |

### Command Menu

Press `/` to access the command menu with all available formatting options:

- Headings (3 levels)
- Lists (numbered, bulleted, checklist)
- Tables
- Quotes
- Text alignment
- Code blocks
- Mathematical expressions
- And more

### Tables

Create tables easily by either:

- Type `/table` and select from the menu
- Or type `/NxM` (like `/3x4`, `/2x6`, `/100x3`, etc.) to instantly create a table with N rows and M columns. Either number can go up to 99, or up to 500 as long as the table has at most 1000 cells

### Links

Create links easily in multiple ways:

- Type `[text](url)` using markdown syntax
- Type any URL, such as `https://openleaf.xyz` or `www.openleaf.xyz`, to have it automatically detected as a link
- Select text and paste a URL (Cmd+V or Ctrl+V) to turn the selected text into a link

### Code blocks with syntax highlighting

Format code with syntax highlighting:

- Type ` ``` ` to create a code block. It appears on the third backtick
- Access code blocks via the command menu
- View line numbers for easier reference

### LaTeX equations

Create mathematical expressions using LaTeX syntax:

- Click or press Enter to select an equation
- Double click or press Enter while in select mode to edit an equation
- Press Enter or click outside to save the changes
- Supports both inline and block equations

### Checklists

Keep track of tasks with checkable lists:

- [x] Open a URL
- [x] Write
- [ ] Share the link

### Save as PDF

Keep a copy of a document, or send it:

- Click the download icon in the navbar, or press Ctrl/Cmd+P, then choose Save as PDF
- Only the document prints, on white paper, formatted as in the editor, and the PDF is named after the document
- Long code lines wrap, pages never split a table row or an equation, and a long table's header row starts each page
  (Chrome, Edge, Firefox)
- The same pages whether you print from a phone, a narrow window or a desktop

### Link previews

Paste a link to a page into WhatsApp, Telegram, Slack, Discord or iMessage, and its card shows what the page is about:

- Its title and text come from the page itself: its first heading, line, list item or quote, then the text after it
  (list items and a table's header cells joined with " · "), cut at a word with "…"; code is skipped
- An empty page shows its name, with a general description; `openleaf.xyz` itself and the info page show a general
  card
- One openleaf image on every card. Nothing on the page changes, and pages stay out of search results

## Philosophy

**openleaf** is designed with simplicity in mind:

> The best tool is the one that gets out of your way.

The goal is to provide a writing space that's instantly available when needed, without barriers or complexity. Sometimes all you need is a quick place to jot down thoughts or draft something up.

## Privacy & Security

By design, **openleaf** is open and accessible. This means:

- Anyone with the URL can view and edit your content
- Nothing is private by default
- Choose obscure URLs for reduced discoverability
- Don't store sensitive information
- For extra security, clear the editor content after you're done if you don't want others to access it later

## Use Cases

### Good for:

- Quick notes while browsing
- Drafting emails or messages
- Temporary information sharing
- Collaborative brainstorming
- Instant document creation

### Not suited to:

- Private/confidential information
- Long-term document storage

## The project

**openleaf** is in beta and released regularly; each release is listed on
[GitHub Releases](https://github.com/AashishRichhariya/openleaf/releases). To report a bug or request a feature, open a
[GitHub issue](https://github.com/AashishRichhariya/openleaf/issues).

**openleaf** is open source under the [GNU AGPL v3](https://www.gnu.org/licenses/agpl-3.0.html). Bug reports and ideas
are welcome; code from others isn't accepted for now (see [CONTRIBUTING.md](CONTRIBUTING.md)).

## Technical Details

**openleaf** is built with [Lexical](https://lexical.dev/) (editor framework), [Next.js](https://nextjs.org/) and React,
[KaTeX](https://katex.org/) (equations), [Tailwind CSS](https://tailwindcss.com/) and
[DynamoDB](https://aws.amazon.com/dynamodb/) (storage).

## Installation

```bash
# Clone the repository
git clone https://github.com/AashishRichhariya/openleaf.git

# Navigate to the project directory
cd openleaf

# Install dependencies
pnpm install

# Run the development server, against a local database (needs Docker)
pnpm dev:local
```

`pnpm dev:local` starts DynamoDB Local in Docker if it isn't running, and runs the development server against it,
whatever `.env.local` holds.

## Logging

**openleaf** logs errors, warnings and information from the server and the browser, as structured events. Each event
is one JSON line on the server's console (Vercel's runtime logs, `pnpm dev`), and, when an OpenTelemetry endpoint is
set, a log record sent there over OTLP/HTTP JSON, after the response has gone: no response waits for it. There is no OpenTelemetry SDK: the
encoder is [server/log.ts](server/log.ts), and any OTLP backend works.

**Never logged:** document content, IP addresses, tab ids and browsers' user agents (browser events keep only the
browser's family and major version, `ua`). Slugs are logged, as documents are public.

| Variable | What it does |
| --- | --- |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Where records go (`<value>/v1/logs`). Unset, as in `pnpm dev`: only the console |
| `OTEL_EXPORTER_OTLP_HEADERS` | Its headers: comma-separated `key=value` pairs, values URL-encoded, such as `Authorization=Basic%20<base64 of user:token>` |
| `VERCEL_ENV`, `VERCEL_GIT_COMMIT_SHA`, `VERCEL_REGION` | Set by Vercel. They become the labels `deployment.environment.name` (`local` without it), `vcs.ref.head.revision` and `cloud.region` |

Every record also carries `service.name=openleaf` and `service.version`. Everything else is an attribute of the record.

**Server events:**

| Event | Level | When | Fields |
| --- | --- | --- | --- |
| `document.save` | info; warn if refused or over 1 s | every save request | `slug`, `status`, `kind`, `bytes_in`, `bytes_stored`, `attempts`, `rcu`, `wcu`, `duration_ms`, `cold_start`, `agent`, `user_agent` |
| `document.load` | info; warn if over 1 s | every document page that renders | `slug`, `found`, `read_only`, `bytes_stored`, `rcu`, `duration_ms`, `cold_start`, `agent`, `user_agent` |
| `slug.create` | info; warn if no free slug was found | the home page picking a new slug | `slug`, `attempts`, `fallback`, `rcu`, `agent`, `user_agent` |
| `home.redirect` | info | the home page sending a link preview, search or AI crawler (`agent` `preview`, `search` or `ai-crawler`) to the info page instead of a new page (0.12.0) | `to` (`info`), `agent`, `user_agent` |
| `page.not_found` | info | a name that is never a document (reserved, or too long), before the 404 page | `slug` (lowercase, its first 200 characters), `reason` (`reserved`, `too_long`), `bytes`, `agent`, `user_agent` |
| `legacy-save` | warn | every save from a tab opened on 0.3.0 | `slug`, `result`, `agent`, `user_agent` |
| `dynamo.error` | error | any DynamoDB error but a failed condition, or content too large to store (a `too-large` save) | `op`, `name`, `message`, `slug` |
| `save.unreadable` | error | stored content that can't be read | `slug` |
| `save.stale-loop` | error | a document that kept changing while it was saved | `slug`, `attempts` |
| `request.error` | error | any error the server doesn't handle | `path`, `method`, `route_type`, `name`, `message`, `stack`, `digest` |

A save's `status` is `saved`, `conflict` or `resend` (info), or `invalid`, `too-large`, `read-only`, `forbidden`,
`unsupported` or `error` (warn). `rcu` and `wcu` are the units DynamoDB reports for the request, summed over its
calls; a write refused by its condition costs units too, but DynamoDB doesn't report them, so they are not counted.
`bytes_stored` is the compressed content's size, 0 for an empty document or one still stored as 0.4.1 stored it.

**Who asked** (0.11.0): `agent` says what kind of visitor sent the request, from its User-Agent header, and
`user_agent` holds that header, cut to 200 characters, for anything but a browser. A browser's user agent is never
logged. The lists of user agents are in [server/agent.ts](server/agent.ts), each checked against a real one;
[isbot](https://github.com/omrilotan/isbot) decides what else is a bot, on the server only. In order:

| `agent` | Who |
| --- | --- |
| `none` | No User-Agent header, or a blank one (no `user_agent`) |
| `preview` | A chat or social app fetching a link's preview: WhatsApp, Telegram, Slack, Discord, iMessage, Teams... |
| `ai-user` | An AI assistant or agent fetching the page because a person asked it to: ChatGPT-User, Claude-User... |
| `ai-crawler` | An AI company's crawler, collecting pages for training or for its answers: GPTBot, ClaudeBot, CCBot... |
| `search` | A search engine's crawler or tool: Googlebot, bingbot, Applebot, YandexBot... |
| `seo` | An SEO tool's crawler: AhrefsBot, SemrushBot... |
| `monitor` | An uptime or speed monitor: UptimeRobot, Pingdom... |
| `scanner` | A port or vulnerability scanner: zgrab, Nmap, CensysInspect... |
| `script` | An HTTP library, a command-line tool or a headless browser: curl, python-requests, Go, Node, HeadlessChrome... |
| `bot` | Any other bot [isbot](https://github.com/omrilotan/isbot) knows |
| `browser` | Everything else: people, and bots that pretend to be a browser (no `user_agent`) |

**Browser events**, sent to `/api/log` and logged with the page's `path`, the browser's family and major version
(`ua`) and its country:

| Event | Level | When | Fields |
| --- | --- | --- | --- |
| `client.error` | error | an uncaught error | `message`, `stack`, `source`, `line`, `col`, `slug` |
| `client.rejection` | error | an unhandled promise rejection | `message`, `stack`, `slug` |
| `editor.error` | error | an error inside the editor | `message`, `stack`, `slug` |
| `save.failed` | warn | each failed save | `slug`, `reason` (`network`, `http-<status>`, `invalid`, `too-large`, `unhandled`), `attempt`, `online` |
| `save.stuck` | error | saves failing for over 2 minutes, once until they recover | `slug`, `since_ms`, `attempts` |
| `save.recovered` | info | the first save that lands after failures | `slug`, `outage_ms`, `attempts` |

A tiny inline script in the page keeps errors from the first byte. The code that sends them loads after the page, like
the analytics, so the first load is unchanged. A tab sends at most 20 events, 10 of any one kind, each error once, with
strings cut to 1 KB.


## License

Copyright (C) 2025-2026 Aashish Richhariya

openleaf is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public
License as published by the Free Software Foundation, version 3 only.

openleaf is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty
of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License along with openleaf, in [LICENSE](LICENSE). If
not, see <https://www.gnu.org/licenses/>.

Code adapted from Lexical and Tailwind CSS keeps its own license: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Trademarks

"openleaf" and the openleaf logo are trademarks of Aashish Richhariya. They are not licensed under the AGPL: see
[TRADEMARKS.md](TRADEMARKS.md). Forks must use another name and logo.
