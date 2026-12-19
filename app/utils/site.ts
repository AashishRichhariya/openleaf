/** What the site says about itself, in one place: its address, name, description and links */

export const SITE_URL = 'https://www.openleaf.xyz';
export const SITE_NAME = 'openleaf';

// About 155 characters, which search results show in full
export const SITE_DESCRIPTION = 'openleaf is a free, open-source online notepad and rich text editor. Open any URL and '
  + 'write, no account needed: Markdown, tables, code and LaTeX equations.';

// Only what openleaf is and does
export const SITE_KEYWORDS = [
  'online notepad',
  'online text editor',
  'browser notepad',
  'no signup notepad',
  'markdown editor',
  'rich text editor',
  'minimalist editor',
  'online scratchpad',
  'quick notes',
  'temporary notes',
  'shareable notes',
  'LaTeX equation editor',
  'open source editor',
];

/*
 * The general link preview (0.12.0): the card chat apps show for /, /info, the 404 page and any
 * route without its own, and the description of a page with no text of its own (server/preview.ts)
 */
export const PREVIEW_TITLE = 'openleaf: notes in seconds';
export const PREVIEW_DESCRIPTION = 'The easiest online notepad: open any address and write. No sign-up, with Markdown, '
  + 'tables, code and LaTeX built in.';

/** What the one preview image of every card (public/link-preview/opengraph-image.png) shows */
export const PREVIEW_IMAGE_ALT = 'openleaf: A notepad at any address';

/** The 404 page's title (app/not-found, and app/[slug] for names that are never documents) */
export const NOT_FOUND_TITLE = `${SITE_NAME} | not available`;

export const INFO_URL = `${SITE_URL}/info`;
export const INFO_TITLE = 'openleaf: free online notepad and rich text editor, no signup';

export const GITHUB_URL = 'https://github.com/AashishRichhariya/openleaf';
export const REDDIT_URL = 'https://www.reddit.com/r/openleaf_xyz/';
export const LICENSE_URL = 'https://www.gnu.org/licenses/agpl-3.0.html';

/** The features, in the words people search for */
export const FEATURES = [
  'Markdown shortcuts',
  'Tables',
  'Code blocks with syntax highlighting',
  'LaTeX equations',
  'Checklists',
  'Links',
];
