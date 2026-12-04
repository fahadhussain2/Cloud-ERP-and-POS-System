import { cn } from '@erp/ui';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { FIELD_LABEL, REQUIRED } from './Field';
import { SearchBox } from './SearchBox';

// A pick from a list that keeps growing (owner answer 3: past about 15 options a search, not a dropdown), when the
// whole list is already on the screen (the suppliers in a screen's lookups): type a code or name, ↑ ↓ and Enter
// (W2-13). The picked one shows as "code · name"; typing again clears the pick until another is taken. With `onAdd`, a
// search that finds nothing offers "+ Add brand "VALEO"" as its line: it adds the name and picks it (W2-24).

export interface ListPickerOption {
  id: string;
  /** Searched and shown before the name, where the list has codes (suppliers, categories). */
  code?: string;
  name: string;
}

const shown = (o: ListPickerOption) => (o.code ? `${o.code} · ${o.name}` : o.name);

const MOST = 20;
/** The id of the "+ Add …" line: real ids are uuids, so none has it. */
const ADD = '+add';

/** Adding a name that isn't in the list yet (W2-24). */
export interface ListPickerAdd {
  /** The line's words for the typed name: 'Add brand "VALEO"'. */
  label: (name: string) => string;
  /** Adds it; the new option, or null when it couldn't be added (the caller says why). */
  add: (name: string) => Promise<ListPickerOption | null>;
}

export function ListPicker({
  label,
  options,
  value,
  onChange,
  error,
  disabled,
  className,
  hideLabel = false,
  placeholder,
  onAdd,
  required = false,
  floating = 'inline',
}: {
  label: string;
  options: readonly ListPickerOption[];
  /** The picked option's id, or '' for none. */
  value: string;
  onChange: (id: string) => void;
  error?: string | null | undefined;
  disabled?: boolean;
  className?: string;
  /** Read by screen readers but not shown: a filter in a list's toolbar. */
  hideLabel?: boolean;
  /** Shown while none is picked, e.g. "All categories" in a filter. */
  placeholder?: string;
  onAdd?: ListPickerAdd;
  /** Marked with a star after the label (W2-24): a field the item needs. */
  required?: boolean;
  /** `page` in a table line, whose scrolling container would cut the list off (W2-24, owner on staging, 2026-12-04);
   * `inline` in a dialog (SearchBox). */
  floating?: 'page' | 'inline';
}) {
  const { t } = useTranslation();
  // Names added here, until the caller's list has them too.
  const [added, setAdded] = useState<ListPickerOption[]>([]);
  const all =
    added.length === 0 ? options : [...options, ...added.filter((a) => !options.some((o) => o.id === a.id))];
  const picked = all.find((o) => o.id === value);
  // What was typed since the last pick; null shows the picked option.
  const [typed, setTyped] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);
  const q = typed?.trim().toLowerCase() ?? '';
  const found =
    q === '' || closed
      ? []
      : all
          .filter((o) => (o.code ?? '').toLowerCase().includes(q) || o.name.toLowerCase().includes(q))
          .slice(0, MOST);
  const name = typed?.trim() ?? '';
  const hits: ListPickerOption[] =
    found.length === 0 && onAdd && q !== '' && !closed ? [{ id: ADD, name: onAdd.label(name) }] : found;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <span className={cn(FIELD_LABEL, hideLabel && 'sr-only', required && REQUIRED)}>{label}</span>
      <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0">
        <SearchBox
          label={label}
          listLabel={label}
          placeholder={placeholder ?? t('app.searchCodeName')}
          text={typed ?? (picked ? shown(picked) : '')}
          onText={(v) => {
            setTyped(v);
            setClosed(false);
            if (value) onChange('');
          }}
          hits={hits}
          hitKey={(o) => o.id}
          onPick={(o) => {
            if (o.id !== ADD) {
              setTyped(null);
              onChange(o.id);
              return;
            }
            void onAdd?.add(name).then((n) => {
              if (!n) return;
              setAdded((a) => [...a, n]);
              setTyped(null);
              onChange(n.id);
            });
          }}
          onEscape={() => setClosed(true)}
          floating={floating}
          error={error ?? undefined}
        >
          {(o) =>
            o.id === ADD ? (
              <span className="flex items-center gap-1.5 font-medium">
                <Plus aria-hidden="true" className="size-3.5" />
                {o.name}
              </span>
            ) : (
              <>
                {o.code && <span className="font-mono text-xs text-muted-foreground">{o.code}</span>} {o.name}
              </>
            )
          }
        </SearchBox>
      </fieldset>
    </div>
  );
}
