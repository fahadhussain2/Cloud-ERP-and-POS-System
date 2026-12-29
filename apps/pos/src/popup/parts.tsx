import { cn, type MoneyFormat } from '@erp/ui';
import { Check, Search } from 'lucide-react';
import { useEffect, useRef, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';

import { Key } from '../counter/Key';
import { currencySign, groupTyped } from './amount-text';

// What the counter's pop-ups are made of (W2-59 part C, D-169). A message has its place from the start, beside the label
// of the field it is about, so nothing moves when it comes.

/** One of a few ways, as a round button: pressed (the split's), or the one that is checked (a refund's). */
export const chipClass =
  'h-[38px] cursor-pointer rounded-full border border-box bg-surface px-2.5 text-sm font-medium whitespace-nowrap hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-field aria-checked:border-focus aria-checked:bg-select aria-checked:font-semibold aria-pressed:border-focus aria-pressed:bg-select aria-pressed:font-semibold';

/**
 * One of a few ways as a box, in a group that has the keys itself (`group outline-none`): the ring is on the chosen one.
 */
export const choiceClass =
  'inline-flex cursor-pointer items-center rounded-xl border border-box bg-surface text-[15px] font-medium whitespace-nowrap hover:bg-bg aria-checked:border-focus aria-checked:bg-select group-focus-visible:aria-checked:border-field group-focus-visible:aria-checked:shadow-ring';

/** A box to type in: the orange ring while it has the keys, a red edge when it is what is wrong. */
export const boxClass =
  'w-full min-w-0 rounded-xl border border-box bg-surface px-3 text-base text-ink outline-none placeholder:font-normal placeholder:text-off-ink focus:border-field focus:shadow-ring aria-invalid:border-bad';

const TONES = {
  plain: '',
  nil: '',
  good: 'bg-ok-soft text-ok',
  bad: 'bg-bad-soft text-bad',
  back: 'text-back',
};

/** The large numbers on top of a pop-up, side by side. */
export const Tiles = ({ children, columns = 2 }: { children: ReactNode; columns?: 1 | 2 | 3 }) => (
  <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
    {children}
  </div>
);

export function Tile({
  label,
  amount,
  tone = 'plain',
  live = false,
  testId,
  amountTestId,
}: {
  label: string;
  amount: string;
  /** `nil` is a quiet zero, `back` money that goes back to the customer. */
  tone?: keyof typeof TONES;
  /** It changes while somebody types: a screen reader says it. */
  live?: boolean;
  testId?: string;
  amountTestId?: string;
}) {
  return (
    <span
      role={live ? 'status' : undefined}
      data-testid={testId}
      data-tone={tone}
      className={cn(
        'min-w-0 rounded-xl px-4 py-3',
        TONES[tone] || 'bg-bg',
        tone === 'back' && 'bg-warn-soft',
      )}
    >
      <small
        className={cn('block text-[13px]', (tone === 'plain' || tone === 'nil') && 'text-muted-foreground')}
      >
        {label}
      </small>
      <b
        data-testid={amountTestId}
        className={cn(
          'block font-display leading-[39px] font-bold whitespace-nowrap tabular-nums',
          amount.length > 11 ? 'text-[26px]' : 'text-[34px]',
          tone === 'nil' && 'text-head-ink',
        )}
      >
        {amount}
      </b>
    </span>
  );
}

/** What is wrong with a field, a warning, or a plain fact about it: one line, in the place kept for it. */
export interface Note {
  text: string;
  tone?: 'bad' | 'warn' | 'plain';
}

/** A field's label, with its message at the other end of the line. */
export function LabelRow({
  label,
  htmlFor,
  id,
  note,
}: {
  label: string;
  /** The field it names; a group names itself with `id` instead. */
  htmlFor?: string;
  id?: string;
  note?: Note | null | undefined;
}) {
  const Name = htmlFor === undefined ? 'span' : 'label';
  return (
    <div className="mb-1.5 flex h-[18px] items-center justify-between gap-3">
      <Name
        {...(htmlFor === undefined ? { id } : { htmlFor })}
        className="flex-none text-[11.5px] font-semibold tracking-[0.06em] text-muted-foreground uppercase"
      >
        {label}
      </Name>
      {note && (
        <span
          role={note.tone === undefined || note.tone === 'bad' ? 'alert' : 'status'}
          title={note.text}
          className={cn(
            'truncate text-[13px] font-medium',
            { bad: 'text-bad', warn: 'text-warn', plain: 'text-muted-foreground tabular-nums' }[
              note.tone ?? 'bad'
            ],
          )}
        >
          {note.text}
        </span>
      )}
    </div>
  );
}

/** A box for an amount: grouped as it is typed. */
export const AmountInput = ({
  onText,
  locale,
  className,
  ...props
}: Omit<ComponentProps<'input'>, 'onChange'> & { onText: (text: string) => void; locale: string }) => (
  <input
    type="text"
    inputMode="numeric"
    autoComplete="off"
    className={cn(boxClass, 'font-semibold tabular-nums', className)}
    onChange={(e) =>
      onText(groupTyped(e.target.value, e.target.selectionStart ?? e.target.value.length, locale))
    }
    {...props}
  />
);

/** The search box on top of a list: the list's arrows and Enter work from it. */
export const SearchBox = ({ className, keys, ...props }: ComponentProps<'input'> & { keys?: string }) => (
  <div className="relative">
    <Search aria-hidden className="absolute start-[15px] top-1/2 size-5 -translate-y-1/2 text-head-ink" />
    <input
      data-autofocus=""
      type="text"
      role="combobox"
      autoComplete="off"
      spellCheck={false}
      className={cn(boxClass, 'h-12 rounded-[14px] ps-11', keys && 'pe-[52px]', className)}
      {...props}
    />
    {keys && (
      <Key aria-hidden className="absolute end-3.5 top-3.5">
        {keys}
      </Key>
    )}
  </div>
);

/**
 * A dropdown that knows how it was picked from: the mouse picks one for sure, while the keys walk through the closed list
 * a change at a time, until Enter.
 */
export function PickSelect({
  options,
  value,
  placeholder,
  className,
  onPick,
  onEnter,
  ...props
}: Omit<ComponentProps<'select'>, 'onChange' | 'value' | 'children'> & {
  /** `off`: listed, but it can't be chosen. */
  options: readonly { id: string; name: string; off?: boolean }[];
  /** '' while nothing is chosen. */
  value: string;
  /** Without one, something is always chosen. */
  placeholder?: string;
  onPick: (id: string, sure: boolean) => void;
  onEnter: () => void;
}) {
  const byKeys = useRef(false);
  return (
    <select
      className={cn(boxClass, 'h-[52px]', value === '' && 'text-muted-foreground', className)}
      value={value}
      onChange={(e) => onPick(e.target.value, !byKeys.current)}
      onPointerDown={() => (byKeys.current = false)}
      onKeyDown={(e) => {
        byKeys.current = true;
        if (e.key !== 'Enter') return;
        e.preventDefault();
        onEnter();
      }}
      {...props}
    >
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.id} value={o.id} disabled={o.off} className="text-ink disabled:text-off-ink">
          {o.name}
        </option>
      ))}
    </select>
  );
}

