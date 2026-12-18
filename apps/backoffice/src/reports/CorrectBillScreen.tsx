import type {
  CorrectionCustomer,
  CorrectionItem,
  SaleCorrectionResult,
  SaleCorrectionView,
} from '@erp/contracts';
import {
  CORRECTION_REASONS,
  money,
  mulQty,
  qty,
  type CorrectionReason,
  type PaymentMethodCode,
} from '@erp/domain';
import {
  Alert,
  AlertDescription,
  cn,
  formatMoney,
  PageHeader,
  Panel,
  StatusChip,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@erp/ui';
import type { TFunction } from 'i18next';
import { Check, Plus, Trash2, Undo2, UserX } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { moneyValue, qtyText, qtyValue } from '../catalog/data';
import { ItemPicker } from '../purchasing/ItemPicker';
import { LineBox, useShownProblems } from '../purchasing/lineFields';
import { href } from '../router';
import {
  ActionBar,
  Button,
  IconButton,
  notify,
  RecordWait,
  Select,
  Table,
  TableBody,
  TableBox,
  TableBoxTop,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TextBox,
  TextInput,
  useLoad,
  loadState,
} from '../ui';
import {
  draftOf,
  lineOf,
  newKey,
  payKey,
  work,
  withCustomer,
  type Draft,
  type DraftAnswer,
  type Worked,
} from './correction';

// Correct a bill (W2-50 part B, D-159; the owner's mockups B2–B4, B8, B9): the owner or a manager makes a new version
// of a bill the desk has settled. It opens as the bill is now; the lines, Labour Charges, the customer and the payment
// change here; a bank or wallet amount taken off is asked about ("Has Meezan 1 received it?"); the bar at the foot
// shows the old and new totals and what the cash desk collects or gives back. Nothing changes until Correct the bill:
// then the new version (C02-S000412-1) is made, the old one is Not current, and the bill's page opens. The figures
// come from @erp/domain's rules (correction.ts), the same the server checks with. Strings are i18n keys (rule 10).
//
// W2-52 (the owner's review, mockup R2): no help lines; Labour Charges are rows of the Lines table, numbered after the
// items; a changed or new row has a dot that tells what it was; no Status column or cash-desk panel. Problems as on
// goods receipt (W2-16): the button is always there to press, each problem shows under its own box once that box is
// left or the button pressed, the cursor goes to the first, and the whole bill's own come as a toast.

const s = (t: TFunction, key: string, o?: Record<string, unknown>) => t(`correctBill.${key}`, o ?? {});

export function CorrectBillScreen({ api, number }: { api: Api; number: string }) {
  const { t } = useTranslation();
  const load = useLoad<SaleCorrectionView>(api, `/api/sales/bills/${encodeURIComponent(number)}/correction`);
  const view = load.stale ? null : load.data;
  const back = (
    <a
      href={href.bill(number)}
      className="text-sm font-medium text-muted-foreground underline-offset-4 hover:underline"
    >
      ← {s(t, 'back', { number })}
    </a>
  );
  if (load.failure?.status === 404 || load.failure?.status === 403)
    return (
      <>
        <PageHeader eyebrow={back} title={s(t, 'title', { number })} />
        <Alert variant="destructive">
          <AlertDescription>
            {s(t, load.failure.status === 404 ? 'notFound' : 'notAllowed', { number })}
          </AlertDescription>
        </Alert>
      </>
    );
  if (view === null)
    return (
      <RecordWait
        state={loadState(load)}
        eyebrow={back}
        kind={s(t, 'title', { number })}
        what={s(t, 'what', { number })}
        labels={[s(t, 'lines'), s(t, 'payment'), s(t, 'why')]}
      />
    );
  if (view.problems.length > 0)
    return (
      <>
        <PageHeader eyebrow={back} title={s(t, 'title', { number: view.bill.number })} />
        <Alert variant="destructive">
          <AlertDescription>
            <p className="m-0 font-semibold">{s(t, 'cannot')}</p>
            <ul className="m-0 mt-1 ps-5">
              {view.problems.map((p) => (
                <li key={p}>
                  {s(t, `problems.${p}`, {
                    days: view.windowDays,
                    number: view.bill.replacedBy?.number ?? '',
                  })}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      </>
    );
  return <CorrectForm key={view.bill.id} api={api} view={view} back={back} />;
}

function CorrectForm({ api, view, back }: { api: Api; view: SaleCorrectionView; back: ReactNode }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Draft>(() => draftOf(view));
  const [busy, setBusy] = useState(false);
  const worked = useMemo(() => work(view, draft, view.can), [view, draft]);
  const form = useRef<HTMLDivElement>(null);
  const problems = useShownProblems(form);
  const money = (minor: number) => formatMoney(minor, view.money);
  const b = view.bill;

  const submit = async () => {
    // As on goods receipt (W2-52): nothing is sent; every problem shows at its box and the cursor goes to the first;
    // the whole bill's own (nothing changed, the payments don't add up) is a toast.
    if (worked.request === null) {
      problems.focusFirst();
      // Its red toasts go by themselves (owner, 18 Dec), unlike the back office's others (answer 6).
      if (worked.whole !== null) notify.problem(s(t, `blockers.${worked.whole}`), { fades: true });
      return;
    }
    setBusy(true);
    const res = await api('POST', `/api/sales/bills/${b.id}/correct`, worked.request);
    setBusy(false);
    if (res.status !== 201) return notify.problem(refusalOf(t, res.body), { fades: true });
    const made = res.body as SaleCorrectionResult;
    notify.done(s(t, 'done', { number: made.number }));
    window.location.hash = href.bill(made.number);
  };

  return (
    <>
      <PageHeader
        eyebrow={back}
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span>{s(t, 'title', { number: b.number })}</span>
            <span className="font-sans text-sm">
              <StatusChip tone="warn">{s(t, 'becomes', { number: b.nextNumber })}</StatusChip>
            </span>
          </span>
        }
      />
      <div ref={form} className="contents">
        <CustomerPanel api={api} view={view} draft={draft} setDraft={setDraft} />
        <LinesPanel
          api={api}
          view={view}
          draft={draft}
          setDraft={setDraft}
          worked={worked}
          problems={problems}
        />
        <PaymentPanel view={view} draft={draft} setDraft={setDraft} worked={worked} problems={problems} />
        <Panel title={s(t, 'why')} className="flex flex-col gap-3 px-0 pb-3.5 [&>*:not(h2)]:mx-3.5">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Select
              label={s(t, 'reason')}
              value={draft.reason}
              placeholder={s(t, 'reasonPick')}
              error={
                worked.why === 'reason' && problems.shown('reason') ? s(t, 'blockers.reason') : undefined
              }
              onValueChange={(v) => setDraft((d) => ({ ...d, reason: v as CorrectionReason }))}
              options={CORRECTION_REASONS.map((r) => ({ value: r, label: s(t, `reasons.${r}`) }))}
            />
            <TextInput
              label={draft.reason === 'other' ? s(t, 'note') : s(t, 'noteOptional')}
              value={draft.note}
              maxLength={200}
              error={worked.why === 'note' && problems.shown('note') ? s(t, 'blockers.note') : undefined}
              onBlur={problems.touch('note')}
              onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))}
            />
          </div>
        </Panel>
      </div>
      <ActionBar label={s(t, 'bar')}>
        <Button asChild variant="ghost">
          <a href={href.bill(b.number)}>{s(t, 'cancel')}</a>
        </Button>
        <span className="ms-auto flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
          <span>
            <span className="text-muted-foreground">{s(t, 'oldTotal')}</span>{' '}
            <strong className="tabular-nums">{money(worked.oldTotal)}</strong>
          </span>
          <span>
            <span className="text-muted-foreground">{s(t, 'newTotal')}</span>{' '}
            <strong className="tabular-nums">{money(worked.total)}</strong>
          </span>
          {/* What the desk does is known only once the payments add up to the new total (W2-52). */}
          {worked.whole !== 'payments_mismatch' && worked.whole !== 'empty' && (
            <DeskWords cashDue={worked.cashDue} money={money} strong />
          )}
        </span>
        <Button icon={Check} busy={busy} disabled={busy} onClick={() => void submit()}>
          {s(t, 'save')}
        </Button>
      </ActionBar>
    </>
  );
}

