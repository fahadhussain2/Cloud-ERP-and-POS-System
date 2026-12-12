import { periodOf as presetDates, PERIOD_PRESETS, type PeriodPreset } from '@erp/domain';
import { Alert, AlertDescription, cn, formatMoney, PageHeader, type MoneyFormat } from '@erp/ui';
import { ArrowDown, ArrowUp, CalendarDays, ChevronsUpDown, Download, Printer, Search, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../../api';
import { addDays, useShopToday } from '../../shopDay';
import {
  BusyBar,
  Button,
  DateBox,
  DateInput,
  FIELD_BOX,
  FIELD_LABEL,
  IconButton,
  ListPicker,
  LoadError,
  LoadingNote,
  Select,
  Skeleton,
  Table,
  TableBody,
  TableBox,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeleton,
  TextBox,
  UpdatingNote,
  useDates,
  useLoad,
  useShown,
  type Load,
} from '../../ui';
import { current, only, useFilters, type Filters } from './filters';

// The report frame (W2-01 plan; D-116): every report from here on is drawn with it. One row of filters with the
// search first and date presets (W2-42, D-152), the key figures in the list's totals row, the list (sortable and searchable, or a statement with its groups and subtotals), drill-down
// to the lines and documents behind a figure, Download CSV and a print layout. Strings are i18n keys (rule 10), money in
// the shop's locale, CSS logical properties throughout.

// ---- Who prints, and for which shop ----

export interface PrintInfo {
  shopName: string;
  userName: string;
}

const PrintContext = createContext<PrintInfo>({ shopName: '', userName: '' });
export const PrintProvider = PrintContext.Provider;
/** Who prints, for a page drawn without ReportPage (a bill's details, W2-10). */
export const usePrintInfo = () => useContext(PrintContext);

// ---- Fetching ----

/**
 * Fetches a report whenever its address changes, or `version` does (after a change on the screen: a review, an
 * acknowledgement). Loading again keeps the last report, so its rows stay, dimmed (W2-44, D-153); null before the first
 * and after a failure. `load` goes to `ReportPage`, which draws the waiting, the dimming and a failure with Try again;
 * `error` is the failure in words, for a page drawn without it (the dashboard).
 */
export function useReport<T>(
  api: Api,
  url: string | null,
  version = 0,
): { report: T | null; error: string | null; load: Load<T> } {
  const { t } = useTranslation();
  const load = useLoad<T>(api, url, version);
  const f = load.failure;
  const error =
    f === null ? null : f.error === 'range_too_long' ? t('reports.frame.tooLong') : t('reports.failed');
  return { report: load.data, error, load };
}

// ---- The page ----

export interface Figure {
  key: string;
  label: string;
  value: ReactNode;
  tone?: 'good' | 'bad';
  /**
   * The column of the page's main list it sits under in the totals row (W2-42, D-152): a list's column key, or a
   * statement's column number. Without one it sits with the others in the row's first cells.
   */
  column?: string | number;
}

/**
 * The page's search (W2-42, D-152), one box first in the filter row: the server's (its words, the address's text and a
 * change, sent once typing stops), or `'rows'`, which narrows every list on the page to the rows shown that match.
 */
export type ReportSearch = 'rows' | { label: string; value: string; onChange: (v: string) => void };

// ---- What the page shares with its filters and lists (W2-42, D-152) ----

interface Frame {
  /** A filter says whether it is set, and how to clear it (null: back at its default). */
  mark: (id: string, clear: (() => void) | null) => void;
  /** The rows search's text in lower case; '' with none, or when the server searches. */
  rows: string;
  figures: Figure[];
  /** The list whose totals row carries the figures: the first one drawn. */
  carrier: string | null;
  /** A list offers to carry them; undone when it goes. */
  claim: (id: string) => () => void;
  /** The first answer is out and its grey shows (W2-44, D-153). */
  grey: boolean;
  /** The next answer is out and the old rows are dimmed. */
  updating: boolean;
  /** The report failed to load: a list still waiting for it draws nothing. */
  failed: boolean;
  /** A list waiting for its rows draws its own grey rows, so the page draws no grey table; undone when it has them. */
  wait: () => () => void;
}

const FrameContext = createContext<Frame>({
  mark: () => undefined,
  rows: '',
  figures: [],
  carrier: null,
  claim: () => () => undefined,
  grey: false,
  updating: false,
  failed: false,
  wait: () => () => undefined,
});

/** A filter's place in *Clear filters*: set, it is cleared with the others. */
function useSetFilter(set: boolean, clear: () => void) {
  const { mark } = useContext(FrameContext);
  const id = useId();
  const latest = useRef(clear);
  useEffect(() => {
    latest.current = clear;
  });
  useEffect(() => {
    mark(id, set ? () => latest.current() : null);
    return () => mark(id, null);
  }, [mark, id, set]);
}

/** The figures a list draws in its totals row: all of them for the carrying list, none for the others. */
function useCarried(totals: boolean): Figure[] | null {
  const { claim, carrier, figures } = useContext(FrameContext);
  const id = useId();
  useLayoutEffect(() => (totals ? claim(id) : undefined), [claim, id, totals]);
  return totals && carrier === id ? figures : null;
}

/**
 * A report's page: its title and help, one row of filters with the search first, and the list with its figures in its
 * totals row (W2-42, D-152). On paper (the browser's print or Save as PDF, D-116 answer 5) the menu and filters go and
 * a header names the shop, the report, its filters and who printed it when.
 */
export function ReportPage({
  title,
  help,
  eyebrow,
  filters,
  printFilters,
  figures = [],
  figuresBar = false,
  search,
  csv,
  error = null,
  loading = false,
  load,
  actions,
  children,
}: {
  title: string;
  help: string;
  eyebrow?: ReactNode;
  /** A list's own buttons at the top right, before CSV and Print (W2-21: a money page's New button). */
  actions?: ReactNode;
  filters: ReactNode;
  /** The filters in words, for the printed header. */
  printFilters: string;
  figures?: Figure[];
  /** The figures as a bar after the page, not in its first list's totals row (a page whose lists are all side ones). */
  figuresBar?: boolean;
  search?: ReportSearch | undefined;
  /** The CSV's address, once the report has loaded. */
  csv: string | null;
  /** The report's loading (`useReport`): grey while it first loads, dimmed while it loads again, a failure with Try again (W2-44, D-153). */
  load?: Load<unknown>;
  /** Words for a problem besides the report's own loading (an acknowledgement not saved). */
  error?: string | null;
  /** Something besides the report still loading (the shop's money format): grey too. */
  loading?: boolean;
  children: ReactNode;
}) {
  const dates = useDates();
  const { t } = useTranslation();
  const who = useContext(PrintContext);
  // The time on paper is when it was printed, not when the screen opened.
  const [printedAt, setPrintedAt] = useState(() => new Date());
  useEffect(() => {
    const stamp = () => setPrintedAt(new Date());
    window.addEventListener('beforeprint', stamp);
    return () => window.removeEventListener('beforeprint', stamp);
  }, []);

  // The filters that are set, for Clear filters.
  const clears = useRef(new Map<string, () => void>());
  const [setCount, setSetCount] = useState(0);
  const mark = useCallback((id: string, clear: (() => void) | null) => {
    if (clear) clears.current.set(id, clear);
    else clears.current.delete(id);
    setSetCount(clears.current.size);
  }, []);
  const [carriers, setCarriers] = useState<string[]>([]);
  const claim = useCallback((id: string) => {
    setCarriers((c) => [...c, id]);
    return () => setCarriers((c) => c.filter((x) => x !== id));
  }, []);
  const [rowsText, setRowsText] = useState('');
  const rows = search === 'rows' ? rowsText.trim().toLocaleLowerCase() : '';
  const carrier = figuresBar ? null : (carriers[0] ?? null);

  // Loading (W2-44, D-153): grey in the data's place while the first answer is out (from 250 ms), the old rows dimmed
  // while the next one is, and a failure in their place. Paper and CSV only once the rows match the filters.
  const waiting = useShown(loading);
  const failure = load?.failure ?? null;
  const tooLong = failure?.error === 'range_too_long';
  const updating = load !== undefined && load.shown && load.data !== null;
  const grey = waiting || (load !== undefined && load.shown && load.data === null);
  const ready = load
    ? !load.loading && failure === null && load.data !== null && !loading
    : !loading && error === null;
  // Lists drawing their own grey rows under their headings (part B): the page's plain grey table is for the others.
  const [waiters, setWaiters] = useState(0);
  const wait = useCallback(() => {
    setWaiters((n) => n + 1);
    return () => setWaiters((n) => n - 1);
  }, []);
  const failed = failure !== null;
  const frame = useMemo(
    () => ({ mark, rows, figures, carrier, claim, grey, updating, failed, wait }),
    [mark, rows, figures, carrier, claim, grey, updating, failed, wait],
  );

  // "/" jumps to the search, unless typing in a box.
  const row = useRef<HTMLDivElement>(null);
  const searched = search !== undefined;
  useEffect(() => {
    if (!searched) return;
    const jump = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const at = e.target as HTMLElement | null;
      if (at && (at.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(at.tagName))) return;
      const box = row.current?.querySelector<HTMLInputElement>('input[type="search"]');
      if (!box) return;
      e.preventDefault();
      box.focus();
    };
    document.addEventListener('keydown', jump);
    return () => document.removeEventListener('keydown', jump);
  }, [searched]);

  const bar = figures.length > 0 && carrier === null;
  // Download CSV and Print as icons (W2-45, D-156), named by their words and showing them on hover: at the end of the
  // search and filters row, which stays as it was, or at the top right of a page with no such row (owner answer E).
  const filterRow = searched || Boolean(filters);
  const own = (
    <>
      {csv && ready ? (
        <IconButton variant="outline" icon={Download} label={t('reports.csv')} href={csv} />
      ) : (
        load && <IconButton variant="outline" icon={Download} label={t('reports.csv')} disabled />
      )}
      <IconButton
        variant="outline"
        icon={Printer}
        label={t('reports.frame.print')}
        disabled={!ready}
        onClick={() => window.print()}
      />
    </>
  );

  return (
    <FrameContext.Provider value={frame}>
      <div data-slot="print-header" className="hidden print:block">
        <p className="m-0 text-lg font-bold">{who.shopName}</p>
        <p className="m-0 text-base font-semibold">{title}</p>
        <p className="m-0 text-sm">{printFilters}</p>
        <p className="m-0 text-xs">
          {t('reports.frame.printedBy', {
            name: who.userName,
            at: dates.dateTime(printedAt),
          })}
        </p>
      </div>
      <div className="print:hidden">
        <PageHeader
          eyebrow={eyebrow}
          title={title}
          help={help}
          actions={
            filterRow ? (
              actions
            ) : (
              <>
                {actions}
                {own}
              </>
            )
          }
        />
      </div>
      {filterRow && (
        <div
          ref={row}
          role="search"
          aria-label={t('reports.frame.filters')}
          // Lined up at the bottom (W2-47): a picker with its name above it is taller, and its box stays in line.
          className="flex flex-wrap items-end gap-2 print:hidden"
        >
          {search !== undefined && (
            <div className="me-2 max-w-full">
              {search === 'rows' ? (
                <SearchText label={t('reports.frame.search')} value={rowsText} onChange={setRowsText} />
              ) : (
                <ServerSearch {...search} />
              )}
            </div>
          )}
          {filters}
          {setCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                for (const clear of [...clears.current.values()]) clear();
              }}
            >
              {t('reports.frame.clear')}
            </Button>
          )}
          <div className="ms-auto flex items-center gap-2">
            {updating && <UpdatingNote />}
            {own}
          </div>
        </div>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {failure &&
        (tooLong ? (
          <Alert variant="destructive">
            <AlertDescription>{t('reports.frame.tooLong')}</AlertDescription>
          </Alert>
        ) : (
          <LoadError what={title} onRetry={load!.retry} />
        ))}
      <div
        data-slot="report-body"
        // Busy from the first moment a request is out, for screen readers and the e2e flows; the grey waits 250 ms.
        aria-busy={load?.loading || loading || undefined}
        data-load={updating ? 'stale' : undefined}
        className="relative flex min-w-0 flex-col gap-2.5"
      >
        {updating && <BusyBar />}
        {grey && (
          <>
            <LoadingNote />
            {waiters === 0 && <TableSkeleton />}
          </>
        )}
        {children}
        {bar && (
          <section
            aria-label={t('reports.frame.figures')}
            className="flex flex-wrap gap-x-8 gap-y-2 rounded-xl border border-line bg-surface px-4 py-3 text-sm font-semibold"
          >
            {figures.map((f) => (
              <FigureView key={f.key} figure={f} />
            ))}
          </section>
        )}
      </div>
    </FrameContext.Provider>
  );
}

