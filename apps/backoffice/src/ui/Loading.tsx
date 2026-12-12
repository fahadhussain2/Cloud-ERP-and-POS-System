import { cn, PageHeader, Panel } from '@erp/ui';
import { CloudOff, LoaderCircle, RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from './Button';
import type { LoadState } from './load';

// The loading pieces (W2-44 plan, D-153): soft grey shapes where the data will go, hidden from screen readers, which
// hear one polite "Loading…" instead; a thin bar and "Updating…" while loading again; a failed load that says so, with
// Try again. Composed here, not in packages/ui, so the POS is untouched (D-127). Styles in styles.css (`.skeleton`,
// `.busy-bar`, `[data-load='stale']`), logical properties only.

/** One grey bar (a line of text, a figure, a pill, a block: size it with classes). */
export function Skeleton({ className, soft = false }: { className?: string | undefined; soft?: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-skeleton=""
      className={cn('skeleton block h-3 rounded-md', soft && 'skeleton-soft', className)}
    />
  );
}

// Each row's bars differ a little, as text does; the pattern repeats, so the grey looks the same on every visit.
const WIDTHS = ['w-3/4', 'w-1/2', 'w-2/3', 'w-5/6', 'w-2/5', 'w-3/5'];

/**
 * A table in grey: a heading row and its rows, the last columns' bars at the end, as figures are. `bare`: inside a
 * panel that already has its border (a list under its toolbar).
 */
export function TableSkeleton({
  columns = 5,
  rows = 8,
  bare = false,
}: {
  columns?: number;
  rows?: number;
  bare?: boolean;
}) {
  const cells = Array.from({ length: columns }, (_, c) => c);
  return (
    // As the table that replaces it (W2-45, D-156): no gap inside its box, a filled heading row to the edges.
    <div
      aria-hidden="true"
      data-skeleton="table"
      className={cn(!bare && 'overflow-hidden rounded-[10px] border border-line bg-surface')}
    >
      <div
        className={cn(
          'flex gap-6 border-b border-head-line bg-head-tint px-4 py-3',
          // In a box with nothing above it, its fill rounds with the box's top corners (W2-46).
          bare && 'in-[[data-slot=table-box]:not(:has([data-slot=box-top]))]:rounded-t-[9px]',
        )}
      >
        {cells.map((c) => (
          <span key={c} className={cn('flex flex-1', c >= columns - 2 && c > 0 && 'justify-end')}>
            <Skeleton soft className="h-2.5 w-1/2" />
          </span>
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex gap-6 border-b border-line/60 px-2.5 py-3 last:border-b-0">
          {cells.map((c) => (
            <span key={c} className={cn('flex flex-1', c >= columns - 2 && c > 0 && 'justify-end')}>
              <Skeleton className={WIDTHS[(r + c * 2) % WIDTHS.length]} />
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** What a screen reader hears while the grey shows: one polite "Loading…", unseen. */
export function LoadingNote() {
  const { t } = useTranslation();
  return (
    <span role="status" className="sr-only">
      {t('app.loading')}
    </span>
  );
}

/** "Updating…" beside the filters while the list loads again. */
export function UpdatingNote({ className }: { className?: string | undefined }) {
  const { t } = useTranslation();
  return (
    <span
      role="status"
      className={cn('inline-flex items-center gap-2 text-[12.5px] text-muted-foreground', className)}
    >
      <LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />
      {t('app.updating')}
    </span>
  );
}

/** The thin orange bar along the top of what is loading again; its parent is `relative`. */
export function BusyBar() {
  return <div aria-hidden="true" data-slot="busy-bar" className="busy-bar" />;
}

/**
 * A form or a document before its answer (W2-44 part B, D-153): its labels at once, their values grey from 250 ms, and
 * grey lines under them (`lines`: a document's; a settings form has none).
 */
export function FieldsSkeleton({
  labels,
  grey,
  lines = true,
}: {
  labels: string[];
  grey: boolean;
  lines?: boolean;
}) {
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      {grey && <LoadingNote />}
      <Panel className="grid grid-cols-1 gap-x-6 gap-y-4 p-4 sm:grid-cols-2 lg:grid-cols-3">
        {labels.map((label) => (
          <div key={label} className="flex min-w-0 flex-col gap-1.5">
            <span className="text-sm font-medium text-muted-foreground">{label}</span>
            <span className="flex h-9 items-center">{grey && <Skeleton className="w-2/3" />}</span>
          </div>
        ))}
      </Panel>
      {grey && lines && <TableSkeleton rows={5} />}
    </div>
  );
}

/**
 * A load that failed, in the data's place: what could not be loaded, what to do, and Try again. `bare`: inside a panel
 * that already has its border.
 */
export function LoadError({
  what,
  onRetry,
  bare = false,
}: {
  what: string;
  onRetry: () => void;
  bare?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center gap-2.5 px-6 pt-14 pb-16 text-center',
        !bare && 'rounded-[10px] border border-line bg-surface',
      )}
    >
      <span className="grid size-12 place-items-center rounded-full bg-bad-soft text-bad">
        <CloudOff aria-hidden="true" className="size-6" />
      </span>
      <h2 className="m-0 text-[17px] font-semibold">{t('app.loadFailed', { what })}</h2>
      <p className="m-0 max-w-[460px] text-muted-foreground">{t('app.loadFailedHelp')}</p>
      <Button icon={RotateCw} onClick={onRetry} className="mt-2">
        {t('app.tryAgain')}
      </Button>
    </div>
  );
}

/**
 * A list's place on its own screen, under its toolbar (W2-44 part C, D-153): nothing for 250 ms, then grey rows until
 * the first answer; loading again, the list stays, dimmed under the bar; a failure in its place, with Try again. The
 * list itself (`children`) is drawn only once everything is in.
 */
export function ListLoad({
  state,
  what,
  columns = 5,
  rows = 8,
  bar = true,
  children,
}: {
  state: LoadState;
  /** What could not be loaded: the list's title. */
  what: string;
  columns?: number;
  rows?: number;
  /** Its own bar while loading again; false when its box draws it (`TableBox busy`, W2-47). */
  bar?: boolean;
  children: ReactNode;
}) {
  if (state.failure) return <LoadError bare what={what} onRetry={state.retry} />;
  if (state.waiting)
    return (
      <div aria-busy="true">
        {state.grey && (
          <>
            <LoadingNote />
            <TableSkeleton bare columns={columns} rows={rows} />
          </>
        )}
      </div>
    );
  return (
    <div
      className="relative"
      data-load={state.updating ? 'stale' : undefined}
      aria-busy={state.updating || undefined}
    >
      {bar && state.updating && <BusyBar />}
      {children}
    </div>
  );
}

/**
 * A page before its record (W2-44 part C, D-153): its way back at once, its title a grey bar (the title is the record's
 * own name), its labels with grey values; or, failed, `kind` as the title and the failure with Try again. A 404 is the
 * caller's: it says "No such …".
 */
export function RecordWait({
  state,
  eyebrow,
  kind,
  what,
  labels,
}: {
  state: LoadState;
  eyebrow?: ReactNode;
  /** The page's title when the record couldn't be loaded ("Customer"). */
  kind: string;
  /** What could not be loaded ("This customer"). */
  what: string;
  labels: string[];
}) {
  if (state.failure)
    return (
      <>
        <PageHeader eyebrow={eyebrow} title={kind} />
        <LoadError what={what} onRetry={state.retry} />
      </>
    );
  return (
    <>
      <PageHeader eyebrow={eyebrow} title={state.grey ? <Skeleton className="h-6 w-64 max-w-full" /> : ''} />
      <FieldsSkeleton labels={labels} grey={state.grey} />
    </>
  );
}

/**
 * A form before what it shows (W2-44 part C, D-153), under its page's header: its labels at once with grey values, or
 * the failure with Try again. Save comes with the form.
 */
export function FormWait({ state, what, labels }: { state: LoadState; what: string; labels: string[] }) {
  if (state.failure) return <LoadError what={what} onRetry={state.retry} />;
  return <FieldsSkeleton labels={labels} grey={state.grey} lines={false} />;
}
