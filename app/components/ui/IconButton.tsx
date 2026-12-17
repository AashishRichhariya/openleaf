import { ReactNode, useId } from 'react';

import { Tooltip, TooltipAlign } from './Tooltip';

interface IconButtonProps {
  icon: ReactNode;
  /** What assistive technology announces, as the icon has no text */
  label: string;
  /** Shown on hover and focus, when given */
  tooltip?: string;
  tooltipAlign?: TooltipAlign;
  onClick: () => void;
  /** Names it for styles and tests, beside the classes it shares with IconLink */
  className?: string;
}

/**
 * An icon that does something on this page, rather than link somewhere: it looks and behaves like
 * IconLink next to it (sizes, colours, hover, focus, tooltip). The browser's own button resets
 * (preflight.css) leave no box around the icon.
 */
export function IconButton({
  icon, label, tooltip, tooltipAlign, onClick, className,
}: IconButtonProps) {
  const tooltipId = useId();
  // A tooltip that only repeats the label would be read twice
  const describedBy = tooltip && tooltip !== label ? tooltipId : undefined;
  return (
    <Tooltip text={tooltip} align={tooltipAlign} id={tooltipId}>
      <button
        type="button"
        className={`nav-link social-link${className ? ` ${className}` : ''}`}
        aria-label={label}
        aria-describedby={describedBy}
        onClick={onClick}
      >
        {icon}
      </button>
    </Tooltip>
  );
}
