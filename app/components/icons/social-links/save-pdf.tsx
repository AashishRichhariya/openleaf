import React, { useId } from 'react';

import { IconProps } from '@/types';

/**
 * A down arrow into a tray, cut out of a circle like the info icon. The cut-out is drawn as round
 * strokes in a mask, so its ends and corners are rounded. Each copy needs its own mask id.
 */
export const SavePdfIcon: React.FC<IconProps> = ({ size = 32 }) => {
  const maskId = useId();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 280 280"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
    >
      <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="280" height="280">
        <circle cx="140" cy="140" r="140" fill="#fff" />
        {/* The drawing at 90%, around the circle's centre */}
        <g
          transform="translate(140 140) scale(0.9) translate(-140 -140)"
          fill="none"
          stroke="#000"
          strokeWidth="34"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M140 65.75V158.6" />
          <path d="M101 119.6L140 158.6L179 119.6" />
          <path d="M83.25 175.56V196.75Q83.25 214.25 100.75 214.25H179.25Q196.75 214.25 196.75 196.75V175.56" />
        </g>
      </mask>
      <circle cx="140" cy="140" r="140" mask={`url(#${maskId})`} />
    </svg>
  );
};
