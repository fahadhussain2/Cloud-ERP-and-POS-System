import type { ReturnCorrectionView, SaleCorrectionResult, SaleCorrectionView } from '@erp/contracts';
import {
  RETURN_CONDITIONS,
  RETURN_CORRECTION_REASONS,
  RETURN_REASONS,
  type CorrectionReason,
  type PaymentMethodCode,
  type ReturnCondition,
  type ReturnReason,
} from '@erp/domain';
import { Alert, AlertDescription, cn, formatMoney, PageHeader, StatusChip } from '@erp/ui';
import type { TFunction } from 'i18next';
import { CalendarClock, Check, FileText, Monitor, Plus, RotateCcw, Trash2, Undo2, User } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { moneyValue, qtyText } from '../catalog/data';
import { LineBox, useShownProblems } from '../purchasing/lineFields';
import { href } from '../router';
import {
  ActionBar,
  Button,
  Checkbox,
  IconButton,
  notify,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TextBox,
  TextInput,
  useDates,
} from '../ui';
import { newKey, payKey, type Draft } from './correction';
import {
  CELL_BOX,
  LinesPart,
  Note,
  refusalOf,
  RowNumber,
  rowTint,
  SectionLabel,
  useBillNote,
  type Problems,
} from './correctionSheet';
import {
  cancelled,
  returnDraftOf,
  workReturn,
  type ReturnAnswer,
  type ReturnDraft,
  type ReturnPayment,
  type ReturnWorked,
} from './returnCorrection';

// Correct a return or exchange (W2-54 part B, D-164): the owner or a manager makes a new version of a return whose
// refund the desk has paid out, on the same address and sheet as a bill's (W2-53). It opens as the return is: a row
// for each line of the bill, with what was sold and returned before, the pieces back, their condition and why; the
// refund is worked out from the bill's line, never typed (without a receipt, from the refund per piece). The Labour
// Charges refunded are ticks; an exchange's sold lines are corrected as a bill's. A refund by a bank lowered asks
// whether the bank sent it; Cancel this return takes everything back. The bar shows the old and new refund and what
// the desk collects or pays out. Nothing changes until Correct the return. Strings are i18n keys (rule 10).

const r = (t: TFunction, key: string, o?: Record<string, unknown>) => t(`correctReturn.${key}`, o ?? {});
const b = (t: TFunction, key: string, o?: Record<string, unknown>) => t(`correctBill.${key}`, o ?? {});
/** A problem in a return's words, else a bill's. */
const blocker = (t: TFunction, p: string) =>
  t(`correctReturn.blockers.${p}`, { defaultValue: t(`correctBill.blockers.${p}`) });
/** A reason a bill has, or one only a return has (Wrong condition). */
const reasonWords = (t: TFunction, reason: string) =>
  t(`correctBill.reasons.${reason}`, { defaultValue: t(`correctReturn.reasons.${reason}`) });

type Setter = (f: (d: ReturnDraft) => ReturnDraft) => void;
interface PartProps {
  view: ReturnCorrectionView;
  draft: ReturnDraft;
  setDraft: Setter;
  worked: ReturnWorked;
  problems: Problems;
}

