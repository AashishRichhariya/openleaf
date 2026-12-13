import Link from 'next/link';
import { ReactNode, useId } from 'react';

import { Tooltip, TooltipAlign } from './Tooltip';

interface IconLinkProps {
  href: string;
  icon: ReactNode;
  /** What assistive technology announces, as the icon has no text */
  label: string;
  /** Shown on hover and focus, when given */
  tooltip?: string;
  tooltipAlign?: TooltipAlign;
  /**
   * Umami's event for a click, as data-umami-event (Umami's tracker sends it). Only for this link's
   * new tab: on a same-tab link, the tracker would hold the navigation until it has sent.
   */
  event?: string;
}

/** An icon that links somewhere, in a new tab. */
export function IconLink({ href, icon, label, tooltip, tooltipAlign, event }: IconLinkProps) {
  const tooltipId = useId();
  // A tooltip that only repeats the label would be read twice
  const describedBy = tooltip && tooltip !== label ? tooltipId : undefined;
  return (
    <Tooltip text={tooltip} align={tooltipAlign} id={tooltipId}>
      <Link
        href={href}
        target="_blank"
        rel="noopener"
        className="nav-link social-link"
        aria-label={label}
        aria-describedby={describedBy}
        data-umami-event={event}
      >
        {icon}
      </Link>
    </Tooltip>
  );
}