/** What the desk does with the difference: collect, give back, or nothing. */
function DeskWords({
  cashDue,
  money,
  strong,
}: {
  cashDue: number | null;
  money: (minor: number) => string;
  strong?: boolean;
}) {
  const { t } = useTranslation();
  if (cashDue === null) return <span className="text-muted-foreground">{s(t, 'deskOpen')}</span>;
  const words =
    cashDue > 0
      ? s(t, 'collect', { amount: money(cashDue) })
      : cashDue < 0
        ? s(t, 'giveBack', { amount: money(-cashDue) })
        : s(t, 'nothing');
  return (
    <span className={cn(strong && 'font-semibold', cashDue > 0 ? 'text-ok' : cashDue < 0 ? 'text-warn' : '')}>
      {words}
    </span>
  );
}

type Setter = (f: (d: Draft) => Draft) => void;
interface PanelProps {
  view: SaleCorrectionView;
  draft: Draft;
  setDraft: Setter;
}

/** A line under a field: what it was, or its problem. */
const Note = ({ children, bad }: { children: ReactNode; bad?: boolean }) => (
  <span className={cn('text-[12px]', bad ? 'font-medium text-bad' : 'text-muted-foreground')}>
    {children}
  </span>
);

function CustomerPanel({ api, view, draft, setDraft }: PanelProps & { api: Api }) {
  const { t } = useTranslation();
  const was = view.bill.customer;
  const changed = (draft.customer?.id ?? null) !== (was?.id ?? null);
  return (
    <Panel title={s(t, 'customer')} className="flex flex-col gap-1.5 px-0 pb-3.5 [&>*:not(h2)]:mx-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-full max-w-md">
          <ItemPicker<CorrectionCustomer>
            api={api}
            url="/api/sales/correction/customers"
            label={s(t, 'customer')}
            placeholder={s(t, 'walkIn')}
            picked={draft.customer && { code: draft.customer.code, name: draft.customer.name }}
            onPick={(c) => setDraft((d) => withCustomer(view, d, c))}
          />
        </div>
        {draft.customer && (
          <Button variant="ghost" icon={UserX} onClick={() => setDraft((d) => withCustomer(view, d, null))}>
            {s(t, 'makeWalkIn')}
          </Button>
        )}
      </div>
      {changed && (
        <Note>{s(t, 'wasCustomer', { name: was ? `${was.name} (${was.code})` : s(t, 'walkIn') })}</Note>
      )}
    </Panel>
  );
}

