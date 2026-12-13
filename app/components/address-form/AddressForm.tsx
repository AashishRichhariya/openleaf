'use client';

import { useRouter } from 'next/navigation';
import { FocusEvent, FormEvent, useId, useState } from 'react';

import { fitsSlugLimit, isRefusedByForm } from '../../utils/slugs';
import { track } from '../analytics/track';

import { EXAMPLE_NAMES } from './examples';
import { useTypewriter } from './useTypewriter';

const TIP = 'Type any name, or press Enter for a random page.';

/** Why a name can't be opened, or null if it can */
function problemWith(name: string): string | null {
  if (name.includes('/')) return 'A name can\'t contain "/".';
  // The browser would resolve them to another address
  if (/^\.+$/.test(name)) return 'Pick a name with letters or numbers.';
  if (isRefusedByForm(name)) return 'This name is not available. Try another one.';
  if (!fitsSlugLimit(name)) return 'That name is too long.';
  return null;
}

/**
 * openleaf.xyz/[name] →: opens the document of the name typed (app/not-found, app/info). The example
 * names type themselves in as the placeholder while the box is empty and not focused. They are
 * shared by everyone, so they are never put in: the box empties when focused, and an empty box
 * opens / (a new document with a random name).
 *
 * Each page opened sends Umami's address-open event (`page`: where the form is; `how`: a name typed,
 * or a random one), later, with this page's path: the navigation never waits for it.
 */
export default function AddressForm({ page }: { page: 'info' | '404' }) {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const id = useId();
  const name = value.trim();
  const problem = name ? problemWith(name) : null;
  const example = useTypewriter(EXAMPLE_NAMES, !focused && !value);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (problem) return;
    track('address-open', { page, how: name ? 'typed' : 'random' });
    router.push(`/${encodeURIComponent(name)}`);
  };

  // Focus moving between the box and → is still focus in the form
  const onBlur = (event: FocusEvent<HTMLFormElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
  };

  return (
    <form className="address-form" onSubmit={onSubmit} onFocus={() => setFocused(true)} onBlur={onBlur}>
      <label htmlFor={id} className="address-form-label">Choose your own address</label>
      <div className="address-form-row">
        <span className="address-form-prefix"><span className="address-form-site">openleaf</span>.xyz/</span>
        <div className="address-form-field">
          {/*
            * While the example names move, they are drawn over the empty box with a caret after them
            * (a placeholder can't hold a caret); still, they are the placeholder, as the server drew it
            */}
          {example.moving && (
            <span className="address-form-example" aria-hidden="true">
              {example.text}<span className="address-form-caret" />
            </span>
          )}
          <input
            id={id}
            className="address-form-input"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={focused || example.moving ? '' : example.text}
            aria-describedby={`${id}-hint`}
            aria-invalid={!!problem}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
          />
          <button type="submit" className="address-form-go" disabled={!!problem} aria-label="Open">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M4 10h11M11 5.5 15.5 10 11 14.5" />
            </svg>
          </button>
        </div>
      </div>
      <p id={`${id}-hint`} className="address-form-hint" aria-live="polite">
        {problem
          ? <span className="address-form-problem">{problem}</span>
          : !value && <span className="address-form-tip">{TIP}</span>}
      </p>
    </form>
  );
}
