import {
  hasListPrice,
  labourOf,
  linePrice,
  negate,
  QTY_SCALE,
  type Approval,
  type BillAmounts,
  type BillLabourLine,
  type BillLine,
  type BillReturn,
  type Money,
} from '@erp/domain';
import { cn, formatMoney, type MoneyFormat } from '@erp/ui';
import { Minus, Plus, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { formatQty } from '../bill/bill-state';
import { lineTexts, type BoxField, type LineTexts } from '../bill/line-box';
import type { OpenBill } from '../bill/open-bill';
import { keepKeys } from './keep-keys';
import { NeedsApproval, Tag } from './Tag';
import { boxId, type LineBoxes } from './use-line-box';

// The lines of the bill (W2-59 part B, D-169, POS spec §10): a quantity with − and +, the price and the discount as
// boxes, the amount and a bin. Every line has the same height, whatever it says. A grid, not a list: its boxes are used
// in place, while the panel around it takes the keys of the selected line. What comes back (part E, POS spec §19) is at
// the top in orange, under a row that says where from: *Change* opens the return pop-up again, and a bin takes one row off
// (W2-66, D-174). Those rows count back from the first new one: the last of them is −1.

/** The line just added, lit for a moment. `beat` changes each time, or the browser would not start the light again. */
export interface Lit {
  id: string;
  beat: 'a' | 'b';
}

/** A heading whose first letter is its key on the lines (W2-80, D-189): underlined, where the word starts with it. */
const KeyHead = ({ text, letter }: { text: string; letter: string }) =>
  text.toUpperCase().startsWith(letter) ? (
    <>
      <u className="decoration-[1.5px] underline-offset-[3px]">{text.slice(0, 1)}</u>
      {text.slice(1)}
    </>
  ) : (
    <>{text}</>
  );
const LETTER: Readonly<Record<BoxField, string>> = { qty: 'Q', price: 'P', discount: 'D' };

const cell = 'relative h-[62px] border-b border-hair px-1.5 py-[5px] align-middle group-last:border-b-0';
/** A cell of what comes back: orange, and as light as any other row while it is selected. */
const back = 'bg-back-soft group-aria-selected:bg-transparent';
const ring = 'outline-none focus:border-field focus:shadow-ring';
/** The small figure under a box. */
const under =
  'absolute end-[15px] bottom-0.5 text-[11.5px] leading-[13px] whitespace-nowrap text-muted-foreground tabular-nums';

export function BillLines({
  openBill,
  amounts,
  reissueOf,
  needsApproval,
  pendingLabour,
  selected,
  lit,
  money,
  nameOf,
  boxes,
  onSelect,
  onBox,
  onStep,
  onDelete,
  onNeedsApproval,
  onChangeReturn,
}: {
  /** With what is being typed in a box; null until it has loaded. */
  openBill: OpenBill | null;
  amounts: BillAmounts | null;
  /** The voided bill this one reissues (POS spec §18), or null. */
  reissueOf: string | null;
  /** The lines whose price waits for an approval, by id. */
  needsApproval: ReadonlySet<string>;
  pendingLabour: readonly string[];
  /** The selected row while the lines have the keys, below 0 for one that comes back; null otherwise. */
  selected: number | null;
  lit: Lit | null;
  money: MoneyFormat;
  nameOf: (userId: string) => string;
  boxes: LineBoxes;
  /** A press on a row: it is selected and the lines take the keys. */
  onSelect: (index: number) => void;
  /** The cursor is in one of a row's boxes. */
  onBox: (index: number) => void;
  onStep: (index: number, by: 1 | -1) => void;
  onDelete: (index: number) => void;
  onNeedsApproval: (lineId: string) => void;
  /** *Change* on what comes back: the return pop-up again, as it was marked. */
  onChangeReturn: () => void;
}) {
  const { t } = useTranslation();
  const body = useRef<HTMLTableSectionElement>(null);
  const m = (minor: number) => formatMoney(minor, money);
  const lines = openBill?.bill.lines ?? [];
  const labour = openBill ? labourOf(openBill.bill) : [];
  const returns = openBill?.bill.returns ?? null;

  useEffect(() => {
    if (lit) document.getElementById(`line-${lit.id}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [lit]);
  useEffect(() => {
    if (selected !== null)
      body.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  const approvedBy = (a: Pick<Approval<unknown>, 'approvedBy'> & { reason: string }) =>
    t('bill.approved', { name: nameOf(a.approvedBy), reason: t(`override.reason.${a.reason}`) });
  /** A press on a row's own button is not a press on the row: the keys stay where they are. */
  const press = (run: () => void) => ({
    ...keepKeys,
    onClick: (e: MouseEvent) => {
      e.stopPropagation();
      run();
    },
  });
  const row = (id: string, index: number, children: ReactNode, testId?: string) => (
    <tr
      key={id}
      id={`line-${id}`}
      data-testid={testId}
      aria-selected={index === selected}
      data-lit={lit?.id === id ? lit.beat : undefined}
      onClick={() => onSelect(index)}
      className="group aria-selected:bg-select"
    >
      {children}
    </tr>
  );
  const bin = (index: number, item: string) => (
    <td className={cn(cell, 'text-end', index < 0 && back)}>
      <button
        type="button"
        aria-label={t('line.delete', { item })}
        title={t('line.deleteHelp')}
        {...press(() => onDelete(index))}
        className="inline-grid size-8 cursor-pointer place-items-center rounded-md align-middle text-muted-foreground hover:bg-bad-soft hover:text-bad"
      >
        <Trash2 className="size-[17px]" aria-hidden />
      </button>
    </td>
  );
  const number = (index: number) => (
    <td className={cn(cell, 'group-aria-selected:strip ps-3.5 text-muted-foreground tabular-nums')}>
      {index + 1}
    </td>
  );
  const amount = (value: number) => (
    <td className={cn(cell, 'text-end text-[15px] font-semibold whitespace-nowrap tabular-nums')}>
      {m(value)}
    </td>
  );
  const what = (name: string, small: ReactNode, className = cell) => (
    <td className={className}>
      <span title={name} className="line-clamp-2 leading-[17px] font-medium wrap-anywhere">
        {name}
      </span>
      <span className="flex h-[18px] items-center gap-2.5 overflow-hidden text-xs whitespace-nowrap text-muted-foreground">
        {small}
      </span>
    </td>
  );

  const box = (line: BillLine, index: number, field: BoxField, texts: LineTexts, name: string) => {
    const at = { lineId: line.id, field };
    const typing = boxes.edit?.lineId === line.id && boxes.edit.field === field;
    const shown = typing ? boxes.edit!.text : texts[field];
    const nothing = field === 'discount' && linePrice(line) <= 0;
    return (
      <input
        id={boxId(line.id, field)}
        type="text"
        inputMode={field === 'discount' ? 'text' : 'decimal'}
        autoComplete="off"
        aria-label={t(`line.${field}`, { item: name })}
        aria-keyshortcuts={LETTER[field]}
        aria-invalid={(field === 'price' && needsApproval.has(line.id)) || undefined}
        disabled={nothing}
        title={nothing ? t('bill.noPrice') : undefined}
        placeholder={field === 'discount' ? '0' : undefined}
        value={shown}
        // The first press selects the whole value, so what is typed replaces it; the browser alone would put the cursor
        // where the mouse is, and a quick entry would join the old number.
        onMouseDown={(e) => {
          if (document.activeElement === e.currentTarget) return;
          e.preventDefault();
          e.currentTarget.focus();
        }}
        onFocus={(e) => {
          e.currentTarget.select();
          onBox(index);
        }}
        onChange={(e) => boxes.onChange(at, e.target.value, shown)}
        onKeyDown={(e) => boxes.onKeyDown(at, e)}
        onBlur={boxes.onBlur}
        className={cn(
          'w-full min-w-0 tabular-nums placeholder:text-off-ink disabled:bg-soft',
          field === 'qty'
            ? 'border-x border-line text-center text-[15px] font-semibold outline-none focus:shadow-[inset_0_0_0_2px_var(--field)]'
            : cn(
                'block h-[30px] rounded-[9px] border border-box bg-surface px-2 text-end text-[14.5px] font-medium hover:border-muted-foreground aria-invalid:border-bad aria-invalid:text-bad',
                ring,
                field === 'discount' && texts.discount !== '' && 'font-semibold text-ok',
              ),
        )}
      />
    );
  };

  const item = (line: BillLine, index: number) => {
    const name = openBill!.items[line.itemId]?.name ?? line.itemId;
    const a = amounts!.lines[index]!;
    const texts = lineTexts(line, money);
    const least = line.qty <= QTY_SCALE;
    const step = 'grid cursor-pointer place-items-center bg-soft';
    return row(
      line.id,
      index,
      <>
        {number(index)}
        {what(
          name,
          <>
            <span className="flex-none font-mono">{openBill!.items[line.itemId]?.code}</span>
            {needsApproval.has(line.id) ? (
              <NeedsApproval text={t('bill.needsApproval')} onClick={() => onNeedsApproval(line.id)} />
            ) : line.approval ? (
              <Tag tone="approved">{approvedBy(line.approval)}</Tag>
            ) : hasListPrice(line.list) && line.unitPrice > line.list ? (
              <Tag tone="warn">{t('bill.aboveList')}</Tag>
            ) : null}
          </>,
        )}
        <td className={cell}>
          <div className="grid h-[34px] grid-cols-[32px_minmax(0,1fr)_32px] overflow-hidden rounded-[9px] border border-box bg-surface">
            <button
              type="button"
              tabIndex={-1}
              aria-label={t('line.less', { item: name })}
              aria-disabled={least || undefined}
              {...press(() => {
                if (!least) onStep(index, -1);
              })}
              className={cn(
                step,
                least ? 'cursor-default text-faint' : 'hover:bg-primary hover:text-primary-foreground',
              )}
            >
              <Minus className="size-4" strokeWidth={2.25} aria-hidden />
            </button>
            {box(line, index, 'qty', texts, name)}
            <button
              type="button"
              tabIndex={-1}
              aria-label={t('line.more', { item: name })}
              {...press(() => onStep(index, 1))}
              className={cn(step, 'hover:bg-primary hover:text-primary-foreground')}
            >
              <Plus className="size-4" strokeWidth={2.25} aria-hidden />
            </button>
          </div>
        </td>
        <td className={cell}>
          {box(line, index, 'price', texts, name)}
          {texts.normal !== null && (
            <span className={under}>
              <span className="sr-only">{t('line.normal')} </span>
              <s>{texts.normal}</s>
            </span>
          )}
        </td>
        <td className={cell}>
          {box(line, index, 'discount', texts, name)}
          {texts.percent !== null && <span className={under}>{texts.percent}</span>}
        </td>
        {amount(a.amount)}
        {bin(index, name)}
      </>,
    );
  };

  /** Labour Charges (W2-39): the fitter and the amount, once; they only come off. */
  const charge = (c: BillLabourLine, index: number) =>
    row(
      c.id,
      index,
      <>
        {number(index)}
        {what(
          t('labour.lineName'),
          <>
            <span className="truncate">
              {openBill!.fitters?.[c.fitterId]?.name ?? t('labour.unknownFitter')}
            </span>
            {pendingLabour.includes(c.id) ? (
              <span className="flex-none rounded-full bg-bad-soft px-2 leading-[18px] font-semibold text-bad">
                {t('bill.needsApproval')}
              </span>
            ) : (
              c.approval && <Tag tone="approved">{approvedBy(c.approval)}</Tag>
            )}
          </>,
        )}
        <td className={cell} />
        <td className={cell} />
        <td className={cell} />
        {amount(c.amount)}
        {bin(index, t('labour.lineName'))}
      </>,
      'labour-line',
    );

  const section = (key: string, text: string, back?: ReactNode) => (
    <tr key={key}>
      <td
        colSpan={7}
        className={cn('h-[34px] border-b border-hair px-3.5 py-0', back ? 'bg-back-head' : 'bg-head')}
      >
        <div className="flex items-center gap-2">
          {back && <Undo2 className="size-4 flex-none text-back" aria-hidden />}
          <strong
            title={text}
            data-testid={back ? 'return-source' : undefined}
            className={cn(
              'truncate text-[13px] font-semibold',
              back ? 'text-back-ink' : 'text-muted-foreground',
            )}
          >
            {text}
          </strong>
          {back}
        </div>
      </td>
    </tr>
  );
  /** What comes back (W1-13): where from, then each line and each charge at what was paid. */
  const returned = (r: BillReturn) => {
    const from =
      r.source.kind === 'bill'
        ? t('bill.returnedFrom', { number: r.source.number })
        : r.source.ref === null
          ? t('bill.returnedNoReceipt')
          : t('bill.returnedNoReceiptRef', { ref: r.source.ref });
    const backCell = cn(cell, back);
    const count = r.lines.length + (r.labour?.length ?? 0);
    /** `at`: its place among what comes back. */
    const line = (
      key: string,
      at: number,
      testId: string,
      name: string,
      small: ReactNode,
      value: Money,
      q?: ReactNode,
    ) =>
      row(
        key,
        at - count,
        <>
          <td className={cn(backCell, 'group-aria-selected:strip')} />
          {what(name, small, backCell)}
          {q ?? <td className={backCell} colSpan={2} />}
          <td className={backCell} />
          <td
            className={cn(
              backCell,
              'text-end text-[15px] font-semibold whitespace-nowrap text-back tabular-nums',
            )}
          >
            {m(negate(value))}
          </td>
          {bin(at - count, name)}
        </>,
        testId,
      );
    return [
      section(
        'returned',
        from,
        <button
          type="button"
          {...press(onChangeReturn)}
          className="ms-auto h-[26px] flex-none cursor-pointer rounded-lg border border-back-line bg-surface px-2.5 text-[13px] font-medium text-ink hover:border-back"
        >
          {t('return.change')}
        </button>,
      ),
      ...r.lines.map((l, i) =>
        line(
          l.id,
          i,
          'returned-line',
          openBill!.items[l.itemId]?.name ?? l.itemId,
          <>
            <span className="flex-none font-mono">{openBill!.items[l.itemId]?.code}</span>
            <span className="truncate">
              {l.note ?? t(`return.reason.${l.reason}`)} ·{' '}
              {t(l.condition === 'defective' ? 'bill.goesToDamaged' : 'bill.goesToShop')}
            </span>
          </>,
          l.refund,
          <>
            <td className={cn(backCell, 'text-center text-[15px] font-semibold tabular-nums')}>
              {formatQty(l.qty, money.locale)}
            </td>
            <td className={cn(backCell, 'pe-[15px] text-end text-[14.5px] font-medium tabular-nums')}>
              {m(l.unitPrice)}
            </td>
          </>,
        ),
      ),
      ...(r.labour ?? []).map((l, i) =>
        line(
          `labour-${l.originalLineNo}`,
          r.lines.length + i,
          'returned-labour',
          t('labour.lineName'),
          <span className="truncate">
            {openBill!.fitters?.[l.fitterId]?.name ?? t('labour.unknownFitter')}
          </span>,
          l.amount,
        ),
      ),
    ];
  };

  const head =
    'sticky top-0 z-[1] h-8 border-y border-line bg-head px-1.5 text-start text-[11.5px] font-semibold tracking-[.06em] text-head-ink uppercase';
  return (
    <table
      role="grid"
      aria-label={t('keys.lines')}
      className="w-full flex-none table-fixed border-separate border-spacing-0"
    >
      <thead>
        <tr>
          <th scope="col" className={cn(head, 'w-[34px] ps-3.5')}>
            {t('bill.head.no')}
          </th>
          <th scope="col" className={head}>
            {t('bill.head.item')}
          </th>
          <th scope="col" className={cn(head, 'w-[120px] text-center')}>
            <KeyHead text={t('bill.head.qty')} letter={LETTER.qty} />
          </th>
          <th scope="col" className={cn(head, 'w-[95px] pe-[15px] text-end')}>
            <KeyHead text={t('bill.head.price')} letter={LETTER.price} />
          </th>
          <th scope="col" className={cn(head, 'w-[95px] pe-[15px] text-end')}>
            <KeyHead text={t('bill.head.discount')} letter={LETTER.discount} />
          </th>
          <th scope="col" className={cn(head, 'w-[102px] text-end')}>
            {t('bill.head.amount')}
          </th>
          <th scope="col" className={cn(head, 'w-[38px]')}>
            <span className="sr-only">{t('bill.head.delete')}</span>
          </th>
        </tr>
      </thead>
      <tbody ref={body}>
        {reissueOf !== null && section('reissue', t('bill.reissueOf', { number: reissueOf }))}
        {returns !== null && returned(returns)}
        {returns !== null && lines.length + labour.length > 0 && section('new', t('bill.newItems'))}
        {lines.map(item)}
        {labour.map((c, i) => charge(c, lines.length + i))}
      </tbody>
    </table>
  );
}
