import Image from 'next/image';
import Link from 'next/link';

import { GitHubIcon } from './icons/social-links/github';
import { InfoIcon } from './icons/social-links/info';
import { RedditIcon } from './icons/social-links/reddit';
import { IconLink } from './ui';

export default function Navbar() {
  return (
    <nav className="navbar">
      <div className="navbar-container">
        <div className="navbar-logo">
          {/* It opens a new document in a new tab, so preloading it here is never used */}
          <Link href="/" target="_blank" rel="noopener noreferrer" prefetch={false}>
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
          <IconLink
            href="/info"
            icon={<InfoIcon />}
            label="How does it work?"
            tooltip="How does it work?"
          />
          <IconLink
            href="https://www.reddit.com/r/openleafEditor/"
            icon={<RedditIcon />}
            label="Join the community"
            tooltip="Join the community"
          />
          {/* The last link, by the right edge: its tooltip lines up with that edge to stay on screen */}
          <IconLink
            href="https://github.com/AashishRichhariya/openleaf"
            icon={<GitHubIcon />}
            label="Star us on GitHub"
            tooltip="Star us on GitHub"
            tooltipAlign="end"
          />
        </div>
      </div>
    </nav>
  );
}
