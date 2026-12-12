'use client';

import { useRouter } from 'next/navigation';
import { FocusEvent, FormEvent, KeyboardEvent, useId, useState } from 'react';

import { fitsSlugLimit, isRefusedByForm } from '../../utils/slugs';

import { useTypewriter } from './useTypewriter';

const ENTER_TIP = 'Type any name, or press Enter for a random page.';
const TAB_TIP = 'Type any name, or press Tab for the suggestion.';

/** Why a name can't be opened, or null if it can */
function problemWith(name: string): string | null {
  if (name.includes('/')) return 'A name can\'t contain "/".';
  // The browser would resolve them to another address
  if (/^\.+$/.test(name)) return 'Pick a name with letters or numbers.';
  if (isRefusedByForm(name)) return 'This name is not available. Try another one.';
  if (!fitsSlugLimit(name)) return 'That name is too long.';
  return null;
}

type AddressFormProps = {
  /** Opens in a new tab, and leaves this page as it is */
  newTab?: boolean;
} & (
  /**
   * A random name (the 404 page): the placeholder, put in by Tab or → in the empty box, and what an
   * empty box opens
   */
  | { suggestion: string; examples?: never }
  /**
   * Names typed in a loop as the placeholder (the info page), shared by everyone: the box empties when
   * focused, and an empty box opens a new document with a random name (/), never one of them
   */
  | { examples: readonly string[]; suggestion?: never }
);

/** openleaf.xyz/[name] →: opens the document of the name typed (app/not-found, app/info) */
export default function AddressForm({ suggestion, examples, newTab = false }: AddressFormProps) {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const id = useId();
  const name = value.trim();
  const problem = name ? problemWith(name) : null;
  const typed = useTypewriter(examples ?? [''], !!examples && !focused && !value);
  const placeholder = suggestion ?? (focused ? '' : typed);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const accepts = event.key === 'Tab' || event.key === 'ArrowRight';
    const modified = event.shiftKey || event.altKey || event.ctrlKey || event.metaKey;
    if (!suggestion || !accepts || value || modified) return;
    event.preventDefault();
    setValue(suggestion);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (problem) return;
    // An empty box: the suggestion, or / (a new document with a random name)
    const href = `/${encodeURIComponent(name || suggestion || '')}`;
    if (newTab) window.open(href, '_blank', 'noopener');
    else router.push(href);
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
          <input
            id={id}
            className="address-form-input"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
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
          : !value && (
            <>
              {/* Instead of the Enter tip, with a keyboard, while the form is focused (CSS) */}
              {suggestion && <span className="address-form-tip address-form-tip-tab">{TAB_TIP}</span>}
              <span className="address-form-tip address-form-tip-enter">{ENTER_TIP}</span>
            </>
          )}
      </p>
    </form>
  );
}
