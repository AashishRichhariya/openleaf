'use client';

import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';

export const TOAST_DURATION = 5000;

interface ToastProps {
  message: ReactNode;
  /** Shows an × that closes it */
  dismissible?: boolean;
  /** Milliseconds until it closes itself, or null to keep it until it is closed */
  duration?: number | null;
  /** Called when it closes, by its × or its timer */
  onClose?: () => void;
}

/**
 * A short message at the bottom of the page. Its timer waits while the pointer or focus is on it,
 * so that it can be read to the end.
 */
export function Toast({
  message,
  dismissible = false,
  duration = TOAST_DURATION,
  onClose,
}: ToastProps) {
  const [open, setOpen] = useState(true);
  const [paused, setPaused] = useState(false);
  const remaining = useRef(duration ?? 0);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  const close = useCallback(() => {
    setOpen(false);
    onCloseRef.current?.();
  }, []);

  useEffect(() => {
    if (duration === null || paused || !open) return;
    const started = Date.now();
    const timer = setTimeout(close, remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current -= Date.now() - started;
    };
  }, [duration, paused, open, close]);

  if (!open) return null;
  return (
    <div
      className="toast"
      role="status"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="toast-message">{message}</span>
      {dismissible && (
        <button type="button" className="toast-dismiss" onClick={close} aria-label="Dismiss">
          ×
        </button>
      )}
    </div>
  );
}