/** The return's page: why it can't be corrected, or the sheet. */
export function CorrectReturnForm({
  api,
  view,
  back,
}: {
  api: Api;
  view: ReturnCorrectionView;
  back: ReactNode;
}) {
  const { t } = useTranslation();
  const d = view.document;
  if (view.problems.length > 0)
    return (
      <>
        <PageHeader eyebrow={back} title={r(t, 'title', { number: d.number })} />
        <Alert variant="destructive">
          <AlertDescription>
            <p className="m-0 font-semibold">{b(t, 'cannot')}</p>
            <ul className="m-0 mt-1 ps-5">
              {view.problems.map((p) => (
                <li key={p}>
                  {r(t, `problems.${p}`, {
                    days: view.windowDays,
                    number: (p === 'original_replaced' ? d.original?.number : d.replacedBy?.number) ?? '',
                  })}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      </>
    );
  return <Sheet key={d.id} api={api} view={view} back={back} />;
}

function Sheet({ api, view, back }: { api: Api; view: ReturnCorrectionView; back: ReactNode }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<ReturnDraft>(() => returnDraftOf(view));
  const [busy, setBusy] = useState(false);
  const worked = useMemo(() => workReturn(view, draft, view.can), [view, draft]);
  const form = useRef<HTMLDivElement>(null);
  const problems = useShownProblems(form);
  const money = (minor: number) => formatMoney(minor, view.money);
  const d = view.document;
  const exchange = d.kind === 'exchange';
  const note = useBillNote(draft.billNote, (text) => setDraft((x) => ({ ...x, billNote: text })));

  const submit = async () => {
    if (worked.request === null) {
      problems.focusFirst();
      if (worked.whole !== null) notify.problem(blocker(t, worked.whole));
      return;
    }
    setBusy(true);
    const res = await api('POST', `/api/sales/bills/${d.id}/correct`, worked.request);
    setBusy(false);
    if (res.status !== 201) return notify.problem(refusalOf(t, res.body, 'return'));
    const made = res.body as SaleCorrectionResult;
    notify.done(r(t, 'done', { number: made.number }));
    window.location.hash = href.bill(made.number);
  };

  return (
    <>
      <div className="flex flex-col gap-2.5">
        <PageHeader
          eyebrow={back}
          title={
            <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span>{r(t, 'title', { number: d.number })}</span>
              <span className="font-sans text-sm">
                <StatusChip tone="warn">{b(t, 'becomes', { number: d.nextNumber })}</StatusChip>
              </span>
            </span>
          }
          actions={
            <Button variant="outline" icon={RotateCcw} onClick={() => setDraft(cancelled)}>
              {r(t, 'cancelReturn')}
            </Button>
          }
        />
        <ReturnFacts view={view} />
      </div>
      <section
        ref={form}
        role="region"
        aria-label={b(t, 'sheet')}
        className="@container mt-2 flex max-w-[1240px] flex-col rounded-sm border border-line bg-surface px-4 pt-5 pb-7 shadow-panel md:px-8"
      >
        <div className="grid grid-cols-1 gap-x-5 gap-y-4 pb-6 @min-[36rem]:grid-cols-[1fr_2fr]">
          <Select
            label={b(t, 'reason')}
            value={draft.reason}
            placeholder={b(t, 'reasonPick')}
            error={worked.why === 'reason' && problems.shown('reason') ? blocker(t, 'reason') : undefined}
            onValueChange={(v) => setDraft((x) => ({ ...x, reason: v as CorrectionReason }))}
            options={RETURN_CORRECTION_REASONS.map((x) => ({ value: x, label: reasonWords(t, x) }))}
          />
          <TextInput
            label={draft.reason === 'other' ? b(t, 'note') : b(t, 'noteOptional')}
            value={draft.note}
            maxLength={200}
            error={worked.why === 'note' && problems.shown('note') ? blocker(t, 'note') : undefined}
            onBlur={problems.touch('note')}
            onChange={(e) => setDraft((x) => ({ ...x, note: e.target.value }))}
          />
        </div>
        <ReturnedPart view={view} draft={draft} setDraft={setDraft} worked={worked} problems={problems} />
        {d.labour.length > 0 && (
          <LabourPart view={view} draft={draft} setDraft={setDraft} worked={worked} problems={problems} />
        )}
        {exchange && (
          <div className="mt-7">
            <SoldPart
              api={api}
              view={view}
              draft={draft}
              setDraft={setDraft}
              worked={worked}
              problems={problems}
            />
          </div>
        )}
        {note.button && <div className="mt-5">{note.button}</div>}
        {note.box}
        <div className="mt-7 grid grid-cols-1 items-start gap-x-14 gap-y-7 @min-[60rem]:grid-cols-[minmax(0,1fr)_320px]">
          <RefundPart view={view} draft={draft} setDraft={setDraft} worked={worked} problems={problems} />
          <Totals view={view} worked={worked} draft={draft} />
        </div>
      </section>
      <ActionBar label={b(t, 'bar')}>
        <Button asChild variant="ghost">
          <a href={href.bill(d.number)}>{b(t, 'cancel')}</a>
        </Button>
        <span className="ms-auto flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
          <Figure label={r(t, worked.oldTotal <= 0 ? 'bar.oldRefund' : 'bar.oldNet')}>
            {money(Math.abs(worked.oldTotal))}
          </Figure>
          <Figure label={r(t, worked.total <= 0 ? 'bar.newRefund' : 'bar.newNet')}>
            {money(Math.abs(worked.total))}
          </Figure>
          {worked.whole !== 'payments_mismatch' && <DeskWords cashDue={worked.cashDue} money={money} />}
        </span>
        <Button icon={Check} busy={busy} disabled={busy} onClick={() => void submit()}>
          {r(t, 'save')}
        </Button>
      </ActionBar>
    </>
  );
}

const Figure = ({ label, children }: { label: string; children: ReactNode }) => (
  <span>
    <span className="text-muted-foreground">{label}</span>{' '}
    <strong className="tabular-nums">{children}</strong>
  </span>
);

/** What the desk does: collect from the customer, pay out to them, or nothing. */
function DeskWords({ cashDue, money }: { cashDue: number | null; money: (minor: number) => string }) {
  const { t } = useTranslation();
  if (cashDue === null) return <span className="text-muted-foreground">{b(t, 'deskOpen')}</span>;
  const words =
    cashDue > 0
      ? r(t, 'collect', { amount: money(cashDue) })
      : cashDue < 0
        ? r(t, 'payOut', { amount: money(-cashDue) })
        : r(t, 'nothing');
  return (
    <span className={cn('font-semibold', cashDue > 0 ? 'text-ok' : cashDue < 0 ? 'text-warn' : '')}>
      {words}
    </span>
  );
}

/** How the return was made, in one line under the heading: when, the counter, the salesman, the bill it returns. */
function ReturnFacts({ view }: { view: ReturnCorrectionView }) {
  const { t } = useTranslation();
  const dates = useDates();
  const d = view.document;
  const item =
    'inline-flex items-center gap-[7px] border-s border-line px-3.5 leading-5 first:border-s-0 first:ps-0';
  const icon = 'size-4 text-muted-foreground';
  return (
    <ul
      aria-label={r(t, 'asReturned')}
      className="m-0 flex list-none flex-wrap items-center gap-y-1.5 p-0 text-sm"
    >
      <li className={item}>
        <CalendarClock aria-hidden="true" className={icon} />
        {dates.date(`${d.madeOn}T12:00:00Z`)}
      </li>
      {d.counter && (
        <li className={item}>
          <Monitor aria-hidden="true" className={icon} />
          {b(t, 'counterOf', { code: d.counter })}
        </li>
      )}
      <li className={item}>
        <User aria-hidden="true" className={icon} />
        <span className="sr-only">{b(t, 'salesmanWord')} </span>
        {d.salesman}
      </li>
      <li className={item}>
        <FileText aria-hidden="true" className={icon} />
        {d.original ? (
          <span>
            {r(t, 'returnedFrom')}{' '}
            <a
              href={href.bill(d.original.number)}
              className="font-mono font-semibold underline underline-offset-[3px]"
            >
              {d.original.number}
            </a>
          </span>
        ) : (
          r(t, 'noReceipt')
        )}
      </li>
    </ul>
  );
}

/** The pieces back: a row for each line of the bill, and each item without a receipt. */
function ReturnedPart({ view, draft, setDraft, worked, problems }: PartProps) {
  const { t } = useTranslation();
  const money = (minor: number) => formatMoney(minor, view.money);
  const units = view.money.minorUnits;
  const d = view.document;
  const set = (key: string, change: Partial<ReturnDraft['returned'][number]>) =>
    setDraft((x) => ({
      ...x,
      returned: x.returned.map((row) => (row.key === key ? { ...row, ...change } : row)),
    }));
  const problem = (key: string) => {
    const p = worked.fields[key];
    return p && problems.shown(key) ? blocker(t, p) : undefined;
  };
  const markOf = (row: ReturnDraft['returned'][number]) => {
    const now = qtyText(Number(row.qty) * 1000 || 0);
    if (row.was === null) return Number(row.qty) > 0 ? { isNew: true, details: [b(t, 'addedNow')] } : null;
    const details: string[] = [];
    if (row.qty.trim() !== qtyText(row.was.qty) && now !== qtyText(row.was.qty))
      details.push(r(t, 'backWas', { qty: qtyText(row.was.qty) }));
    if (row.condition !== row.was.condition)
      details.push(r(t, 'conditionWas', { condition: t(`billDetails.conditions.${row.was.condition}`) }));
    if (row.originalLineNo === null && moneyValue(row.price, units) !== row.was.unitPrice)
      details.push(r(t, 'priceWas', { amount: money(row.was.unitPrice) }));
    return details.length === 0 ? null : { isNew: false, details };
  };
  const changed = draft.returned.filter((row) => markOf(row) !== null).length;
  const head = 'whitespace-nowrap';
  return (
    <section role="region" aria-label={r(t, 'returned')}>
      <SectionLabel title={r(t, 'returned')}>
        <span className="text-[13px] text-muted-foreground">
          {r(t, 'returnedCount', { count: draft.returned.length, changed })}
        </span>
      </SectionLabel>
      <Table aria-label={r(t, 'returned')} className={cn('min-w-[900px] table-fixed', CELL_BOX)}>
        <colgroup>
          <col className="w-14" />
          <col className="w-28" />
          <col />
          <col className="w-16" />
          <col className="w-20" />
          <col className="w-24" />
          <col className="w-44" />
          <col className="w-36" />
          <col className="w-28" />
        </colgroup>
        <TableHeader>
          <TableRow>
            <TableHead className="text-end">{r(t, 'col.no')}</TableHead>
            <TableHead>{r(t, 'col.code')}</TableHead>
            <TableHead>{r(t, 'col.item')}</TableHead>
            <TableHead className={cn(head, 'text-end')}>{r(t, 'col.sold')}</TableHead>
            <TableHead className="text-end">{r(t, 'col.before')}</TableHead>
            <TableHead className="text-end">{r(t, 'col.back')}</TableHead>
            <TableHead>{r(t, 'col.condition')}</TableHead>
            <TableHead>{r(t, 'col.reason')}</TableHead>
            <TableHead className="text-end">{r(t, 'col.refund')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {draft.returned.map((row, i) => {
            const n = i + 1;
            const line = d.originalLines.find((l) => l.lineNo === row.originalLineNo);
            const mark = markOf(row);
            const refund = worked.refundOf[row.key];
            return (
              <TableRow key={row.key} className={rowTint(mark)}>
                <RowNumber no={n} mark={mark} />
                <TableCell className="align-top font-mono leading-9">{row.code}</TableCell>
                <TableCell className="align-top leading-9">
                  {row.name}
                  {line === undefined && (
                    <span className="block text-[12px] leading-4 text-muted-foreground">
                      {r(t, 'noReceipt')}
                    </span>
                  )}
                </TableCell>
                <TableCell className="align-top text-end leading-9 tabular-nums">
                  {line ? qtyText(line.qty) : '—'}
                </TableCell>
                <TableCell className="align-top text-end leading-9 tabular-nums">
                  {line ? qtyText(line.returnedBefore.qty) : '—'}
                </TableCell>
                <TableCell className="align-top">
                  <LineBox
                    label={r(t, 'backOf', { n })}
                    value={row.qty}
                    error={problem(`${row.key}:qty`)}
                    onBlur={problems.touch(`${row.key}:qty`)}
                    onChange={(e) => set(row.key, { qty: e.target.value })}
                  />
                  {line === undefined && (
                    <LineBox
                      label={r(t, 'priceOf', { n })}
                      value={row.price}
                      className="mt-1.5"
                      error={problem(`${row.key}:price`)}
                      onBlur={problems.touch(`${row.key}:price`)}
                      onChange={(e) => set(row.key, { price: e.target.value })}
                    />
                  )}
                </TableCell>
                <TableCell className="align-top">
                  <Select
                    aria-label={r(t, 'conditionOf', { n })}
                    value={row.condition}
                    onValueChange={(v) => set(row.key, { condition: v as ReturnCondition })}
                    options={RETURN_CONDITIONS.map((x) => ({
                      value: x,
                      label: t(`billDetails.conditions.${x}`),
                    }))}
                  />
                </TableCell>
                <TableCell className="align-top">
                  <Select
                    aria-label={r(t, 'reasonOf', { n })}
                    value={row.reason}
                    onValueChange={(v) => set(row.key, { reason: v as ReturnReason })}
                    options={RETURN_REASONS.map((x) => ({
                      value: x,
                      label: t(`billDetails.returnReasons.${x}`),
                    }))}
                  />
                </TableCell>
                <TableCell className="align-top text-end leading-9 font-semibold tabular-nums">
                  {refund === undefined ? (
                    <span className="font-normal text-muted-foreground">—</span>
                  ) : (
                    money(refund)
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}

/** The bill's Labour Charges, each refunded or not (W2-39); one another return refunded can't be ticked. */
function LabourPart({ view, draft, setDraft }: PartProps) {
  const { t } = useTranslation();
  const money = (minor: number) => formatMoney(minor, view.money);
  return (
    <section role="region" aria-label={r(t, 'labour')} className="mt-7">
      <SectionLabel title={r(t, 'labour')} />
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {view.document.labour.map((l) => (
          <li key={l.lineNo}>
            <Checkbox
              label={`${l.name} · ${money(l.amount)}`}
              hint={l.elsewhere ? r(t, 'labourElsewhere') : undefined}
              checked={draft.labour[l.lineNo] === true}
              disabled={l.elsewhere}
              onCheckedChange={(on) => setDraft((x) => ({ ...x, labour: { ...x.labour, [l.lineNo]: on } }))}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * An exchange's sold lines, on the bill's Lines table (W2-53): its view and draft as a bill's, with no Labour Charges
 * (an exchange's own stay as they are) and no customer change.
 */
function SoldPart({ api, view, draft, setDraft, worked, problems }: PartProps & { api: Api }) {
  const { t } = useTranslation();
  const d = view.document;
  const asBill: SaleCorrectionView = {
    bill: {
      id: d.id,
      number: d.number,
      nextNumber: d.nextNumber,
      soldOn: d.madeOn,
      soldAt: `${d.madeOn}T12:00:00Z`,
      businessDate: d.businessDate,
      counter: d.counter,
      tierName: '',
      salesman: d.salesman,
      version: d.version,
      customer: d.customer,
      tierId: d.tierId,
      lines: d.lines.map((l, i) => ({ lineNo: i + 1, ...l })),
      billDiscount: d.billDiscount,
      labour: [],
      payments: [],
      total: d.total,
      cashDue: d.cashDue,
      handoverStatus: d.handoverStatus,
      handoverAt: null,
      replacedBy: d.replacedBy,
      note: null,
    },
    problems: [],
    lookups: { ...view.lookups, fitters: [] },
    can: view.can,
    windowDays: view.windowDays,
    today: view.today,
    money: view.money,
  };
  const asDraft: Draft = {
    customer: d.customer && { ...d.customer, tierId: d.tierId },
    lines: draft.sold,
    labour: [],
    payments: [],
    answers: {},
    reason: '',
    note: '',
    billNote: null,
    billDiscount: draft.billDiscount,
  };
  return (
    <>
      <LinesPart
        api={api}
        view={asBill}
        draft={asDraft}
        setDraft={(f) => setDraft((x) => ({ ...x, sold: f({ ...asDraft, lines: x.sold }).lines }))}
        worked={worked}
        problems={problems}
        title={r(t, 'sold')}
      />
      {d.charged.length > 0 && (
        <p className="m-0 mt-2 text-[13px] text-muted-foreground">{r(t, 'charged')}</p>
      )}
    </>
  );
}

/** The refunds and payments, signed: a refund shows with a −. */
function RefundPart({ view, draft, setDraft, worked, problems }: PartProps) {
  const { t } = useTranslation();
  const money = (minor: number) => formatMoney(minor, view.money);
  const methods = view.lookups.methods;
  const d = view.document;
  const methodOf = (code: PaymentMethodCode) => methods.find((m) => m.code === code);
  const bankName = (code: PaymentMethodCode, id: string | null) =>
    methodOf(code)?.banks.find((x) => x.id === id)?.name ??
    d.payments.find((p) => p.method === code && p.bankAccountId === id)?.bankName ??
    methodOf(code)?.name ??
    code;
  const set = (key: string, change: Partial<ReturnPayment>) =>
    setDraft((x) => ({ ...x, payments: x.payments.map((p) => (p.key === key ? { ...p, ...change } : p)) }));
  const answer = (key: string, change: Partial<ReturnAnswer>) =>
    setDraft((x) => ({
      ...x,
      answers: {
        ...x.answers,
        [key]: { ...(x.answers[key] ?? { received: null, via: null, reference: '' }), ...change },
      },
    }));
  const problem = (key: string) => {
    const p = worked.fields[key];
    return p && problems.shown(key) ? blocker(t, p) : undefined;
  };
  return (
    <section role="region" aria-label={r(t, 'refund')} className="flex min-w-0 flex-col gap-2">
      <SectionLabel title={r(t, 'refund')} />
      <Table aria-label={r(t, 'refund')} className={cn('min-w-[560px] table-fixed', CELL_BOX)}>
        <colgroup>
          <col className="w-[26%]" />
          <col className="w-[24%]" />
          <col className="w-[22%]" />
          <col className="w-[20%]" />
          <col className="w-[8%]" />
        </colgroup>
        <TableHeader>
          <TableRow>
            <TableHead>{b(t, 'col.method')}</TableHead>
            <TableHead>{b(t, 'col.bank')}</TableHead>
            <TableHead>{b(t, 'col.reference')}</TableHead>
            <TableHead className="text-end">{b(t, 'col.amount')}</TableHead>
            <TableHead>
              <span className="sr-only">{b(t, 'col.remove')}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {draft.payments.map((p, i) => {
            const m = methodOf(p.method);
            return (
              <TableRow
                key={p.key}
                className={cn(
                  p.removed && '[&>td]:bg-bad-soft/60 [&_button]:line-through [&_input]:line-through',
                )}
              >
                <TableCell className="align-top">
                  <Select
                    aria-label={b(t, 'methodOf', { no: i + 1 })}
                    value={p.method}
                    disabled={p.removed}
                    onValueChange={(v) => set(p.key, { method: v as PaymentMethodCode, bankAccountId: null })}
                    options={methods.map((x) => ({ value: x.code, label: x.name }))}
                  />
                </TableCell>
                <TableCell className="align-top">
                  {m && m.banks.length > 1 ? (
                    <Select
                      aria-label={b(t, 'bankOf', { no: i + 1 })}
                      value={p.bankAccountId ?? ''}
                      placeholder={b(t, 'bankPick')}
                      disabled={p.removed}
                      error={problem(`${p.key}:bank`)}
                      onValueChange={(v) => set(p.key, { bankAccountId: v })}
                      options={m.banks.map((x) => ({ value: x.id, label: x.name }))}
                    />
                  ) : (
                    <span className="block leading-9 text-muted-foreground">
                      {m && m.banks.length === 1 ? m.banks[0]!.name : '—'}
                    </span>
                  )}
                </TableCell>
                <TableCell className="align-top">
                  {m && m.code !== 'cash' && m.code !== 'on_account' ? (
                    <LineBox
                      label={b(t, 'referenceOf', { no: i + 1 })}
                      inputMode="text"
                      className="text-start"
                      value={p.reference}
                      maxLength={40}
                      disabled={p.removed}
                      error={problem(`${p.key}:reference`)}
                      onBlur={problems.touch(`${p.key}:reference`)}
                      onChange={(e) => set(p.key, { reference: e.target.value })}
                    />
                  ) : (
                    <span className="block leading-9 text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="align-top">
                  <div className="flex items-start gap-1.5">
                    {p.sign < 0 && (
                      <span aria-hidden="true" className="leading-9 text-muted-foreground">
                        −
                      </span>
                    )}
                    <LineBox
                      label={b(t, 'amountOf', { no: i + 1 })}
                      value={p.amount}
                      disabled={p.removed}
                      error={problem(`${p.key}:amount`)}
                      onBlur={problems.touch(`${p.key}:amount`)}
                      onChange={(e) => set(p.key, { amount: e.target.value })}
                    />
                  </div>
                </TableCell>
                <TableCell className="align-top text-end">
                  {p.removed ? (
                    <Button variant="ghost" icon={Undo2} onClick={() => set(p.key, { removed: false })}>
                      {b(t, 'undo')}
                    </Button>
                  ) : (
                    <IconButton
                      icon={Trash2}
                      tone="bad"
                      className="mt-0.5"
                      label={b(t, 'removePayment', { no: i + 1 })}
                      onClick={() =>
                        p.was === null
                          ? setDraft((x) => ({ ...x, payments: x.payments.filter((y) => y.key !== p.key) }))
                          : set(p.key, { removed: true })
                      }
                    />
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <div className="pt-0.5">
        <Button
          size="sm"
          variant="outline"
          icon={Plus}
          onClick={() =>
            setDraft((x) => ({
              ...x,
              payments: [
                ...x.payments,
                {
                  key: newKey('p'),
                  method: 'cash',
                  bankAccountId: null,
                  reference: '',
                  amount: '',
                  // A new row takes the side the total is on: a refund unless the customer pays.
                  sign: worked.total > 0 ? 1 : -1,
                  was: null,
                  removed: false,
                },
              ],
            }))
          }
        >
          {b(t, 'addPayment')}
        </Button>
      </div>

      {worked.asked.map((q) => {
        const key = payKey(q);
        const a = draft.answers[key];
        const bank = bankName(q.method, q.bankAccountId);
        const sent = q.direction === 'sent';
        const asked = problems.all ? worked.asks[key] : undefined;
        const ref = d.payments.find((p) => payKey(p) === key)?.reference;
        const title = sent
          ? r(t, 'question', { bank, amount: money(q.amount) })
          : b(t, ref ? 'questionRef' : 'question', { bank, amount: money(q.amount), ref: ref ?? '' });
        const backTitle = sent
          ? r(t, 'collectBack', { amount: money(q.amount) })
          : b(t, 'giveBackTitle', { amount: money(q.amount) });
        // A refund sent anyway comes back in cash or on the customer's account; money in, in cash or by transfer.
        const ways: ('cash' | 'transfer' | 'on_account')[] = sent
          ? d.customer
            ? ['cash', 'on_account']
            : ['cash']
          : ['cash', 'transfer'];
        return (
          <div key={key} className="flex flex-col gap-2">
            <div
              role="group"
              aria-label={title}
              tabIndex={-1}
              aria-invalid={asked === 'answer' ? true : undefined}
              className={cn(
                'flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-warn-soft px-3.5 py-3 outline-none',
                asked === 'answer' ? 'border-bad' : 'border-warn',
              )}
            >
              <div className="flex flex-col gap-0.5">
                <strong>{title}</strong>
                <span className="text-[12.5px] text-muted-foreground">
                  {sent ? r(t, 'questionHelp') : b(t, 'questionHelp')}
                </span>
                {asked === 'answer' && (
                  <span role="alert" className="text-xs font-medium text-bad">
                    {blocker(t, 'answer')}
                  </span>
                )}
              </div>
              <Choice
                options={[
                  { value: true, label: sent ? r(t, 'yesSent') : b(t, 'yesArrived') },
                  { value: false, label: sent ? r(t, 'notSent') : b(t, 'no') },
                ]}
                value={a?.received ?? null}
                onChange={(yes) => answer(key, { received: yes, via: yes ? (a?.via ?? null) : null })}
              />
            </div>
            {a?.received === true && (
              <div
                role="group"
                aria-label={backTitle}
                tabIndex={-1}
                aria-invalid={asked === 'give_back' ? true : undefined}
                className={cn(
                  'flex flex-col gap-2 rounded-lg border bg-surface-2 px-3.5 py-3 outline-none',
                  asked === 'give_back' ? 'border-bad' : 'border-line',
                )}
              >
                <span className="text-[12px] font-bold tracking-[.06em] text-muted-foreground uppercase">
                  {backTitle}
                </span>
                {!sent && (
                  <span className="text-[12.5px] text-muted-foreground">
                    {b(t, 'giveBackHelp', { bank })}
                  </span>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  <Choice
                    options={ways.map((via) => ({
                      value: via,
                      label:
                        via === 'cash'
                          ? sent
                            ? r(t, 'viaDesk')
                            : b(t, 'viaCash')
                          : via === 'on_account'
                            ? r(t, 'viaAccount')
                            : b(t, 'viaTransfer', { bank }),
                      disabled: via === 'transfer' && !view.can.giveBackByTransfer,
                    }))}
                    value={a.via}
                    onChange={(via) => answer(key, { via })}
                  />
                  {a.via === 'transfer' && (
                    <TextBox
                      aria-label={b(t, 'sentReference')}
                      placeholder={b(t, 'sentReference')}
                      aria-invalid={asked === 'give_back_reference' ? true : undefined}
                      value={a.reference}
                      maxLength={40}
                      className="w-56"
                      onChange={(e) => answer(key, { reference: e.target.value })}
                    />
                  )}
                  {!sent && <Note>{b(t, 'ownerOnly')}</Note>}
                </div>
                {(asked === 'give_back' || asked === 'give_back_reference') && (
                  <span role="alert" className="text-xs font-medium text-bad">
                    {blocker(t, asked)}
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** Two or three pressed-or-not buttons, as the bill's page asks its bank questions. */
function Choice<T extends string | boolean>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string; disabled?: boolean }[];
  value: T | null;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex gap-1 rounded-lg border border-line bg-surface p-[3px]">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={value === o.value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            'min-h-8 rounded-md px-3 text-sm font-medium disabled:opacity-50',
            value === o.value ? 'bg-primary-soft font-semibold text-primary' : 'text-muted-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The totals beside the refund: what comes back, the Labour Charges refunded, what an exchange sold, the total. */
function Totals({
  view,
  worked,
  draft,
}: {
  view: ReturnCorrectionView;
  worked: ReturnWorked;
  draft: ReturnDraft;
}) {
  const { t } = useTranslation();
  const money = (minor: number) => formatMoney(minor, view.money);
  const d = view.document;
  const matched = worked.covered === worked.total && draft.payments.some((x) => !x.removed);
  const row = 'flex items-baseline justify-between gap-4 py-1.5 text-sm';
  return (
    <div role="group" aria-label={r(t, 'totals')} className="flex flex-col">
      <dl className="m-0 flex flex-col">
        <div className={row}>
          <dt className="text-muted-foreground">{r(t, 'refunded')}</dt>
          <dd className="m-0 tabular-nums">{money(-worked.refunds)}</dd>
        </div>
        {d.labour.length > 0 && (
          <div className={row}>
            <dt className="text-muted-foreground">{r(t, 'labour')}</dt>
            <dd className="m-0 tabular-nums">{money(-worked.labourRefunds)}</dd>
          </div>
        )}
        {d.kind === 'exchange' && (
          <>
            <div className={row}>
              <dt className="text-muted-foreground">{r(t, 'soldTotal')}</dt>
              <dd className="m-0 tabular-nums">{money(worked.sold)}</dd>
            </div>
            {worked.charged !== 0 && (
              <div className={row}>
                <dt className="text-muted-foreground">{b(t, 'labourCharges')}</dt>
                <dd className="m-0 tabular-nums">{money(worked.charged)}</dd>
              </div>
            )}
          </>
        )}
        <div className="mt-1.5 flex items-center justify-between gap-4 border-t-[1.5px] border-ink pt-2.5">
          <dt className="font-semibold">{r(t, worked.total <= 0 ? 'bar.newRefund' : 'bar.newNet')}</dt>
          <dd className="m-0 font-display text-[28px] leading-none font-bold tabular-nums">
            {money(Math.abs(worked.total))}
          </dd>
        </div>
      </dl>
      {matched && (
        <p className="m-0 mt-2.5 flex items-center gap-1.5 text-[13px] font-semibold text-ok">
          <Check aria-hidden="true" className="size-4" />
          {b(t, 'matched')}
        </p>
      )}
    </div>
  );
}
