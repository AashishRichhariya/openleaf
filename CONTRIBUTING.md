# Contributing to openleaf

Thanks for your interest in openleaf.

**Bug reports and ideas are welcome**, as [GitHub issues](https://github.com/AashishRichhariya/openleaf/issues). **Code
from others isn't accepted for now**: please don't open pull requests. The rest of this file is how the maintainer works.

## Quick Start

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

The application will be running at `http://localhost:3000`. `pnpm dev:local` starts DynamoDB Local in Docker (the
`openleaf-dev-db` container, on 127.0.0.1:8000) if nothing answers there, creates the `openleaf-local-dev` table, and
runs the development server against it, whatever `.env.local` holds. Never run `pnpm dev` in a checkout whose
`.env.local` points at production: typing in the editor saves.

## Editing the info page

The info page (`/info`) is built from [`content/info.json`](content/info.json), the editor's own document format, and
served as static HTML. It is never read from or saved to the database: the API refuses saves to `info`. To change it:

1. `pnpm dev:local`
2. `pnpm info:edit`: copies `content/info.json` into the local table as the document `info-draft`. It refuses to
   overwrite a draft holding edits that aren't in the file, unless you add `--force`.
3. Edit it at `http://localhost:3000/info-draft`, in the editor.
4. `pnpm info:save`: writes the draft back to `content/info.json`, and prints the block count and the text that
   changed.
5. Open a PR. The info page's screenshot tests fail until their baselines are re-recorded
   (`pnpm test:e2e:update --grep "visual: the info page"`), so that the change is reviewed.

Both commands only use DynamoDB Local (`http://127.0.0.1:*`, tables named `openleaf-local*`), and refuse anything
else. Equations can't be used on the info page: its HTML is drawn at build time, and equations are drawn in the
browser.

The title ("Welcome to openleaf") and the address box under it are not in `content/info.json`: they are part of the
page, in `app/info/page.tsx`. The box's example names and their timing are in
`app/components/address-form/examples.ts`.

## Checking analytics locally

openleaf sends Umami custom events (`app/components/analytics/track.ts`, the editor's `UsageEventsPlugin`, the
navbar's `data-umami-event` attributes). The e2e suite checks what the browser sends (`tests/e2e/app/umami-events.spec.ts`).
To see what a real Umami makes of it, run one on your machine. It never uses Umami Cloud: every URL is loopback, and
anything else is refused.

```bash
pnpm umami:local up      # Umami + Postgres in Docker on 127.0.0.1:3100, and the app on 127.0.0.1:3200 sending to it
pnpm umami:local data    # in another terminal: known visitors, then Umami's numbers checked (--out <dir> keeps them)
pnpm umami:local down    # removes the containers, their network and the data volume
```

- `up` runs the official Umami image (pinned in `scripts/umami-local.mjs`) and Postgres, creates the website
  `openleaf-local` with the goals `first-edit` and `address-open` and the funnel `writers` (`/info` → `address-open`
  → `first-edit` → `long-session`, 60 minutes), serves the copy of Umami Cloud's tracker
  (`tests/e2e/fixtures/umami-script.js`) on 127.0.0.1:3101 with `data-host-url` pointing at the local Umami, and runs
  `pnpm dev:local` with analytics on. Ctrl+C stops the app; Umami keeps its data until `down`.
- The dashboard is at `http://127.0.0.1:3100`, with this local container's default login, `admin` / `umami`.
- `data` empties the website, drives 7 visitors through the app in Chromium (2 campaigns, the address box, writing,
  features, 5 minutes passed with a fake clock), then reads Umami's stats, event properties, goals, funnel and UTM
  numbers through its API (first-edit by campaign: the Attribution report, first click, as UTM tags are only on the
  landing pageview) and compares them with the numbers expected in the script. It exits 1 if any differs.
- `pnpm dev:local` alone never sends analytics: only this tool turns it on (`OPENLEAF_LOCAL_UMAMI`), and only for
  loopback URLs.

## Reporting Bugs and Ideas

### Reporting Bugs

When reporting bugs:

- Check existing issues first to avoid duplicates
- Use a clear title and description
- Include steps to reproduce
- Mention your browser and OS
- Include screenshots or screen recordings when relevant

### Suggesting Features

For feature requests:

- Explain why the feature would be useful
- Keep it aligned with openleaf's philosophy
- Consider providing mockups or examples

### Branch Naming & Pull Requests

1. Create a new branch following our naming convention:
   - All lowercase with hyphens between words
   - For features: `feature/short-description` (e.g., `feature/code-blocks`)
   - For bugfixes: `bugfix/short-description` (e.g., `bugfix/table-alignment`)
   - For documentation: `docs/short-description` (e.g., `docs/api-reference`)
   - For maintenance tasks: `chore/short-description` (e.g., `chore/update-dependencies`)
   - For refactoring: `refactor/short-description` (e.g., `refactor/editor-state`)
   - For testing: `test/short-description` (e.g., `test/table-rendering`)
   - For style changes: `style/short-description` (e.g., `style/button-colors`)
2. Make your changes, with tests (see [Testing](#testing))
3. Run `pnpm test:e2e`, then submit a PR to the `develop` branch (not directly to `main`). CI is paused for now, so say in the PR
   that the suite passed locally.

## Code Guidelines

### Commit Messages

- Use present tense and imperative mood
- Keep the first line short (< 72 characters)
- Format: `type(scope): description` (e.g., `feat(editor): add code block support`)

### Code Style

- We use TypeScript for type safety
- Follow the existing patterns in the codebase
- Use ESLint and Prettier for formatting (configs are in the repo)
- For CSS, use Tailwind utility classes when possible

## Testing

Every feature and bug fix comes with end-to-end tests. They run in Docker, so all you need is Docker and bash:

```bash
pnpm test:e2e                          # the whole suite, in Chromium, Firefox and WebKit
pnpm test:e2e --project=chromium --grep "table"   # a subset, while you work
```

- Run the full suite before you open or update a pull request.
- CI is paused for now: the local run is the only check before anything is merged.
- [tests/e2e/README.md](tests/e2e/README.md) explains how to add tests for a feature or a fix, and how to update a
  baseline when you change behavior on purpose.

## Project Structure

```
openleaf/
├── app/                  # Next.js app directory
│   ├── [slug]/           # Dynamic routes: every document
│   ├── info/             # The info page, built from content/info.json
│   ├── components/       # React components
│   │   ├── editor/       # Editor components
│   │   ├── address-form/ # openleaf.xyz/[name] →, on the 404 and info pages
│   │   ├── analytics/    # Analytics components
│   │   └── social-links/ # Social link components
│   ├── hooks/            # Custom React hooks
│   └── utils/            # Utility functions
├── content/              # The info page's content (info.json)
├── scripts/              # pnpm dev:local, info:edit and info:save
├── server/               # Server-side code
├── public/               # Static assets
└── types/                # TypeScript types
```

## Technologies

- [Lexical](https://lexical.dev/) - Text editor framework
- [Next.js](https://nextjs.org/) - React framework
- [KaTeX](https://katex.org/) - Equations
- [Tailwind CSS](https://tailwindcss.com/) - For styling
- [DynamoDB](https://aws.amazon.com/dynamodb/) - For storage

## License

openleaf is licensed under the GNU AGPL, version 3 only (see [LICENSE](LICENSE)). The name and the logo are
trademarks, not covered by it (see [TRADEMARKS.md](TRADEMARKS.md)).
