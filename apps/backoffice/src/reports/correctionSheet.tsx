import type { CorrectionItem, SaleCorrectionView } from '@erp/contracts';
import { MAX_BILL_NOTE, money, mulQty, qty } from '@erp/domain';
import { cn, formatMoney, Label, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@erp/ui';
import type { TFunction } from 'i18next';
import { Plus, Trash2 } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { moneyValue, qtyText, qtyValue } from '../catalog/data';
import { ItemPicker } from '../purchasing/ItemPicker';
import { LineBox, useFocusNewLine, type useShownProblems } from '../purchasing/lineFields';
import {
  Button,
  FIELD_BOX,
  FIELD_LABEL,
  IconButton,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui';
import {
  blankLine,
  discountText,
  isBlank,
  lineDiscount,
  lineOf,
  newKey,
  withDiscount,
  type Draft,
  type DraftLine,
} from './correction';

// The correction sheet's parts (W2-50, W2-53), shared by a bill's page and a return's (W2-54): the Lines table with
// its items and Labour Charges, a changed or new row's dot, the section labels, the boxes that look like cells, and the
// server's refusals in the page's words. Strings are i18n keys (rule 10).

const s = (t: TFunction, key: string, o?: Record<string, unknown>) => t(`correctBill.${key}`, o ?? {});

export type Setter = (f: (d: Draft) => Draft) => void;
export interface PanelProps {
  view: SaleCorrectionView;
  draft: Draft;
  setDraft: Setter;
}

/** A line under a field: what it was, or its problem. */
export const Note = ({ children, bad }: { children: ReactNode; bad?: boolean }) => (
  <span className={cn('text-[12px]', bad ? 'font-medium text-bad' : 'text-muted-foreground')}>
    {children}
  </span>
);

/** A section's small upper-case label, with what sits at its end (the count). */
export function SectionLabel({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="m-0 text-[12.5px] font-bold tracking-[.07em] uppercase">{title}</h2>
      {children}
    </div>
  );
}

/**
 * The document's own note (W2-75, D-184), printed on it, apart from the correction's Details: its box when it has one,
 * else a button that opens the box with the cursor in it. A bill's button stands beside Add a line, a return's in the
 * box's place.
 */
export function useBillNote(value: string | null, onText: (text: string) => void) {
  const { t } = useTranslation();
  const id = useId();
  const [opened, setOpened] = useState(false);
  const button = value === null && (
    <Button
      size="sm"
      variant="outline"
      icon={Plus}
      onClick={() => {
        setOpened(true);
        onText('');
      }}
    >
      {s(t, 'addNote')}
    </Button>
  );
  const box = value !== null && (
    <div className="mt-5 flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2.5">
        <Label htmlFor={id} className={FIELD_LABEL}>
          {s(t, 'billNote')}
        </Label>
        <span id={`${id}-hint`} className="text-[13px] text-muted-foreground">
          {s(t, 'billNoteHint')}
        </span>
      </div>
      <textarea
        id={id}
        dir="auto"
        rows={2}
        autoFocus={opened}
        maxLength={MAX_BILL_NOTE}
        aria-describedby={`${id}-hint`}
        value={value}
        // One paragraph, as on the counter.
        onChange={(e) => onText(e.target.value.replace(/\s*[\r\n]+\s*/g, ' '))}
        className={cn(FIELD_BOX, 'h-auto w-full resize-none py-2 leading-5 outline-none')}
      />
    </div>
  );
  return { button, box };
}

export type Problems = ReturnType<typeof useShownProblems>;

/**
 * A changed (blue) or new (green) row's dot, beside its number (W2-52): what it was shows on hover or keyboard focus,
 * in place of the Was lines under the boxes.
 */
export function ChangeMark({ no, isNew, details }: { no: number; isNew: boolean; details: string[] }) {
  const { t } = useTranslation();
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={s(t, isNew ? 'markNew' : 'markChanged', { no })}
            className={cn(
              'size-2.5 shrink-0 cursor-help rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-glow',
              isNew ? 'bg-ok' : 'bg-chart-2',
            )}
          />
        </TooltipTrigger>
        <TooltipContent
          side="top"
          align="start"
          sideOffset={6}
          className="pointer-events-none flex max-w-80 flex-col items-start gap-0.5 text-start"
        >
          <strong className="font-semibold">{s(t, isNew ? 'new' : 'changed')}</strong>
          {details.map((d) => (
            <span key={d}>{d}</span>
          ))}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** A row's number, with its dot when it is changed or new. */
export function RowNumber({ no, mark }: { no: number; mark: { isNew: boolean; details: string[] } | null }) {
  return (
    <TableCell className="align-top leading-9 text-muted-foreground tabular-nums">
      <span className="flex items-center justify-end gap-2">
        {mark && <ChangeMark no={no} isNew={mark.isNew} details={mark.details} />}
        {no}
      </span>
    </TableCell>
  );
}

export const rowTint = (mark: { isNew: boolean } | null) =>
  mark === null ? undefined : mark.isNew ? '[&>td]:bg-ok-soft/50' : '[&>td]:bg-select/60';

/**
 * Boxes in the sheet's tables look like cells (W2-53): a faint fill and no outline, which shows on hover and focus; a
 * box with a problem keeps its red one. Written out whole, so Tailwind finds them.
 */
export const CELL_BOX = cn(
  '[&_[data-slot=input]:not([aria-invalid]):not(:focus-visible):not(:hover)]:border-transparent',
  '[&_[data-slot=input]:not(:focus-visible):not(:hover)]:bg-surface-2',
  '[&_[data-slot=select-trigger]:not([aria-invalid]):not(:focus-visible):not(:hover)]:border-transparent',
  '[&_[data-slot=select-trigger]:not(:focus-visible):not(:hover)]:bg-surface-2',
  '[&_td>div>button:not([aria-invalid]):not(:focus-visible):not(:hover)]:border-transparent',
  '[&_td>div>button:not(:focus-visible):not(:hover)]:bg-surface-2',
);

export function LinesPart({
  api,
  view,
  draft,
  setDraft,
  worked,
  problems,
  title,
  more,
}: PanelProps & {
  api: Api;
  worked: { fields: Readonly<Record<string, string>> };
  problems: Problems;
  /** The section's name: Lines on a bill, Sold in exchange on an exchange (W2-54). */
  title?: string;
  /** Another button under the lines: Add a note on a bill without one (W2-75). */
  more?: ReactNode;
}) {
  const { t } = useTranslation();
  const money = (minor: number) => formatMoney(minor, view.money);
  const name = title ?? s(t, 'lines');
  const units = view.money.minorUnits;
  const lineId = useId();
  const itemFieldId = (i: number) => `${lineId}-item-${i}`;
  const focusLater = useFocusNewLine(draft.lines.length, itemFieldId);
  const set = (key: string, change: (l: DraftLine) => DraftLine) =>
    setDraft((d) => ({ ...d, lines: d.lines.map((l) => (l.key === key ? change(l) : l)) }));
  const setLabour = (key: string, change: Partial<Draft['labour'][number]>) =>
    setDraft((d) => ({ ...d, labour: d.labour.map((l) => (l.key === key ? { ...l, ...change } : l)) }));
  const problem = (key: string) => {
    const p = worked.fields[key];
    return p && problems.shown(key) ? s(t, `blockers.${p}`) : undefined;
  };
  const fitterName = (id: string | null) => {
    const f = view.lookups.fitters.find((x) => x.id === id);
    return f ? `${f.name} (${f.code})` : (view.bill.labour.find((l) => l.fitterId === id)?.name ?? '');
  };
  const lineMark = (l: DraftLine) => {
    if (!lineChanged(l, units)) return null;
    if (l.was === null) return { isNew: true, details: [s(t, 'addedNow')] };
    const details: string[] = [];
    if (l.was.code !== l.code) details.push(s(t, 'itemWas', { code: l.was.code, name: l.was.name }));
    if (qtyChanged(l)) details.push(s(t, 'qtyWas', { value: qtyText(l.was.qty) }));
    if (priceChanged(l, units)) details.push(s(t, 'rateWas', { value: money(l.was.unitPrice) }));
    const disc = lineDiscount(l, units);
    if (l.was.disc !== null && disc !== null && disc !== l.was.disc)
      details.push(s(t, 'discWas', { value: money(l.was.disc) }));
    return { isNew: false, details };
  };
  const labourMark = (l: Draft['labour'][number]) => {
    if (l.was === null) return { isNew: true, details: [s(t, 'addedNow')] };
    const details: string[] = [];
    if (l.fitterId !== l.wasFitterId) details.push(s(t, 'fitterWas', { name: fitterName(l.wasFitterId) }));
    if (moneyValue(l.amount, units) !== l.was) details.push(s(t, 'amountWas', { value: money(l.was) }));
    return details.length === 0 ? null : { isNew: false, details };
  };
  // An empty line from Add a line isn't counted until it has an item (W2-53).
  const filled = draft.lines.filter((l) => !isBlank(l));
  const changedCount =
    filled.filter((l) => lineMark(l) !== null).length +
    draft.labour.filter((l) => labourMark(l) !== null).length;
  const dash = <span className="block text-end leading-9 text-muted-foreground">—</span>;
  const addLine = () => {
    focusLater(draft.lines.length);
    setDraft((d) => ({ ...d, lines: [...d.lines, blankLine()] }));
  };
  return (
    <section role="region" aria-label={name}>
      <SectionLabel title={name}>
        <span className="text-[13px] text-muted-foreground">
          {s(t, 'linesCount', { count: filled.length + draft.labour.length, changed: changedCount })}
        </span>
      </SectionLabel>
      <Table aria-label={name} className={cn('min-w-[630px] table-fixed', CELL_BOX)}>
        <colgroup>
          <col className="w-14" />
          <col />
          <col className="w-20" />
          <col className="w-24" />
          <col className="w-20" />
          <col className="w-28" />
          <col className="w-12" />
        </colgroup>
        <TableHeader>
          <TableRow>
            <TableHead className="text-end">#</TableHead>
            <TableHead>{s(t, 'col.item')}</TableHead>
            <TableHead className="text-end">{s(t, 'col.qty')}</TableHead>
            <TableHead className="text-end">{s(t, 'col.rate')}</TableHead>
            <TableHead className="text-end">{s(t, 'col.disc')}</TableHead>
            <TableHead className="text-end">{s(t, 'col.amount')}</TableHead>
            <TableHead>
              <span className="sr-only">{s(t, 'col.remove')}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {draft.lines.map((l, i) => {
            const amount = lineAmount(l, units);
            const mark = lineMark(l);
            return (
              <TableRow key={l.key} className={rowTint(mark)}>
                <RowNumber no={i + 1} mark={mark} />
                <TableCell className="align-top">
                  <ItemPicker<CorrectionItem>
                    api={api}
                    url="/api/sales/correction/items"
                    id={itemFieldId(i)}
                    label={s(t, 'itemOf', { no: i + 1 })}
                    placeholder={s(t, 'itemPick')}
                    picked={l.itemId === '' ? null : { code: l.code, name: l.name }}
                    error={problem(`${l.key}:item`)}
                    onLeave={problems.touch(`${l.key}:item`)}
                    onPick={(item) => {
                      const fresh = lineOf(view, draft, item);
                      set(l.key, (x) => ({
                        ...x,
                        itemId: item.id,
                        code: item.code,
                        name: item.name,
                        allowsFraction: item.allowsFraction,
                        prices: item.prices,
                        price: fresh.price,
                        list: fresh.list,
                        disc: null,
                        bargained: false,
                      }));
                    }}
                  />
                </TableCell>
                <TableCell className="align-top">
                  <LineBox
                    label={s(t, 'qtyOf', { no: i + 1 })}
                    value={l.qty}
                    error={problem(`${l.key}:qty`)}
                    onBlur={problems.touch(`${l.key}:qty`)}
                    onChange={(e) => {
                      const qty = e.target.value;
                      set(l.key, (x) => ({ ...x, qty, disc: null }));
                    }}
                  />
                </TableCell>
                <TableCell className="align-top">
                  <LineBox
                    label={s(t, 'rateOf', { no: i + 1 })}
                    value={l.price}
                    error={problem(`${l.key}:price`)}
                    onBlur={problems.touch(`${l.key}:price`)}
                    onChange={(e) => {
                      const price = e.target.value;
                      set(l.key, (x) => ({ ...x, price, disc: null, bargained: true }));
                    }}
                  />
                </TableCell>
                <TableCell className="align-top">
                  {l.list === null && l.itemId !== '' ? (
                    dash
                  ) : (
                    <LineBox
                      label={s(t, 'discOf', { no: i + 1 })}
                      value={discountText(l, units)}
                      placeholder="0"
                      error={problem(`${l.key}:disc`)}
                      onBlur={problems.touch(`${l.key}:disc`)}
                      onChange={(e) => {
                        const text = e.target.value;
                        set(l.key, (x) => ({ ...withDiscount(x, text, units), bargained: true }));
                      }}
                    />
                  )}
                </TableCell>
                <TableCell className="align-top text-end leading-9 font-semibold tabular-nums">
                  {amount === null || l.itemId === '' ? (
                    <span className="font-normal text-muted-foreground">—</span>
                  ) : (
                    money(amount)
                  )}
                </TableCell>
                <TableCell className="align-top">
                  <IconButton
                    icon={Trash2}
                    tone="bad"
                    className="mt-0.5"
                    label={s(t, 'removeLine', { no: i + 1 })}
                    onClick={() => setDraft((d) => ({ ...d, lines: d.lines.filter((x) => x.key !== l.key) }))}
                  />
                </TableCell>
              </TableRow>
            );
          })}
          {/* Labour Charges, numbered on after the items (W2-52): the fitter in the item's column, — in Quantity, Rate
              and Disc (W2-53), the amount in the Amount column. */}
          {draft.labour.map((l, i) => {
            const mark = labourMark(l);
            return (
              <TableRow key={l.key} className={rowTint(mark)}>
                <RowNumber no={draft.lines.length + i + 1} mark={mark} />
                <TableCell className="align-top">
                  <div className="flex items-start gap-2.5">
                    <span className="w-16 shrink-0 text-xs leading-9 font-semibold tracking-[.05em] text-muted-foreground uppercase">
                      {s(t, 'labourTag')}
                    </span>
                    <Select
                      aria-label={s(t, 'fitterOf', { no: i + 1 })}
                      value={l.fitterId}
                      placeholder={s(t, 'fitterPick')}
                      error={problem(`${l.key}:fitter`)}
                      onValueChange={(v) => setLabour(l.key, { fitterId: v })}
                      options={view.lookups.fitters.map((f) => ({
                        value: f.id,
                        label: `${f.name} (${f.code})`,
                      }))}
                      wrapperClassName="w-full max-w-xs"
                    />
                  </div>
                </TableCell>
                <TableCell className="align-top">{dash}</TableCell>
                <TableCell className="align-top">{dash}</TableCell>
                <TableCell className="align-top">{dash}</TableCell>
                <TableCell className="align-top">
                  <LineBox
                    label={s(t, 'labourAmountOf', { no: i + 1 })}
                    value={l.amount}
                    error={problem(`${l.key}:amount`)}
                    onBlur={problems.touch(`${l.key}:amount`)}
                    onChange={(e) => setLabour(l.key, { amount: e.target.value })}
                  />
                </TableCell>
                <TableCell className="align-top">
                  <IconButton
                    icon={Trash2}
                    tone="bad"
                    className="mt-0.5"
                    label={s(t, 'removeLabour', { no: i + 1 })}
                    onClick={() =>
                      setDraft((d) => ({ ...d, labour: d.labour.filter((x) => x.key !== l.key) }))
                    }
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <div className="flex flex-wrap items-center gap-3 pt-2.5">
        <Button size="sm" variant="outline" icon={Plus} onClick={addLine}>
          {s(t, 'addLine')}
        </Button>
        {view.lookups.fitters.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            icon={Plus}
            onClick={() =>
              setDraft((d) => ({
                ...d,
                labour: [
                  ...d.labour,
                  { key: newKey('f'), fitterId: '', amount: '', was: null, wasFitterId: null },
                ],
              }))
            }
          >
            {s(t, 'addLabour')}
          </Button>
        )}
        {more}
      </div>
    </section>
  );
}

// ---- small helpers ----

export function lineAmount(l: Draft['lines'][number], units: number): number | null {
  const q = qtyValue(l.qty);
  const p = moneyValue(l.price, units);
  return typeof q === 'number' && typeof p === 'number' ? Number(mulQty(qty(q), money(p))) : null;
}
const qtyChanged = (l: Draft['lines'][number]) => l.was !== null && qtyValue(l.qty) !== l.was.qty;
const priceChanged = (l: Draft['lines'][number], units: number) =>
  l.was !== null && moneyValue(l.price, units) !== l.was.unitPrice;
const lineChanged = (l: Draft['lines'][number], units: number) =>
  l.was === null || l.was.code !== l.code || qtyChanged(l) || priceChanged(l, units);

/**
 * The server's refusal in the page's words: a return's own (W2-54, `correctReturn.`) first on its page, else a bill's.
 */
export function refusalOf(t: TFunction, body: unknown, kind: 'bill' | 'return' = 'bill'): string {
  const b = body as { error?: string; permission?: string; problems?: string[] } | null;
  const error = b?.error ?? '';
  const own = (key: string, o: Record<string, unknown> = {}) =>
    kind === 'return'
      ? t(`correctReturn.${key}`, { ...o, defaultValue: t(`correctBill.${key}`, { ...o, defaultValue: '' }) })
      : t(`correctBill.${key}`, { ...o, defaultValue: '' });
  if (error === 'needs_permission')
    return s(t, 'refusals.needs_permission', {
      what: t(`correctBill.permissions.${b?.permission ?? ''}`, { defaultValue: b?.permission ?? '' }),
    });
  if (error === 'cannot_correct' && b?.problems?.length)
    return own(`problems.${b.problems[0]}`, { days: '', number: '' });
  const known = own(`refusals.${error}`);
  return known === '' ? t('app.error') : known;
}
