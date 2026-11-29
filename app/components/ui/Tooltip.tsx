import { ReactNode } from 'react';

/** Where the tooltip lines up with what it describes: `end` keeps one by the right edge on screen */
export type TooltipAlign = 'start' | 'center' | 'end';

interface TooltipProps {
  /** Nothing is shown without it */
  text?: string;
  align?: TooltipAlign;
  /** For the described element's aria-describedby */
  id?: string;
  children: ReactNode;
}

/** A short label shown below its children, on hover and on keyboard focus. CSS only. */
export function Tooltip({ text, align = 'center', id, children }: TooltipProps) {
  if (!text) return <>{children}</>;
  return (
    <span className="tooltip-anchor">
      {children}
      <span role="tooltip" id={id} className={`tooltip tooltip-${align}`}>
        {text}
      </span>
    </span>
  );
}
