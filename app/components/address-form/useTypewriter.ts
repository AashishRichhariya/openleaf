'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { TYPING } from './examples';

/**
 * Where the typing is: the word, how many of its letters show, and what happens to them. shown: the
 * whole word, erasing: letters going, empty: none left, typing: letters coming.
 */
export interface TypewriterAt {
  index: number;
  length: number;
  phase: 'shown' | 'erasing' | 'empty' | 'typing';
}

/** The first word, whole, as the server draws it */
export function typewriterStart(words: readonly string[]): TypewriterAt {
  return { index: 0, length: words[0].length, phase: 'shown' };
}

/** How long the typing stays at `at` before its next step, in milliseconds */
export function typewriterWait({ index, phase }: TypewriterAt, words: readonly string[]): number {
  if (phase === 'shown') return TYPING.holdTyped;
  if (phase === 'erasing') return TYPING.erasePerChar;
  if (phase === 'typing') return TYPING.typePerChar;
  return index === words.length - 1 ? TYPING.holdBeforeLoop : TYPING.holdErased;
}

/** The step after `at`: one letter less, or one more, and after the last word the first again */
export function typewriterStep(at: TypewriterAt, words: readonly string[]): TypewriterAt {
  if (at.phase === 'shown' || at.phase === 'erasing') {
    const length = at.length - 1;
    return { index: at.index, length, phase: length === 0 ? 'empty' : 'erasing' };
  }
  const index = at.phase === 'empty' ? (at.index + 1) % words.length : at.index;
  const length = at.length + 1;
  return { index, length, phase: length === words[index].length ? 'shown' : 'typing' };
}

/** The cursor after the letters, while they move */
export const TYPEWRITER_CURSOR = '|';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function prefersReducedMotion(): boolean {
  return matchMedia(REDUCED_MOTION).matches;
}

function onMotionChange(changed: () => void): () => void {
  const query = matchMedia(REDUCED_MOTION);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
}

/**
 * The words, typed letter by letter with a cursor after them, erased, then the next, in a loop. It
 * starts with the first word whole and no cursor, as the server drew it, and moves only while
 * `running`: paused, it stays where it was and goes on from there. Visitors who prefer reduced
 * motion get the first word, still, without a cursor.
 */
export function useTypewriter(words: readonly string[], running: boolean): string {
  const [text, setText] = useState(words[0]);
  const at = useRef(typewriterStart(words));
  // On the server and while hydrating, as reduced motion: still, and no cursor
  const still = useSyncExternalStore(onMotionChange, prefersReducedMotion, () => true);
  const moving = running && !still;

  useEffect(() => {
    if (!moving) return;
    const step = () => {
      at.current = typewriterStep(at.current, words);
      setText(words[at.current.index].slice(0, at.current.length));
      timer = window.setTimeout(step, typewriterWait(at.current, words));
    };
    let timer = window.setTimeout(step, typewriterWait(at.current, words));
    return () => window.clearTimeout(timer);
  }, [moving, words]);

  return moving ? `${text}${TYPEWRITER_CURSOR}` : text;
}
