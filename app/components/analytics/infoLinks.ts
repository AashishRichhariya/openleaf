/**
 * What a link in the info page's content leads to, for Umami's info-link event: a short fixed name
 * taken from its href (never from its text), so that a report reads "katex" or "issues".
 */
export type InfoLinkTarget = 'home' | 'example' | 'katex' | 'releases' | 'issues' | 'license' | 'other';

const OPENLEAF_HOSTS = new Set(['openleaf.xyz', 'www.openleaf.xyz']);
const REPOSITORY = '/aashishrichhariya/openleaf';

/** The path itself, or one below it */
const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

export function infoLinkTarget(href: string): InfoLinkTarget {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return 'other';
  }
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase().replace(/\/+$/, '');
  if (OPENLEAF_HOSTS.has(host)) return path === '' ? 'home' : 'example';
  if (host === 'katex.org' || host === 'www.katex.org') return 'katex';
  if (host === 'github.com' && under(path, `${REPOSITORY}/releases`)) return 'releases';
  if (host === 'github.com' && under(path, `${REPOSITORY}/issues`)) return 'issues';
  if ((host === 'www.gnu.org' || host === 'gnu.org') && path.startsWith('/licenses/agpl')) return 'license';
  return 'other';
}
