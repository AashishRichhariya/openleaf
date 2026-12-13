'use client';

import { useEffect } from 'react';

import { infoLinkTarget } from './infoLinks';
import { track } from './track';

/**
 * Sends Umami's info-link event for each link followed in the info page's content (`to`: where it
 * leads, infoLinks.ts). One listener on the document, which runs after the editor's own (it opens
 * the link, in a new tab): nothing is drawn, and the link works as before. Sent later, as every
 * event (track.ts); if the page is left first, it is sent on the way out.
 */
export default function InfoLinkEvents(): null {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      // A middle click opens the link too; other buttons don't
      if (event.type === 'auxclick' && event.button !== 1) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest('a[href]');
      if (!(link instanceof HTMLAnchorElement) || !link.closest('.editor-input')) return;
      track('info-link', { to: infoLinkTarget(link.href) });
    };
    document.addEventListener('click', onClick);
    document.addEventListener('auxclick', onClick);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('auxclick', onClick);
    };
  }, []);
  return null;
}
