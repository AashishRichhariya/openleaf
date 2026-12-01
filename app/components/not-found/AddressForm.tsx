'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, KeyboardEvent, useId, useState } from 'react';

import { fitsSlugLimit, isReservedSlug } from '../../utils/slugs';

/** Why a name can't be opened, or null if it can */
function problemWith(name: string): string | null {
  if (name.includes('/')) return 'A name can\'t contain "/".';
  // The browser would resolve them to another address
  if (/^\.+$/.test(name)) return 'Pick a name with letters or numbers.';
  if (isReservedSlug(name)) return 'This name is not available. Try another one.';
  if (!fitsSlugLimit(name)) return 'That name is too long.';
  return null;
}

/**
 * openleaf.xyz/[name] →: opens the document of the name typed. The suggestion is the placeholder:
 * Tab or → in the empty box puts it in, and Tab with text in the box moves on as usual.
 */
export default function AddressForm({ suggestion }: { suggestion: string }) {
  const router = useRouter();
  const [value, setValue] = useState('');
  const id = useId();
  const name = value.trim();
  const problem = name ? problemWith(name) : null;
  const canOpen = !!name && !problem;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const accepts = event.key === 'Tab' || event.key === 'ArrowRight';
    const modified = event.shiftKey || event.altKey || event.ctrlKey || event.metaKey;
    if (!accepts || value || modified) return;
    event.preventDefault();
    setValue(suggestion);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canOpen) router.push(`/${encodeURIComponent(name)}`);
  };

  return (
    <form className="not-found-form" onSubmit={onSubmit}>
      <label htmlFor={id} className="not-found-label">Choose your own address</label>
      <div className="not-found-row">
        <span className="not-found-prefix"><span className="not-found-site">openleaf</span>.xyz/</span>
        <div className="not-found-field">
          <input
            id={id}
            className="not-found-input"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={suggestion}
            aria-describedby={`${id}-hint`}
            aria-invalid={!!problem}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
          />
          <button type="submit" className="not-found-go" disabled={!canOpen} aria-label="Open">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M4 10h11M11 5.5 15.5 10 11 14.5" />
            </svg>
          </button>
        </div>
      </div>
      <p id={`${id}-hint`} className="not-found-hint" aria-live="polite">
        {problem
          ? <span className="not-found-problem">{problem}</span>
          // Only while the box is empty and focused, and with a keyboard (CSS)
          : !value && <span className="not-found-tip">Type any name, or press Tab for the suggestion.</span>}
      </p>
    </form>
  );
}
