/**
 * The example names the address box types, erases and types again, in this order, in a loop (the
 * info and 404 pages). The first is in the page's HTML, and is all that visitors who prefer reduced
 * motion see.
 * Two names in a row never share a word (tests/e2e/app/address-form.spec.ts).
 */
export const EXAMPLE_NAMES = [
  'give-it-a-try',
  'grocery-list',
  'math-notes',
  'my-novel',
  'big-ideas',
  'weekend-plans',
  'exam-prep',
  'blog-draft',
  'team-brainstorm',
  'song-lyrics',
  'meeting-notes',
  'party-planning',
  'shower-thoughts',
  'packing-list',
  'interview-prep',
  'project-ideas',
  'book-club',
  'hello-world',
  'dream-log',
  'anything-you-like',
] as const;

/** How the names are typed and erased, in milliseconds. Tune them here. */
export const TYPING = {
  /** Between two letters typed */
  typePerChar: 50,
  /** Between two letters erased */
  erasePerChar: 40,
  /** A name fully shown, before it is erased */
  holdTyped: 650,
  /** The box empty, before the next name */
  holdErased: 350,
  /** The last name fully shown, before it is erased and the first comes round again */
  holdLastTyped: 800,
} as const;
