import { cn, Input, Label } from '@erp/ui';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { addDays } from '../shopDay';
import { useDates } from './dates';
import { FIELD_BOX, FIELD_LABEL, FieldNote } from './Field';
import { useFloating } from './floating';

// Our own date box (W2-29, D-141; owner, 2026-12-05): it shows and takes the date DAY FIRST, DD/MM/YYYY, whatever the
// browser's language. The browser's own date box (<input type="date">) showed mm/dd/yyyy on an English (US) Chrome, and
// no page can change its format. What it stores and the API gets stays YYYY-MM-DD.
//
// Typed: 05/12/2026, 5/12/2026, 5-12-2026, 5.12.2026 or 05122026, kept as soon as a whole date is typed (a report filter
// doesn't change at each key); a two-digit year (5.12.26) when you leave the box. A date that doesn't exist, or is
// outside min/max, says so under the box and the field keeps its last good date. Emptied, the field is empty: a screen
// that saves asks for the date, one that only shows takes today (owner answer 2).
//
// The month: its button or Alt+↓ opens it on the chosen day, Monday first (owner answer 1); ← → a day, ↑ ↓ a week,
// PageUp/PageDown a month, Home/End the week's Monday and Sunday, Enter picks, Esc closes; the mouse clicks. It hangs
// from the dialog in a dialog, else from the page (ui/floating.ts), so nothing cuts it off. Text through i18n keys, names
// of days and months in the shop's locale, logical CSS (rule 10).

/** YYYY-MM-DD as DD/MM/YYYY; '' stays ''. */
export function showDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/**
 * A date typed day first as YYYY-MM-DD, or null when it isn't a whole, real date. A two-digit year (20xx) only with
 * `shortYear`: while typing, "5/12/20" is the start of 2026, not 2020.
 */
export function parseDay(text: string, shortYear = false): string | null {
  const t = text.replace(/\s+/g, '');
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(t) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(t);
  if (!m) return null;
  const [, dd, mm, yy] = m as unknown as [string, string, string, string];
  if (yy.length === 2 && !shortYear) return null;
  const year = yy.length === 2 ? 2000 + Number(yy) : Number(yy);
  const month = Number(mm);
  const day = Number(dd);
  const at = new Date(Date.UTC(year, month - 1, day));
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) return null;
  return at.toISOString().slice(0, 10);
}