/** A figure in the totals row or the bar: its label, then its value. */
function FigureView({ figure: f }: { figure: Figure }) {
  return (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
      <span className="text-xs font-normal text-muted-foreground">{f.label}</span>
      <span className={cn('tabular-nums', f.tone === 'bad' && 'text-bad', f.tone === 'good' && 'text-ok')}>
        {f.value}
      </span>
    </span>
  );
}

/** The search box: a magnifier, then the text. */
function SearchText({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="relative">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <TextBox
        type="search"
        aria-label={label}
        placeholder={label}
        className="w-72 max-w-full ps-8"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** The server's search: typed here, sent once typing stops, and back to the address's text on Back. */
function ServerSearch({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setText(value);
  }
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(() => {
    if (text.trim() === value) return;
    const id = setTimeout(() => latest.current(text.trim()), 300);
    return () => clearTimeout(id);
  }, [text, value]);
  return <SearchText label={label} value={text} onChange={setText} />;
}

/** A list's or a statement's totals row: its own cells, and the page's figures when it carries them. */
function Foot({
  own,
  columns,
  figures,
}: {
  own: ReactNode[] | undefined;
  columns: { key: string | number; end?: boolean | undefined }[];
  figures: Figure[] | null;
}) {
  const { t } = useTranslation();
  if (!own && !figures?.length) return null;
  const n = columns.length;
  const filled = (v: ReactNode) => v !== undefined && v !== null && v !== '' && v !== false;
  const cells: ReactNode[] = columns.map((_, i) => (own && filled(own[i]) ? own[i] : null));
  const mine = cells.map((c) => c !== null);
  const loose: Figure[] = [];
  for (const f of figures ?? []) {
    const i = f.column === undefined ? -1 : columns.findIndex((c) => c.key === f.column);
    // The list's own cell under that column already says it (a ledger's closing balance).
    if (i >= 0 && mine[i]) continue;
    if (i >= 0 && cells[i] === null) cells[i] = <FigureView figure={f} />;
    else loose.push(f);
  }
  // The figures without a column of their own fill the first empty cells, as one.
  const start = loose.length > 0 ? cells.findIndex((c) => c === null) : -1;
  let span = 0;
  while (start >= 0 && start + span < n && cells[start + span] === null) span += 1;
  const together = (
    <span className="flex flex-wrap gap-x-6 gap-y-1">
      {loose.map((f) => (
        <FigureView key={f.key} figure={f} />
      ))}
    </span>
  );
  const drawn: ReactNode[] = [];
  let i = 0;
  while (i < n) {
    if (i === start) {
      drawn.push(
        <TableCell key={i} colSpan={span}>
          {together}
        </TableCell>,
      );
      i += span;
      continue;
    }
    drawn.push(
      <TableCell key={i} className={cn(columns[i]?.end && 'text-end tabular-nums')}>
        {cells[i]}
      </TableCell>,
    );
    i += 1;
  }
  return (
    // In view while the list scrolls under it, like the heading row; on paper an ordinary last row, printed once. Its
    // white is on its cells, so it doesn't paint over the box's rounded corners (W2-46).
    <TableFooter
      aria-label={figures?.length ? t('reports.frame.figures') : undefined}
      className="sticky bottom-0 z-[1] shadow-[0_-1px_0_var(--line)] print:static print:[display:table-row-group] print:shadow-none [&>tr>td]:bg-surface"
    >
      <TableRow className="font-semibold">{drawn}</TableRow>
      {loose.length > 0 && start < 0 && (
        <TableRow className="font-semibold">
          <TableCell colSpan={n}>{together}</TableCell>
        </TableRow>
      )}
    </TableFooter>
  );
}

// ---- Filters: one slim row of buttons that say their values (W2-42, D-152) ----

/** A filter that is set: the accent's border and glow. */
const SET = 'border-focus bg-glow dark:bg-glow';

/** A set filter's ×, beside it. */
/** A set filter's ×, inside its pill at the end, where the ↕ was (W2-43, owner: one × per filter, as the mockup). */
function ClearOne({ name, onClear }: { name: string; onClear: () => void }) {
  const { t } = useTranslation();
  return (
    <IconButton
      icon={X}
      label={t('reports.frame.clearOne', { name })}
      className="absolute end-1 top-1/2 size-7 -translate-y-1/2"
      onClick={onClear}
    />
  );
}

/** Past this many options a choice is searched, not dropped down (owner answer 3). */
const SEARCHED_PAST = 15;
/** "" as an option's value (a dropdown's option can't be empty): the "all" of a filter. */
const EMPTY = '__all';

/**
 * A choice: a button showing its label and value (*Paid by: Any*) that drops down the back office's list, or a search
 * for a long one (an account, owner answer 3; W2-15). Its "all" option (value "") is its default: chosen anything
 * else, it is set, marked, and cleared by its × or Clear filters. A choice without an "all" is never set.
 */
export function ChoiceFilter({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  const { t } = useTranslation();
  const all = options.find((o) => o.value === '');
  const set = all !== undefined && value !== '';
  useSetFilter(set, () => onChange(''));
  return (
    <span data-set={set ? '' : undefined} className="relative inline-flex max-w-full items-center">
      {options.length > SEARCHED_PAST ? (
        <ListPicker
          className={cn('w-64 max-w-full', set && '[&_input]:border-focus [&_input]:bg-glow [&_input]:pe-9')}
          label={label}
          hideLabel
          placeholder={t('reports.frame.showing', {
            label,
            value: all?.label ?? '',
          })}
          options={options.filter((o) => o.value !== '').map((o) => ({ id: o.value, name: o.label }))}
          value={value}
          onChange={onChange}
        />
      ) : (
        <Select
          aria-label={label}
          prefix={t('reports.frame.prefix', { label })}
          wrapperClassName="w-auto max-w-full"
          className={cn('w-auto', set && SET, set && 'pe-9')}
          arrows={!set}
          value={value === '' ? EMPTY : value}
          onValueChange={(v) => onChange(v === EMPTY ? '' : v)}
          options={options.map((o) => ({
            value: o.value === '' ? EMPTY : o.value,
            label: o.label,
          }))}
        />
      )}
      {set && <ClearOne name={label} onClear={() => onChange('')} />}
    </span>
  );
}

/** A tick box among the filters (*Below reorder level*): a toggle, set while on unless it only changes the view. */
export function ToggleFilter({
  label,
  checked,
  onChange,
  clears = true,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  /** Cleared by Clear filters; false for one that shows the same rows another way (a ledger as a statement). */
  clears?: boolean;
}) {
  useSetFilter(clears && checked, () => onChange(false));
  return (
    <label
      data-set={checked ? '' : undefined}
      className={cn(
        'inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-field-line bg-surface px-3 text-sm font-medium text-ink has-[:focus-visible]:border-focus has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-glow dark:bg-input/30',
        checked && SET,
      )}
    >
      <input
        type="checkbox"
        className="size-4 accent-[var(--accent)] outline-none"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}

/** A single date (*As of*, *On*): its label, then the date's box. */
export function DateFilter({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const id = useId();
  return (
    <span className="inline-flex max-w-full items-center gap-2">
      <label htmlFor={id} className="text-sm text-muted-foreground">
        {label}
      </label>
      <DateBox id={id} className="w-40" value={value} onChange={(v) => onChange(v)} />
    </span>
  );
}

export type PeriodValue = { preset: string } | { from: string; to: string };

/** The period's filters in the address: a preset (relative, "this month"), or two dates. */
export function periodOf(f: Record<string, string>, fallback: string): PeriodValue {
  return f['from'] && f['to'] ? { from: f['from'], to: f['to'] } : { preset: f['preset'] || fallback };
}
export const periodQuery = (p: PeriodValue): Record<string, string> =>
  'preset' in p ? { preset: p.preset } : { from: p.from, to: p.to };

/**
 * A document list's filters and their address (W2-11; the purchasing lists too, W2-44 part D): the period from
 * `fallback` (a preset), and only `keys` sent or remembered. A new period keeps the other filters.
 */
export function useListFilters(name: string, keys: readonly string[], fallback: string) {
  const [filters, setFilters] = useFilters(name);
  const period = periodOf(filters, fallback);
  const query = only({ ...filters, ...periodQuery(period) }, keys);
  const set = (next: Filters) =>
    setFilters(only({ ...periodQuery(period), ...current(filters), ...next }, keys));
  const setPeriod = (p: PeriodValue) =>
    setFilters(only({ ...current(filters), from: '', to: '', preset: '', ...periodQuery(p) }, keys));
  return { filters, period, query, set, setPeriod };
}

/**
 * The period, as one *Dates* button (W2-42, D-152): its preset and its dates (*This month · 01-Dec-2026 – 11-Dec-2026*).
 * It opens the quick choices (today, this month, last quarter…, on the shop's fiscal year, worked out by the API) on
 * one side and your own From and To on the other, shown with *Show these dates*. `shown` is the period the report
 * answered for, so a preset's dates are always in view. Its name stays *Period*; the dates are never "set".
 */
export function PeriodFilter({
  value,
  shown,
  onChange,
  presets = PERIOD_PRESETS,
}: {
  value: PeriodValue;
  shown: { from: string; to: string } | null;
  onChange: (v: PeriodValue) => void;
  /** The presets offered: all the API's, unless the screen works them out itself (`DAY_PRESETS`). */
  presets?: readonly string[];
}) {
  const { t } = useTranslation();
  const dates = useDates();
  const name = t('reports.frame.period');
  const from = 'from' in value ? value.from : (shown?.from ?? '');
  const to = 'to' in value ? value.to : (shown?.to ?? '');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ from, to });
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const show = () => {
    setDraft({ from, to });
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  // A click anywhere else closes it (the month of a date box hangs inside it).
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  // Opened, the chosen quick choice (or the first) has the focus.
  useEffect(() => {
    if (!open) return;
    const options = list.current?.querySelectorAll<HTMLElement>('[role="option"]');
    (list.current?.querySelector<HTMLElement>('[aria-selected="true"]') ?? options?.[0])?.focus();
  }, [open]);

  const pick = (preset: string) => {
    onChange({ preset });
    close();
  };
  const onListKey = (e: ReactKeyboardEvent<HTMLUListElement>) => {
    const options = [...(list.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    const at = options.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === 'ArrowDown'
        ? Math.min(at + 1, options.length - 1)
        : e.key === 'ArrowUp'
          ? Math.max(at - 1, 0)
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? options.length - 1
              : null;
    if (next === null) return;
    e.preventDefault();
    options[next]?.focus();
  };

  const preset = 'preset' in value ? t(`reports.frame.presets.${value.preset}`) : null;
  const range = from && to ? t('reports.frame.range', { from: dates.date(from), to: dates.date(to) }) : '';
  return (
    <div ref={wrap} className="relative max-w-full">
      <button
        ref={button}
        type="button"
        role="combobox"
        aria-label={name}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(FIELD_BOX, 'inline-flex max-w-full items-center gap-2 font-medium')}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
            e.preventDefault();
            show();
          }
        }}
      >
        <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">
          {preset}
          {preset && range && <span className="text-muted-foreground"> · </span>}
          {range && <span className={cn(preset && 'font-normal text-muted-foreground')}>{range}</span>}
        </span>
        <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={name}
          className="absolute start-0 top-full z-30 mt-1 flex w-max max-w-[calc(100vw-2rem)] flex-wrap gap-4 rounded-xl border border-line bg-surface p-3 shadow-panel"
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            close();
          }}
        >
          <div className="flex min-w-40 flex-col gap-1">
            <p className={cn(FIELD_LABEL, 'm-0 px-2')}>{t('reports.frame.quick')}</p>
            <ul
              ref={list}
              role="listbox"
              aria-label={name}
              className="m-0 list-none p-0"
              onKeyDown={onListKey}
            >
              {presets.map((p) => {
                const chosen = 'preset' in value && value.preset === p;
                return (
                  <li
                    key={p}
                    role="option"
                    data-value={p}
                    aria-selected={chosen}
                    tabIndex={-1}
                    className={cn(
                      'rounded-md px-2.5 py-1.5 text-sm outline-none hover:bg-surface-2 focus:bg-surface-2',
                      chosen && 'font-semibold text-ink',
                    )}
                    onClick={() => pick(p)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return;
                      e.preventDefault();
                      pick(p);
                    }}
                  >
                    {t(`reports.frame.presets.${p}`)}
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="flex flex-col gap-3 border-line ps-4 sm:border-s">
            <p className={cn(FIELD_LABEL, 'm-0')}>{t('reports.frame.ownDates')}</p>
            <DateInput
              label={t('reports.frame.from')}
              className="w-44"
              value={draft.from}
              onChange={(v) => setDraft((d) => ({ ...d, from: v }))}
            />
            <DateInput
              label={t('reports.frame.to')}
              className="w-44"
              value={draft.to}
              onChange={(v) => setDraft((d) => ({ ...d, to: v }))}
            />
            <Button
              disabled={!draft.from || !draft.to}
              onClick={() => {
                onChange({ from: draft.from, to: draft.to });
                close();
              }}
            >
              {t('reports.frame.showDates')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The presets a screen works out itself from the shop's business date, for the W1 reports whose APIs take two dates
 * (W2-04 answer 8): those that need no fiscal year, and the week up to today (the cash variance's default, D-117).
 */
export const DAY_PRESETS = [
  'today',
  'yesterday',
  'weekToToday',
  'thisWeek',
  'thisMonth',
  'lastMonth',
] as const;

/** A period's two dates on the shop's business date `today`; an unknown preset is today. */
export function datesOn(p: PeriodValue, today: string): { from: string; to: string } {
  if ('from' in p) return { from: p.from, to: p.to };
  if (p.preset === 'weekToToday') return { from: addDays(today, -7), to: today };
  // None of these needs the fiscal year's first month.
  const preset = (DAY_PRESETS as readonly string[]).includes(p.preset) ? (p.preset as PeriodPreset) : 'today';
  return presetDates(preset, today, 1);
}

/**
 * A W1 report's period (W2-04 answer 8), in its address: a preset worked out on the shop's business date (`fallback`
 * until one is picked: today, D-117), or two dates, which are never remembered, so the report opens on the business
 * date again next time. `keys` are the screen's other filters; `dates` is null until the business date is known.
 */
export function useDays(api: Api, report: string, keys: readonly string[], fallback = 'today') {
  const [filters, setFilters] = useFilters(report, { forget: ['from', 'to'] });
  const today = useShopToday(api);
  const period = periodOf(filters, fallback);
  const dates = 'from' in period ? period : today === null ? null : datesOn(period, today);
  const all = ['preset', 'from', 'to', ...keys];
  return {
    filters,
    period,
    dates,
    set: (next: Filters) => setFilters(only({ ...periodQuery(period), ...current(filters), ...next }, all)),
    setPeriod: (p: PeriodValue) =>
      setFilters(only({ ...current(filters), from: '', to: '', preset: '', ...periodQuery(p) }, all)),
  };
}

/** A W1 report's period filter: the presets it works out itself, then two dates. */
export function DaysFilter({ days }: { days: ReturnType<typeof useDays> }) {
  return (
    <PeriodFilter value={days.period} shown={days.dates} onChange={days.setPeriod} presets={DAY_PRESETS} />
  );
}

/** The period in words, for the printed header. */
export const periodWords = (p: { from: string; to: string } | null) => (p ? `${p.from} – ${p.to}` : '');

// ---- Money ----

/** Money in the shop's locale; blank for a zero where a column has many (a debit or credit side). */
export const moneyText = (v: number | null, m: MoneyFormat, blankZero = false) =>
  v === null ? '—' : blankZero && v === 0 ? '' : formatMoney(v, m);

/** Basis points as a percentage in the shop's locale, one decimal. */
export const percentText = (bp: number | null, locale: string) =>
  bp === null
    ? '—'
    : new Intl.NumberFormat(locale, {
        style: 'percent',
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }).format(bp / 10000);

// ---- A statement: rows down a chart's tree, with headings and totals ----

export interface StatementLine {
  key: string;
  kind: 'heading' | 'group' | 'account' | 'total';
  depth: number;
  code?: string;
  name: string;
  /** One cell per column: money, or text (a margin). */
  cells: (number | string | null)[];
  /** The ledger or list behind the row. */
  href?: string | null;
}

/**
 * A statement's table (the trial balance, the profit and loss, the balance sheet, the expenses): the rows keep the
 * chart's order with their groups and subtotals, so they aren't sorted; the search narrows them to matching accounts.
 * On paper, a group's rows stay together.
 */
export function StatementTable({
  label,
  first,
  columns,
  lines,
  money,
  blankZero = false,
  totals = true,
}: {
  label: string;
  /** The first column's heading: Account unless said (Item for the stock lists, W2-02). */
  first?: string;
  columns: string[];
  lines: StatementLine[];
  money: MoneyFormat;
  /** Leave zeros blank (the debit and credit sides of a trial balance). */
  blankZero?: boolean;
  /** Carries the page's figures in its totals row when it is the page's first list (W2-42); false: never. */
  totals?: boolean;
}) {
  const { t } = useTranslation();
  const q = useContext(FrameContext).rows;
  const carried = useCarried(totals);
  const shown =
    q === ''
      ? lines
      : lines.filter(
          (l) =>
            (l.kind === 'account' || l.kind === 'group') &&
            `${l.code ?? ''} ${l.name}`.toLocaleLowerCase().includes(q),
        );
  return (
    <TableBox className="lg:[&_[data-slot=table-container]]:overflow-visible">
      <Table aria-label={label}>
        <TableHeader className="sticky top-0 print:static">
          <TableRow>
            <TableHead>{first ?? t('reports.frame.account')}</TableHead>
            {columns.map((c, i) => (
              <TableHead key={i} className="text-end">
                {c}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((l) => (
            <TableRow
              key={l.key}
              data-kind={l.kind}
              className={cn(
                'break-inside-avoid',
                l.kind === 'heading' && 'bg-surface-2',
                (l.kind === 'group' || l.kind === 'total' || l.kind === 'heading') && 'font-semibold',
                l.kind === 'total' && 'border-t-2 border-line',
              )}
            >
              {/* Its text where it was (W2-45): the box's old 6 px gap is now inside the cell. */}
              <TableCell style={{ paddingInlineStart: `calc(${0.75 + l.depth * 1.25}rem + 6px)` }}>
                {l.code && <span className="me-2 font-mono text-muted-foreground">{l.code}</span>}
                {l.href ? (
                  <a href={l.href} className="underline-offset-4 hover:underline">
                    {l.name}
                  </a>
                ) : (
                  l.name
                )}
              </TableCell>
              {columns.map((c, i) => {
                const v = l.cells[i] ?? null;
                return (
                  <TableCell key={i} className="text-end tabular-nums">
                    {l.kind === 'heading' ? '' : typeof v === 'string' ? v : moneyText(v, money, blankZero)}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
          {shown.length === 0 && (
            <TableRow>
              <TableCell colSpan={columns.length + 1} className="text-muted-foreground">
                {t('reports.none')}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
        <Foot
          own={undefined}
          columns={[{ key: '' }, ...columns.map((_, i) => ({ key: i, end: true }))]}
          figures={carried}
        />
      </Table>
    </TableBox>
  );
}

// ---- A list: documents or lines, sortable and searchable ----

export interface ListColumn<R> {
  key: string;
  label: string;
  /** Money columns line up on the end side. */
  end?: boolean;
  /** The value to sort by; a column without one doesn't sort. */
  sort?: (r: R) => string | number;
  cell: (r: R) => ReactNode;
}

/**
 * A list's columns, built before its report is in so the headings show while it loads (W2-44 part B, D-153). A cell
 * runs only for a row, and rows come with the report's money format, so the stand-in below never reaches the screen.
 */
export function columnsOf<R>(
  m: MoneyFormat | null | undefined,
  build: (m: MoneyFormat) => ListColumn<R>[],
): ListColumn<R>[] {
  return build(m ?? HEADINGS_ONLY);
}
const HEADINGS_ONLY: MoneyFormat = { locale: 'en', currency: 'XXX', minorUnits: 0 };

/** A grey row's bars differ a little, as text does (W2-44). */
const GREY_WIDTHS = ['w-3/4', 'w-1/2', 'w-2/3', 'w-5/6', 'w-2/5', 'w-3/5'];

/** A list of documents or lines (the day book, a ledger, the cash book): sort by a column, search by text. */
export function ListTable<R>({
  label,
  columns,
  rows,
  rowKey,
  text,
  footer,
  details,
  empty,
  totals = true,
}: {
  label: string;
  columns: ListColumn<R>[];
  /** Null while the report first loads: the headings at once, grey rows under them from 250 ms (W2-44, D-153). */
  rows: R[] | null;
  rowKey: (r: R) => string;
  /** What the search looks in. */
  text: (r: R) => string;
  /** Cells under the list (a closing balance, totals), one per column. */
  footer?: ReactNode[] | undefined;
  /** Rows shown under a row (a journal entry's lines). */
  details?: (r: R) => ReactNode;
  /** What an empty list says, unless "Nothing in these dates". */
  empty?: string;
  /** Carries the page's figures in its totals row when it is the page's first list (W2-42); false: never. */
  totals?: boolean;
}) {
  const { t } = useTranslation();
  const [sort, setSort] = useState<{ key: string; up: boolean } | null>(null);
  const { rows: q, grey, updating, failed, wait } = useContext(FrameContext);
  const carried = useCarried(totals);
  const waiting = rows === null;
  useLayoutEffect(() => (waiting ? wait() : undefined), [wait, waiting]);
  const all = rows ?? [];
  const found = q === '' ? all : all.filter((r) => text(r).toLocaleLowerCase().includes(q));
  const by = columns.find((c) => c.key === sort?.key)?.sort;
  const shown =
    by && sort
      ? [...found].sort((a, b) => {
          const x = by(a);
          const y = by(b);
          return (x < y ? -1 : x > y ? 1 : 0) * (sort.up ? 1 : -1);
        })
      : found;
  // A report that failed to load: its message stands in the list's place.
  if (waiting && failed) return null;
  return (
    <TableBox className="lg:[&_[data-slot=table-container]]:overflow-visible">
      <Table aria-label={label} aria-busy={waiting || undefined}>
        <TableHeader className="sticky top-0 print:static">
          <TableRow>
            {columns.map((c) => (
              <TableHead
                key={c.key}
                className={cn(c.end && 'text-end')}
                aria-sort={sort?.key === c.key ? (sort.up ? 'ascending' : 'descending') : undefined}
              >
                {c.sort ? (
                  <button
                    type="button"
                    className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-[inherit]"
                    onClick={() => setSort((s) => ({ key: c.key, up: s?.key === c.key ? !s.up : true }))}
                  >
                    {c.label}
                    {sort?.key === c.key &&
                      (sort.up ? (
                        <ArrowUp aria-hidden="true" className="size-3.5" />
                      ) : (
                        <ArrowDown aria-hidden="true" className="size-3.5" />
                      ))}
                  </button>
                ) : (
                  c.label
                )}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        {waiting ? (
          <TableBody aria-hidden="true">
            {(grey || updating) &&
              Array.from({ length: 8 }, (_, i) => (
                <TableRow key={i}>
                  {columns.map((c, j) => (
                    <TableCell key={c.key} className={cn(c.end && 'text-end')}>
                      <Skeleton
                        className={cn(GREY_WIDTHS[(i + j * 2) % GREY_WIDTHS.length], c.end && 'ms-auto')}
                      />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
          </TableBody>
        ) : (
          <TableBody>
            {shown.map((r) => (
              <ListRow key={rowKey(r)} columns={columns} row={r} details={details} />
            ))}
            {shown.length === 0 && (
              <TableRow>
                <TableCell colSpan={columns.length} className="text-muted-foreground">
                  {empty ?? t('reports.none')}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        )}
        {!waiting && (
          <Foot own={footer} columns={columns.map((c) => ({ key: c.key, end: c.end }))} figures={carried} />
        )}
      </Table>
    </TableBox>
  );
}

function ListRow<R>({
  columns,
  row,
  details,
}: {
  columns: ListColumn<R>[];
  row: R;
  details?: ((r: R) => ReactNode) | undefined;
}) {
  return (
    <>
      <TableRow className="break-inside-avoid">
        {columns.map((c) => (
          <TableCell key={c.key} className={cn(c.end && 'text-end tabular-nums')}>
            {c.cell(row)}
          </TableCell>
        ))}
      </TableRow>
      {details?.(row)}
    </>
  );
}
