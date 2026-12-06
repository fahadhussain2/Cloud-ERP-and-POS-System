import { cn, Input, moveSelection } from '@erp/ui';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { FIELD_BOX, FieldNote } from './Field';
import { useFloating } from './floating';

// A search box with its results under it, worked from the keyboard (W2-13; PRD §1 principle 2, keyboard first): the
// first hit is highlighted, ↑ ↓ PageUp PageDown move the highlight (the shared moveSelection), Enter takes the
// highlighted hit, Esc closes the list; the mouse still clicks. A combobox with aria-activedescendant, so a screen
// reader follows the highlight while focus stays in the box. Used by the item search, the customer/supplier search
// and the searchable pickers (owner answer 3).
//
// The list is never drawn inside the box's container, which may cut it off: a dialog's scrolling middle, a table, a
// panel that hides what overflows (owner, staging 2026-11-08; W2-29, owner 2026-12-05). In a dialog it hangs from the
// dialog itself, over it, so it can still be clicked and scrolled (a list outside a modal dialog can't); anywhere else
// it hangs from the page.

/** The list's full height (`max-h-64`), and the room under the box below which it opens above instead (about five
 * rows), in px. */
const LIST = { max: 256, room: 160, boxWidth: true };

export function SearchBox<T>({
  label,
  listLabel,
  text,
  onText,
  hits,
  hitKey,
  children,
  onPick,
  onEscape,
  onBlur,
  placeholder,
  autoFocus,
  error,
  className,
}: {
  label: string;
  listLabel: string;
  text: string;
  onText: (text: string) => void;
  /** The results to show; none closes the list. */
  hits: readonly T[];
  hitKey: (hit: T) => string;
  /** How a hit reads in the list. */
  children: (hit: T) => ReactNode;
  onPick: (hit: T) => void;
  /** Esc: closes the list and anything else the caller wants. */
  onEscape: () => void;
  onBlur?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  /** The field's problem, shown under it (owner answer 6). */
  error?: ReactNode;
  className?: string;
}) {
  const listId = useId();
  const field = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // Opened by a typed character (the item field, W2-16): the caret goes after it, so typing carries on.
  useEffect(() => {
    const box = input.current;
    if (autoFocus && box) box.setSelectionRange(box.value.length, box.value.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the box opens
  }, []);
  const [active, setActive] = useState(0);
  // New results start on their first hit (compared by their keys, so a caller may pass a fresh array each time).
  const keys = JSON.stringify(hits.map(hitKey));
  const [shown, setShown] = useState(keys);
  if (shown !== keys) {
    setShown(keys);
    setActive(0);
  }
  const open = hits.length > 0;
  const optionId = (i: number) => `${listId}-${i}`;

  const { host, place } = useFloating(field, open, LIST);

  // The highlight stays in view as it moves.
  useEffect(() => {
    if (open) document.getElementById(optionId(active))?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- optionId only joins listId, which never changes
  }, [active, open]);

  const list = open && (
    <ul
      id={listId}
      role="listbox"
      aria-label={listLabel}
      style={place}
      className="z-50 m-0 max-h-64 list-none overflow-auto rounded-xl border border-line bg-surface p-1 shadow-panel"
    >
      {hits.map((h, i) => (
        <li
          key={hitKey(h)}
          id={optionId(i)}
          role="option"
          aria-selected={i === active}
          className="cursor-pointer rounded-md px-2.5 py-1.5 text-sm aria-selected:bg-surface-2"
          // Keep focus in the box, so the click doesn't close the list first.
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => setActive(i)}
          onClick={() => onPick(h)}
        >
          {children(h)}
        </li>
      ))}
    </ul>
  );

  return (
    <div className={cn('relative', className)} ref={field}>
      <Input
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? optionId(active) : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${listId}-note` : undefined}
        ref={input}
        autoFocus={autoFocus}
        className={FIELD_BOX}
        value={text}
        placeholder={placeholder}
        onChange={(e) => onText(e.target.value)}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            // The list closes first; a dialog around it stays open.
            if (open) e.stopPropagation();
            onEscape();
            return;
          }
          if (e.key === 'Enter') {
            const hit = hits[active];
            if (!hit) return;
            e.preventDefault();
            onPick(hit);
            return;
          }
          const next = moveSelection(active, e.key, hits.length);
          if (next === null) return;
          e.preventDefault();
          setActive(next);
        }}
      />
      {list && host ? createPortal(list, host) : null}
      <FieldNote id={`${listId}-note`} error={error} />
    </div>
  );
}