/** The month's first day, moved by `months`. */
const monthOf = (iso: string, months = 0) => {
  const d = new Date(`${iso.slice(0, 7)}-01T00:00:00.000Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
};
/** The same day `months` later, the month's last day when it has fewer. */
const addMonths = (iso: string, months: number) => {
  const first = monthOf(iso, months);
  const last = addDays(monthOf(iso, months + 1), -1);
  const day = `${first.slice(0, 8)}${iso.slice(8)}`;
  return day > last ? last : day;
};
/** 0 for Monday … 6 for Sunday. */
const weekday = (iso: string) => (new Date(`${iso}T00:00:00.000Z`).getUTCDay() + 6) % 7;

/** The month's height (its title, 6 weeks), and the room under the box below which it opens above. */
const MONTH = { max: 340, room: 340, boxWidth: false };

export interface DateBoxProps {
  id?: string;
  /** YYYY-MM-DD, or '' for none. */
  value: string;
  /** A whole date typed or picked (YYYY-MM-DD), or '' when the box is emptied. */
  onChange: (value: string) => void;
  min?: string | undefined;
  max?: string | undefined;
  /** The screen's problem with the date; the box's own (a wrong date) comes first. */
  error?: ReactNode;
  hint?: ReactNode;
  onBlur?: () => void;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}

/** The box alone, for a field whose label is drawn elsewhere (a report filter). */
export function DateBox({
  id,
  value,
  onChange,
  min,
  max,
  error,
  hint,
  onBlur,
  disabled,
  className,
  'aria-label': ariaLabel,
}: DateBoxProps) {
  const { t } = useTranslation();
  const dates = useDates();
  const own = useId();
  const boxId = id ?? own;
  const noteId = `${boxId}-note`;
  const field = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  /** What was typed since the last good date; null shows the stored date. */
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The day the month has focus on while it is open; null when closed. */
  const [active, setActive] = useState<string | null>(null);
  const open = active !== null;
  const { host, place } = useFloating(field, open, MONTH);

  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: dates.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const outside = (iso: string) => (min !== undefined && iso < min) || (max !== undefined && iso > max);
  const refusal = (iso: string) =>
    min !== undefined && iso < min
      ? t('app.date.tooEarly', { date: showDay(min) })
      : max !== undefined && iso > max
        ? t('app.date.tooLate', { date: showDay(max) })
        : null;

  /** Keeps a typed date when it is whole, real and allowed; says why not when `leaving`. */
  const commit = (text: string, leaving: boolean) => {
    const trimmed = text.trim();
    if (trimmed === '') {
      if (value !== '') onChange('');
      return true;
    }
    const iso = parseDay(trimmed, leaving);
    const why = iso === null ? t('app.date.wrong') : refusal(iso);
    if (iso === null || why !== null) {
      if (leaving) setProblem(why);
      return false;
    }
    if (iso !== value) onChange(iso);
    return true;
  };

  const close = (focusBox = true) => {
    setActive(null);
    if (focusBox) input.current?.focus();
  };
  const openMonth = () => {
    if (disabled) return;
    const start = value || today;
    setActive(min !== undefined && start < min ? min : max !== undefined && start > max ? max : start);
  };
  const pick = (iso: string) => {
    if (outside(iso)) return;
    setTyped(null);
    setProblem(null);
    if (iso !== value) onChange(iso);
    close();
  };

  // The focused day follows the keys (once the month hangs where it shows).
  useEffect(() => {
    if (active === null || host === null) return;
    popup.current?.querySelector<HTMLButtonElement>(`[data-day="${active}"]`)?.focus();
  }, [active, host]);

  // A click anywhere else closes it.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!field.current?.contains(target) && !popup.current?.contains(target)) setActive(null);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const onMonthKey = (e: KeyboardEvent) => {
    if (active === null) return;
    const move: Record<string, () => string> = {
      ArrowLeft: () => addDays(active, -1),
      ArrowRight: () => addDays(active, 1),
      ArrowUp: () => addDays(active, -7),
      ArrowDown: () => addDays(active, 7),
      PageUp: () => addMonths(active, -1),
      PageDown: () => addMonths(active, 1),
      Home: () => addDays(active, -weekday(active)),
      End: () => addDays(active, 6 - weekday(active)),
    };
    if (e.key === 'Escape') {
      // The month closes first; a dialog around it stays open.
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    const next = move[e.key];
    if (!next) return;
    e.preventDefault();
    setActive(next());
  };

  const shown = typed ?? showDay(value);
  const note = problem ?? error;

  const month =
    active === null ? null : (
      <Month
        ref={popup}
        style={place}
        active={active}
        value={value}
        today={today}
        locale={dates.locale}
        outside={outside}
        onActive={setActive}
        onPick={pick}
        onKeyDown={onMonthKey}
        onLeave={(next) => {
          if (!field.current?.contains(next) && !popup.current?.contains(next)) close(false);
        }}
      />
    );

  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <div ref={field} className="relative">
        <Input
          ref={input}
          id={boxId}
          aria-label={ariaLabel}
          className={cn(FIELD_BOX, 'pe-9 tabular-nums')}
          inputMode="numeric"
          autoComplete="off"
          placeholder={t('app.date.placeholder')}
          disabled={disabled}
          value={shown}
          aria-invalid={note ? true : undefined}
          aria-describedby={note || hint ? noteId : undefined}
          onChange={(e) => {
            setTyped(e.target.value);
            setProblem(null);
            commit(e.target.value, false);
          }}
          onBlur={() => {
            if (typed !== null) commit(typed, true);
            setTyped(null);
            onBlur?.();
          }}
          onKeyDown={(e) => {
            if (e.altKey && e.key === 'ArrowDown') {
              e.preventDefault();
              openMonth();
            } else if (
              e.key === 'Enter' &&
              typed !== null &&
              parseDay(typed.trim(), true) !== parseDay(typed.trim())
            ) {
              // A two-digit year is kept on Enter as on leaving; a whole date already is, so Enter still submits.
              e.preventDefault();
              if (commit(typed, true)) setTyped(null);
            }
          }}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={t('app.date.calendar')}
          aria-keyshortcuts="Alt+ArrowDown"
          disabled={disabled}
          className="absolute inset-y-0 end-0 flex w-9 cursor-pointer items-center justify-center rounded-e-lg text-muted-foreground hover:text-ink disabled:cursor-default"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => (open ? close() : openMonth())}
        >
          <CalendarDays aria-hidden="true" className="size-4" />
        </button>
      </div>
      <FieldNote id={noteId} hint={hint} error={note} />
      {month && host ? createPortal(month, host) : null}
    </div>
  );
}

function Month({
  ref,
  style,
  active,
  value,
  today,
  locale,
  outside,
  onActive,
  onPick,
  onKeyDown,
  onLeave,
}: {
  ref: Ref<HTMLDivElement>;
  style: CSSProperties;
  active: string;
  value: string;
  today: string;
  locale: string;
  outside: (iso: string) => boolean;
  onActive: (iso: string) => void;
  onPick: (iso: string) => void;
  onKeyDown: (e: KeyboardEvent) => void;
  onLeave: (next: Node | null) => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const first = monthOf(active);
  const days = Number(addDays(monthOf(active, 1), -1).slice(8));
  const lead = weekday(first);
  const cells: (string | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => addDays(first, i)),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
  const utc = { timeZone: 'UTC' };
  const title = new Intl.DateTimeFormat(locale, { ...utc, month: 'long', year: 'numeric' }).format(
    new Date(first),
  );
  // 1 January 2024 was a Monday.
  const heads = Array.from({ length: 7 }, (_, i) => Date.UTC(2024, 0, 1 + i));
  const short = new Intl.DateTimeFormat(locale, { ...utc, weekday: 'short' });
  const long = new Intl.DateTimeFormat(locale, { ...utc, weekday: 'long' });
  const full = new Intl.DateTimeFormat(locale, {
    ...utc,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="false"
      aria-label={t('app.date.calendar')}
      style={style}
      className="z-50 w-[17rem] rounded-xl border border-line bg-surface p-2 shadow-panel"
      onKeyDown={onKeyDown}
      onBlur={(e) => onLeave(e.relatedTarget)}
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <button
          type="button"
          tabIndex={-1}
          aria-label={t('app.date.previous')}
          className="flex size-8 cursor-pointer items-center justify-center rounded-md hover:bg-surface-2"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onActive(addMonths(active, -1))}
        >
          <ChevronLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        </button>
        <h2 id={titleId} aria-live="polite" className="m-0 text-sm font-semibold">
          {title}
        </h2>
        <button
          type="button"
          tabIndex={-1}
          aria-label={t('app.date.next')}
          className="flex size-8 cursor-pointer items-center justify-center rounded-md hover:bg-surface-2"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onActive(addMonths(active, 1))}
        >
          <ChevronRight aria-hidden="true" className="size-4 rtl:rotate-180" />
        </button>
      </div>
      <table role="grid" aria-labelledby={titleId} className="w-full border-collapse text-center text-sm">
        <thead>
          <tr>
            {heads.map((h) => (
              <th
                key={h}
                scope="col"
                abbr={long.format(h)}
                className="pb-1 text-xs font-medium text-muted-foreground"
              >
                {short.format(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, w) => (
            <tr key={w}>
              {week.map((iso, i) =>
                iso === null ? (
                  <td key={i} />
                ) : (
                  <td key={iso} className="p-0.5">
                    <button
                      type="button"
                      data-day={iso}
                      tabIndex={iso === active ? 0 : -1}
                      disabled={outside(iso)}
                      aria-label={full.format(new Date(iso))}
                      aria-pressed={iso === value}
                      aria-current={iso === today ? 'date' : undefined}
                      className={cn(
                        'flex size-8 cursor-pointer items-center justify-center rounded-md tabular-nums outline-none hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-glow disabled:cursor-default disabled:text-muted-foreground/50 disabled:hover:bg-transparent',
                        iso === today && 'font-bold text-focus',
                        iso === value && 'bg-primary text-primary-foreground hover:bg-primary/90',
                      )}
                      onClick={() => onPick(iso)}
                    >
                      {Number(iso.slice(8))}
                    </button>
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The date box with its label above, like the other fields (ui/Field.tsx). */
export function DateInput({
  label,
  wrapperClassName,
  ...props
}: DateBoxProps & { label: ReactNode; wrapperClassName?: string }) {
  const own = useId();
  const id = props.id ?? own;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', wrapperClassName)}>
      <Label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </Label>
      <DateBox {...props} id={id} />
    </div>
  );
}