type Problems = ReturnType<typeof useShownProblems>;

/**
 * A changed (blue) or new (green) row's dot, beside its number (W2-52): what it was shows on hover or keyboard focus,
 * in place of the Was lines under the boxes.
 */
function ChangeMark({ no, isNew, details }: { no: number; isNew: boolean; details: string[] }) {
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
function RowNumber({ no, mark }: { no: number; mark: { isNew: boolean; details: string[] } | null }) {
  return (
    <TableCell className="align-top leading-9 text-muted-foreground tabular-nums">
      <span className="flex items-center justify-end gap-2">
        {mark && <ChangeMark no={no} isNew={mark.isNew} details={mark.details} />}
        {no}
      </span>
    </TableCell>
  );
}

const rowTint = (mark: { isNew: boolean } | null) =>
  mark === null ? undefined : mark.isNew ? '[&>td]:bg-ok-soft/50' : '[&>td]:bg-select/60';

function LinesPanel({
  api,
  view,
  draft,
  setDraft,
  worked,
  problems,
}: PanelProps & { api: Api; worked: Worked; problems: Problems }) {
  const { t } = useTranslation();
  const money = (minor: number) => formatMoney(minor, view.money);
  const units = view.money.minorUnits;
  const set = (key: string, change: Partial<Draft['lines'][number]>) =>
    setDraft((d) => ({ ...d, lines: d.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) }));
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
  const lineMark = (l: Draft['lines'][number]) => {
    if (!lineChanged(l, units)) return null;
    if (l.was === null) return { isNew: true, details: [s(t, 'addedNow')] };
    const details: string[] = [];
    if (l.was.code !== l.code) details.push(s(t, 'itemWas', { code: l.was.code, name: l.was.name }));
    if (qtyChanged(l)) details.push(s(t, 'qtyWas', { value: qtyText(l.was.qty) }));
    if (priceChanged(l, units)) details.push(s(t, 'rateWas', { value: money(l.was.unitPrice) }));
    return { isNew: false, details };
  };
  const labourMark = (l: Draft['labour'][number]) => {
    if (l.was === null) return { isNew: true, details: [s(t, 'addedNow')] };
    const details: string[] = [];
    if (l.fitterId !== l.wasFitterId) details.push(s(t, 'fitterWas', { name: fitterName(l.wasFitterId) }));
    if (moneyValue(l.amount, units) !== l.was) details.push(s(t, 'amountWas', { value: money(l.was) }));
    return details.length === 0 ? null : { isNew: false, details };
  };
  const items = draft.lines.length;
  const changedCount =
    draft.lines.filter((l) => lineMark(l) !== null).length +
    draft.labour.filter((l) => labourMark(l) !== null).length;
  return (
    <TableBox role="region" aria-label={s(t, 'lines')} className="pb-3.5">
      <TableBoxTop className="flex flex-wrap items-baseline justify-between gap-2 pt-3.5">
        <h2 className="m-0 text-[15px] font-semibold">{s(t, 'lines')}</h2>
        <span className="text-[12.5px] text-muted-foreground">
          {s(t, 'linesCount', { count: items + draft.labour.length, changed: changedCount })}
        </span>
      </TableBoxTop>
      <Table aria-label={s(t, 'lines')} className="min-w-[720px] table-fixed">
        <colgroup>
          <col className="w-16" />
          <col />
          <col className="w-32" />
          <col className="w-36" />
          <col className="w-36" />
          <col className="w-12" />
        </colgroup>
        <TableHeader>
          <TableRow>
            <TableHead className="text-end">#</TableHead>
            <TableHead>{s(t, 'col.item')}</TableHead>
            <TableHead className="text-end">{s(t, 'col.qty')}</TableHead>
            <TableHead className="text-end">{s(t, 'col.rate')}</TableHead>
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
                    label={s(t, 'itemOf', { no: i + 1 })}
                    picked={{ code: l.code, name: l.name }}
                    onPick={(item) => {
                      const fresh = lineOf(view, draft, item);
                      set(l.key, {
                        itemId: item.id,
                        code: item.code,
                        name: item.name,
                        allowsFraction: item.allowsFraction,
                        prices: item.prices,
                        price: fresh.price,
                        bargained: false,
                      });
                    }}
                  />
                </TableCell>
                <TableCell className="align-top">
                  <LineBox
                    label={s(t, 'qtyOf', { no: i + 1 })}
                    value={l.qty}
                    error={problem(`${l.key}:qty`)}
                    onBlur={problems.touch(`${l.key}:qty`)}
                    onChange={(e) => set(l.key, { qty: e.target.value })}
                  />
                </TableCell>
                <TableCell className="align-top">
                  <LineBox
                    label={s(t, 'rateOf', { no: i + 1 })}
                    value={l.price}
                    error={problem(`${l.key}:price`)}
                    onBlur={problems.touch(`${l.key}:price`)}
                    onChange={(e) => set(l.key, { price: e.target.value, bargained: true })}
                  />
                </TableCell>
                <TableCell className="align-top text-end leading-9 tabular-nums">
                  {amount === null ? '' : money(amount)}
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
          {/* Labour Charges, numbered on after the items (W2-52): the fitter across the item's columns, the amount in
              the Amount column. */}
          {draft.labour.map((l, i) => {
            const mark = labourMark(l);
            const fitterProblem = problem(`${l.key}:fitter`);
            return (
              <TableRow key={l.key} className={rowTint(mark)}>
                <RowNumber no={items + i + 1} mark={mark} />
                <TableCell colSpan={3} className="align-top">
                  <Select
                    aria-label={s(t, 'fitterOf', { no: i + 1 })}
                    value={l.fitterId}
                    placeholder={s(t, 'fitterPick')}
                    error={fitterProblem}
                    onValueChange={(v) => setLabour(l.key, { fitterId: v })}
                    options={view.lookups.fitters.map((f) => ({
                      value: f.id,
                      label: `${f.name} (${f.code})`,
                    }))}
                    wrapperClassName="max-w-xs"
                  />
                </TableCell>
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
      <div className="flex flex-wrap items-start gap-3 px-3.5 pt-3.5">
        <div className="w-full max-w-xs">
          <ItemPicker<CorrectionItem>
            api={api}
            url="/api/sales/correction/items"
            label={s(t, 'addLine')}
            placeholder={s(t, 'addLine')}
            picked={null}
            onPick={(item) => setDraft((d) => ({ ...d, lines: [...d.lines, lineOf(view, d, item)] }))}
          />
        </div>
        {view.lookups.fitters.length > 0 && (
          <Button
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
      </div>
    </TableBox>
  );
}

function PaymentPanel({
  view,
  draft,
  setDraft,
  worked,
  problems,
}: PanelProps & { worked: Worked; problems: Problems }) {
  const { t } = useTranslation();
  const money = (minor: number) => formatMoney(minor, view.money);
  const methods = view.lookups.methods;
  const methodOf = (code: PaymentMethodCode) => methods.find((m) => m.code === code);
  const bankName = (code: PaymentMethodCode, id: string | null) =>
    methodOf(code)?.banks.find((b) => b.id === id)?.name ??
    view.bill.payments.find((p) => p.method === code && p.bankAccountId === id)?.bankName ??
    methodOf(code)?.name ??
    code;
  const set = (key: string, change: Partial<Draft['payments'][number]>) =>
    setDraft((d) => ({ ...d, payments: d.payments.map((p) => (p.key === key ? { ...p, ...change } : p)) }));
  const answer = (key: string, change: Partial<DraftAnswer>) =>
    setDraft((d) => ({
      ...d,
      answers: {
        ...d.answers,
        [key]: { ...(d.answers[key] ?? { received: null, via: null, reference: '' }), ...change },
      },
    }));
  const problem = (key: string) => {
    const p = worked.fields[key];
    return p && problems.shown(key) ? s(t, `blockers.${p}`) : undefined;
  };
  return (
    <TableBox role="region" aria-label={s(t, 'payment')} className="flex flex-col gap-2 pb-3.5">
      <TableBoxTop className="pt-3.5">
        <h2 className="m-0 text-[15px] font-semibold">{s(t, 'payment')}</h2>
      </TableBoxTop>
      <Table aria-label={s(t, 'payment')} className="min-w-[720px] table-fixed">
        <colgroup>
          <col className="w-[17%]" />
          <col className="w-[16%]" />
          <col className="w-[14%]" />
          <col className="w-[14%]" />
          <col className="w-[8%]" />
        </colgroup>
        <TableHeader>
          <TableRow>
            <TableHead>{s(t, 'col.method')}</TableHead>
            <TableHead>{s(t, 'col.bank')}</TableHead>
            <TableHead>{s(t, 'col.reference')}</TableHead>
            <TableHead className="text-end">{s(t, 'col.amount')}</TableHead>
            <TableHead>
              <span className="sr-only">{s(t, 'col.remove')}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {draft.payments.map((p, i) => {
            const m = methodOf(p.method);
            const bankProblem = problem(`${p.key}:bank`);
            return (
              <TableRow
                key={p.key}
                className={cn(
                  p.removed && '[&>td]:bg-bad-soft/60 [&_button]:line-through [&_input]:line-through',
                )}
              >
                <TableCell className="align-top">
                  <Select
                    aria-label={s(t, 'methodOf', { no: i + 1 })}
                    value={p.method}
                    disabled={p.removed}
                    onValueChange={(v) => set(p.key, { method: v as PaymentMethodCode, bankAccountId: null })}
                    options={methods.map((x) => ({ value: x.code, label: x.name }))}
                  />
                </TableCell>
                <TableCell className="align-top">
                  {m && m.banks.length > 1 ? (
                    <Select
                      aria-label={s(t, 'bankOf', { no: i + 1 })}
                      value={p.bankAccountId ?? ''}
                      placeholder={s(t, 'bankPick')}
                      disabled={p.removed}
                      error={bankProblem}
                      onValueChange={(v) => set(p.key, { bankAccountId: v })}
                      options={m.banks.map((b) => ({ value: b.id, label: b.name }))}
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
                      label={s(t, 'referenceOf', { no: i + 1 })}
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
                  <LineBox
                    label={s(t, 'amountOf', { no: i + 1 })}
                    value={p.amount}
                    disabled={p.removed}
                    error={problem(`${p.key}:amount`)}
                    onBlur={problems.touch(`${p.key}:amount`)}
                    onChange={(e) => set(p.key, { amount: e.target.value })}
                  />
                </TableCell>
                <TableCell className="align-top text-end">
                  {p.removed ? (
                    <Button variant="ghost" icon={Undo2} onClick={() => set(p.key, { removed: false })}>
                      {s(t, 'undo')}
                    </Button>
                  ) : (
                    <IconButton
                      icon={Trash2}
                      tone="bad"
                      className="mt-0.5"
                      label={s(t, 'removePayment', { no: i + 1 })}
                      onClick={() =>
                        p.was === null
                          ? setDraft((d) => ({ ...d, payments: d.payments.filter((x) => x.key !== p.key) }))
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
      <div className="px-3.5 pt-1.5">
        <Button
          variant="outline"
          icon={Plus}
          onClick={() =>
            setDraft((d) => ({
              ...d,
              payments: [
                ...d.payments,
                {
                  key: newKey('p'),
                  method: 'cash',
                  bankAccountId: null,
                  reference: '',
                  amount: '',
                  was: null,
                  removed: false,
                },
              ],
            }))
          }
        >
          {s(t, 'addPayment')}
        </Button>
      </div>

      {worked.asked.map((q) => {
        const key = payKey(q);
        const a = draft.answers[key];
        const bank = bankName(q.method, q.bankAccountId);
        const ref = view.bill.payments.find((p) => payKey(p) === key)?.reference;
        // Its problem shows in its own box (W2-52); a question has no box to leave, so once Correct is pressed.
        const asked = problems.all ? worked.asks[key] : undefined;
        return (
          <div key={key} className="mx-3.5 flex flex-col gap-2">
            <div
              role="group"
              aria-label={s(t, 'question', { bank, amount: money(q.amount) })}
              // The cursor comes here when it is left unanswered (W2-52).
              tabIndex={-1}
              aria-invalid={asked === 'answer' ? true : undefined}
              className={cn(
                'flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-warn-soft px-3.5 py-3 outline-none',
                asked === 'answer' ? 'border-bad' : 'border-warn',
              )}
            >
              <div className="flex flex-col gap-0.5">
                <strong>
                  {s(t, ref ? 'questionRef' : 'question', { bank, amount: money(q.amount), ref: ref ?? '' })}
                </strong>
                <span className="text-[12.5px] text-muted-foreground">{s(t, 'questionHelp')}</span>
                {asked === 'answer' && (
                  <span role="alert" className="text-xs font-medium text-bad">
                    {s(t, 'blockers.answer')}
                  </span>
                )}
              </div>
              <div className="flex gap-1 rounded-lg border border-line bg-surface p-[3px]">
                {[true, false].map((yes) => (
                  <button
                    key={String(yes)}
                    type="button"
                    aria-pressed={a?.received === yes}
                    onClick={() => answer(key, { received: yes, via: yes ? (a?.via ?? null) : null })}
                    className={cn(
                      'min-h-8 rounded-md px-3 text-sm font-medium',
                      a?.received === yes
                        ? 'bg-primary-soft font-semibold text-primary'
                        : 'text-muted-foreground',
                    )}
                  >
                    {s(t, yes ? 'yesArrived' : 'no')}
                  </button>
                ))}
              </div>
            </div>
            {a?.received === true && (
              <div
                role="group"
                aria-label={s(t, 'giveBackTitle', { amount: money(q.amount) })}
                tabIndex={-1}
                aria-invalid={asked === 'give_back' ? true : undefined}
                className={cn(
                  'flex flex-col gap-2 rounded-lg border bg-surface-2 px-3.5 py-3 outline-none',
                  asked === 'give_back' ? 'border-bad' : 'border-line',
                )}
              >
                <span className="text-[12px] font-bold tracking-[.06em] text-muted-foreground uppercase">
                  {s(t, 'giveBackTitle', { amount: money(q.amount) })}
                </span>
                <span className="text-[12.5px] text-muted-foreground">{s(t, 'giveBackHelp', { bank })}</span>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex gap-1 rounded-lg border border-line bg-surface p-[3px]">
                    {(['cash', 'transfer'] as const).map((via) => (
                      <button
                        key={via}
                        type="button"
                        aria-pressed={a.via === via}
                        disabled={via === 'transfer' && !view.can.giveBackByTransfer}
                        onClick={() => answer(key, { via })}
                        className={cn(
                          'min-h-8 rounded-md px-3 text-sm font-medium disabled:opacity-50',
                          a.via === via
                            ? 'bg-primary-soft font-semibold text-primary'
                            : 'text-muted-foreground',
                        )}
                      >
                        {via === 'cash' ? s(t, 'viaCash') : s(t, 'viaTransfer', { bank })}
                      </button>
                    ))}
                  </div>
                  {a.via === 'transfer' && (
                    <TextBox
                      aria-label={s(t, 'sentReference')}
                      placeholder={s(t, 'sentReference')}
                      aria-invalid={asked === 'give_back_reference' ? true : undefined}
                      value={a.reference}
                      maxLength={40}
                      className="w-56"
                      onChange={(e) => answer(key, { reference: e.target.value })}
                    />
                  )}
                  <Note>{s(t, 'ownerOnly')}</Note>
                </div>
                {(asked === 'give_back' || asked === 'give_back_reference') && (
                  <span role="alert" className="text-xs font-medium text-bad">
                    {s(t, `blockers.${asked}`)}
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </TableBox>
  );
}

// ---- small helpers ----

function lineAmount(l: Draft['lines'][number], units: number): number | null {
  const q = qtyValue(l.qty);
  const p = moneyValue(l.price, units);
  return typeof q === 'number' && typeof p === 'number' ? Number(mulQty(qty(q), money(p))) : null;
}
const qtyChanged = (l: Draft['lines'][number]) => l.was !== null && qtyValue(l.qty) !== l.was.qty;
const priceChanged = (l: Draft['lines'][number], units: number) =>
  l.was !== null && moneyValue(l.price, units) !== l.was.unitPrice;
const lineChanged = (l: Draft['lines'][number], units: number) =>
  l.was === null || l.was.code !== l.code || qtyChanged(l) || priceChanged(l, units);

/** The server's refusal in the page's words. */
function refusalOf(t: TFunction, body: unknown): string {
  const b = body as { error?: string; permission?: string; problems?: string[] } | null;
  const error = b?.error ?? '';
  if (error === 'needs_permission')
    return s(t, 'refusals.needs_permission', {
      what: t(`correctBill.permissions.${b?.permission ?? ''}`, { defaultValue: b?.permission ?? '' }),
    });
  if (error === 'cannot_correct' && b?.problems?.length)
    return s(t, `problems.${b.problems[0]}`, { days: '', number: '' });
  const known = t(`correctBill.refusals.${error}`, { defaultValue: '' });
  return known === '' ? t('app.error') : known;
}
