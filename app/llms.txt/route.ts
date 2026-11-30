import {
  GITHUB_URL,
  INFO_URL,
  REDDIT_URL,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_URL,
} from '../utils/site';

// What openleaf is, for AI agents, in the llms.txt format (https://llmstxt.org). Built once.
export const dynamic = 'force-static';

const LLMS_TXT = `# ${SITE_NAME}

> ${SITE_DESCRIPTION}

openleaf is open source under the GNU AGPL v3.

## How it works

- Open any address, such as ${SITE_URL}/anything-you-want, and start typing.
- Your writing saves automatically. Share the URL, or come back to it later.
- No account, download or setup.
- Anyone with a document's URL can read and edit it, so don't store private information.

## Features

- Markdown shortcuts: headings, bulleted and numbered lists, checklists, quotes, dividers, links, inline code, code blocks and equations
- A command menu: press / for every formatting option
- Tables: from the / menu, or by typing /NxM (such as /3x4), up to 1000 cells
- Code blocks with syntax highlighting and line numbers
- LaTeX equations, inline and block
- Checklists
- Links: Markdown links, URLs detected as you type, and a URL pasted over selected text

## Links

- [About openleaf](${INFO_URL}): how it works, the features and answers to common questions
- [Source code](${GITHUB_URL}): the GitHub repository, with issues for bug reports and feature requests
- [Community](${REDDIT_URL}): r/openleaf_xyz on Reddit
`;

export function GET(): Response {
  return new Response(LLMS_TXT, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