/** One bill in a line: whose it is, how many lines, its total. */
export const BillSummary = ({ who, detail, total }: { who: string; detail: string; total: string }) => (
  <div className="flex items-center justify-between gap-4 rounded-xl bg-bg px-3.5 py-2.5">
    <span className="min-w-0">
      <strong className="block truncate text-[15px] font-semibold" title={who}>
        {who}
      </strong>
      <small className="block truncate text-[12.5px] text-muted-foreground">{detail}</small>
    </span>
    <b className="flex-none text-lg font-semibold tabular-nums">{total}</b>
  </div>
);

/** The large box of a pop-up about one amount, with the currency inside it. */
export function MoneyBox({
  money,
  ...props
}: Omit<ComponentProps<typeof AmountInput>, 'locale'> & { money: MoneyFormat }) {
  const sign = currencySign(money);
  return (
    <div className="relative">
      <span
        aria-hidden
        className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-lg text-muted-foreground"
      >
        {sign}
      </span>
      <AmountInput
        locale={money.locale}
        className="h-14 text-2xl placeholder:text-faint dark:placeholder:text-off-ink"
        style={{ paddingInlineStart: 24 + 11 * sign.length }}
        {...props}
      />
    </div>
  );
}

/**
 * One choice of a few (the banks, the price tiers): one under the other, the whole name, a number to pick it by. The
 * list has the keys: 1–9 pick, ↑ ↓ move, Enter goes on.
 */
export function KeyList({
  id,
  label,
  labelledBy,
  options,
  value,
  invalid = false,
  onPick,
  onEnter,
}: {
  id?: string;
  label?: string;
  labelledBy?: string;
  options: readonly { id: string; name: string }[];
  value: string | null;
  invalid?: boolean;
  /** `sure`: picked by its number or a click, not on the way with ↑ ↓. */
  onPick: (id: string, sure: boolean) => void;
  onEnter: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-checked="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [value]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      return onEnter();
    }
    const at = options.findIndex((o) => o.id === value);
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    const next =
      by !== 0
        ? options[at === -1 && by === -1 ? options.length - 1 : (at + by + options.length) % options.length]
        : /^[1-9]$/.test(e.key)
          ? options[Number(e.key) - 1]
          : undefined;
    if (!next) return;
    e.preventDefault();
    onPick(next.id, by === 0);
  };
  return (
    <div
      ref={list}
      id={id}
      role="radiogroup"
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-invalid={invalid || undefined}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className="grid max-h-[272px] gap-2 overflow-y-auto rounded-xl focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-field"
    >
      {options.map((o, i) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          tabIndex={-1}
          aria-checked={o.id === value}
          onClick={() => onPick(o.id, true)}
          className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-box bg-surface px-3.5 py-1.5 text-start text-[15px] font-medium hover:bg-bg aria-checked:border-focus aria-checked:bg-select aria-checked:font-semibold"
        >
          {i < 9 && <Key aria-hidden>{i + 1}</Key>}
          <span className="min-w-0 wrap-anywhere">{o.name}</span>
          <Check
            aria-hidden
            strokeWidth={2.4}
            className={cn('ms-auto size-5 flex-none text-focus', o.id !== value && 'invisible')}
          />
        </button>
      ))}
    </div>
  );
}
