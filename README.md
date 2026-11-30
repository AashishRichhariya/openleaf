# openleaf

[![MIT License](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Beta Status](https://img.shields.io/badge/Status-Beta-yellow.svg)](https://github.com/AashishRichhariya/openleaf)
[![Live Demo](https://img.shields.io/badge/Live-Demo-brightgreen.svg)](https://openleaf.xyz/info)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/AashishRichhariya/openleaf/pulls)

## The minimalist web-based editor

**openleaf** is a minimalist, browser-based rich text editor that lets you start writing instantly without signup, downloads, or configuration. Just go to any URL and start typing!

![image](https://github.com/user-attachments/assets/ed490943-4bbf-4513-8ff3-2a60ec40a143)

Check it out: [openleaf.xyz/info](https://openleaf.xyz/info)

## How It Works

- Visit any link like `openleaf.xyz/anything-you-want`
- Start typing immediately
- The content automatically saves as you type
- Share the URL with others or return later to continue

## Features

### Markdown Syntax

**openleaf** supports markdown shortcuts for quick formatting (type the symbol then press space to activate):

- Type `#` for a large heading
- Type `##` for a medium heading
- Type `###` for a small heading
- Type `-` for bullet points
- Type `1.` for numbered lists
- Type `>` for blockquotes
- Type `[]` or `[x]` for checklist items
- Type `[text](url)` to create links
- Type `` ` `` around text (like `` `code` ``) for inline code formatting
- Type ` ``` ` for a code block
- Type `---` for a horizontal divider
- Type `$` around text (like `$ equation=inline $`) for inline equations
- Type `$$` around text (like `$$ equation=block $$`) for block equations

### Command Menu

Press `/` to access the command menu with all available formatting options:

- Headings (3 levels)
- Lists (numbered, bulleted, checklist)
- Tables
- Quotes
- Text alignment
- Code blocks
- Mathematical expressions
- And more!

### Tables

Create tables easily by either:

- Type `/table` and select from the menu
- Or type `/NxM` (like `/3x4`, `/2x6`, `/100x3`, etc.) to instantly create a table with N rows and M columns. Either number can go up to 99, or up to 500 as long as the table has at most 1000 cells

### Links

Create links easily in multiple ways:

- Type `[text](url)` using markdown syntax
- Type any URL, such as `https://openleaf.xyz` or `www.openleaf.xyz`, to have it automatically detected as a link
- Select text and paste a URL (Cmd+V or Ctrl+V) to turn the selected text into a link

### Code Blocks

Format code with syntax highlighting:

- Type ` ``` ` to create a code block. It appears on the third backtick
- Access code blocks via the command menu
- View line numbers for easier reference

### Equations

Create mathematical expressions using LaTeX syntax:

- Click or press Enter to select an equation
- Double click or press Enter while in select mode to edit an equation
- Press Enter or click outside to save the changes
- Supports both inline and block equations

### Checklists

Keep track of tasks with checkable lists:

- [x] Create a minimalist editor
- [x] Make it work without signup with a simple url
- [x] Add Markdown support
- [x] Add table support
- [x] Open-source it
- [ ] Fix bugs
- [ ] Add more features!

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

### Perfect for:

- Quick notes while browsing
- Drafting emails or messages
- Temporary information sharing
- Collaborative brainstorming
- Instant document creation

### Not ideal for:

- Private/confidential information
- Long-term document storage

## Project Status

**openleaf** is currently in beta with known bugs and limitations. Development continues as time permits, with priority given to critical issues and frequently requested features. Please use the GitHub repository to report any bugs you encounter.

## Contribute to openleaf

This project is open source under the MIT license. Contributions and feedback are welcome on [GitHub](https://github.com/AashishRichhariya/openleaf)!

- 🐛 Found a bug? [Open an issue](https://github.com/AashishRichhariya/openleaf/issues)
- 💡 Have a feature idea? [Share it with us](https://github.com/AashishRichhariya/openleaf/issues)
- 💻 Want to contribute code? [Check out our guidelines](CONTRIBUTING.md)
- 💬 Want to chat? Join the community on [Reddit](https://www.reddit.com/r/openleaf_xyz/)
- ⭐ Enjoying openleaf? Spread the word or star us on [GitHub](https://github.com/AashishRichhariya/openleaf)!

## Technical Details

**openleaf** is built with:

- [Lexical](https://lexical.dev/) - Meta's open-sourced text editor framework
- [Next.js](https://nextjs.org/) - Full stack React framework with TypeScript
- [Tailwind CSS](https://tailwindcss.com/) - For styling
- [DynamoDB](https://aws.amazon.com/dynamodb/) - For storage

## Feature Roadmap

| Feature                     | Status      |
| --------------------------- | ----------- |
| Enhanced UI                 | Developing  |
| Advanced Formatting Options | Developing  |
| Private Notes               | Planned     |
| Media Support               | Planned     |
| Encrypted Notes             | Exploring   |
| Real-time Collaboration     | Exploring   |
| Document History            | Exploring   |
| Self-Hosting                | Exploring   |
| Export Options              | Considering |
| CMS Integration             | Considering |

## Installation

```bash
# Clone the repository
git clone https://github.com/AashishRichhariya/openleaf.git

# Navigate to the project directory
cd openleaf

# Install dependencies
pnpm install

# Run the development server
pnpm dev
```

## Logging

**openleaf** logs errors, warnings and information from the server and the browser, as structured events. Each event
is one JSON line on the server's console (Vercel's runtime logs, `pnpm dev`), and, when an OpenTelemetry endpoint is
set, a log record sent there over OTLP/HTTP JSON, after the response has gone: no response waits for it. There is no OpenTelemetry SDK: the
encoder is [server/log.ts](server/log.ts), and any OTLP backend works.

**Never logged:** document content, IP addresses and tab ids. Slugs are logged, as documents are public.

| Variable | What it does |
| --- | --- |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Where records go (`<value>/v1/logs`). Unset, as in `pnpm dev`: only the console |
| `OTEL_EXPORTER_OTLP_HEADERS` | Its headers: comma-separated `key=value` pairs, values URL-encoded, such as `Authorization=Basic%20<base64 of user:token>` |
| `VERCEL_ENV`, `VERCEL_GIT_COMMIT_SHA`, `VERCEL_REGION` | Set by Vercel. They become the labels `deployment.environment.name` (`local` without it), `vcs.ref.head.revision` and `cloud.region` |

Every record also carries `service.name=openleaf` and `service.version`. Everything else is an attribute of the record.

**Server events:**

| Event | Level | When | Fields |
| --- | --- | --- | --- |
| `document.save` | info; warn if refused or over 1 s | every save request | `slug`, `status`, `kind`, `bytes_in`, `bytes_stored`, `attempts`, `rcu`, `wcu`, `duration_ms`, `cold_start` |
| `document.load` | info; warn if over 1 s | every document page that renders | `slug`, `found`, `read_only`, `bytes_stored`, `rcu`, `duration_ms`, `cold_start` |
| `slug.create` | info; warn if no free slug was found | the home page picking a new slug | `slug`, `attempts`, `fallback`, `rcu` |
| `legacy-save` | warn | every save from a tab opened on 0.3.0 | `slug`, `result` |
| `dynamo.error` | error | any DynamoDB error but a failed condition, or content too large to store (a `too-large` save) | `op`, `name`, `message`, `slug` |
| `save.unreadable` | error | stored content that can't be read | `slug` |
| `save.stale-loop` | error | a document that kept changing while it was saved | `slug`, `attempts` |
| `request.error` | error | any error the server doesn't handle | `path`, `method`, `route_type`, `name`, `message`, `stack`, `digest` |

A save's `status` is `saved`, `conflict` or `resend` (info), or `invalid`, `too-large`, `read-only`, `forbidden`,
`unsupported` or `error` (warn). `rcu` and `wcu` are the units DynamoDB reports for the request, summed over its
calls; a write refused by its condition costs units too, but DynamoDB doesn't report them, so they are not counted.
`bytes_stored` is the compressed content's size, 0 for an empty document or one still stored as 0.4.1 stored it.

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

