import Image from 'next/image';
import Link from 'next/link';

import { GitHubIcon } from './icons/social-links/github';
import { InfoIcon } from './icons/social-links/info';
import SavePdfButton from './print/SavePdfButton';
import { IconLink } from './ui';

export default function Navbar() {
  return (
    <nav className="navbar">
      <div className="navbar-container">
        <div className="navbar-logo">
          {/* It opens a new document in a new tab, so preloading it here is never used */}
          {/* data-umami-event: Umami's tracker sends it on click. New tabs only (see IconLink) */}
          <Link href="/" target="_blank" rel="noopener noreferrer" prefetch={false} data-umami-event="nav-logo">
            <Image
              src="/logo/animated-logo-minified.svg"
              alt="Openleaf Logo"
              width={150}
              height={60}
              priority
            />
          </Link>
        </div>
        <div className="navbar-links">
          {/* First, so that hiding it where there is no document moves nothing else */}
          <SavePdfButton />
          <IconLink
            href="/info"
            icon={<InfoIcon />}
            label="How does it work?"
            tooltip="How does it work?"
            event="nav-info"
          />
          {/* The last link, by the right edge: its tooltip lines up with that edge to stay on screen */}
          <IconLink
            href="https://github.com/AashishRichhariya/openleaf"
            icon={<GitHubIcon />}
            label="openleaf on GitHub"
            tooltip="openleaf on GitHub"
            tooltipAlign="end"
            event="nav-github"
          />
        </div>
      </div>
    </nav>
  );
}
