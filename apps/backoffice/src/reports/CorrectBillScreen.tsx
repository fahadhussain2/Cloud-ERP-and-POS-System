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
import { Alert, AlertDescription, cn, formatMoney, PageHeader, Panel, StatusChip } from '@erp/ui';
import type { TFunction } from 'i18next';
import { Check, Plus, Trash2, Undo2, UserX } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { moneyValue, qtyText, qtyValue } from '../catalog/data';
import { ItemPicker } from '../purchasing/ItemPicker';
import { href } from '../router';
import {
  ActionBar,
  Button,
  FIELD_LABEL,
  IconButton,
  notify,
  RecordWait,
  Select,
  TextBox,
  TextInput,
  useDates,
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
  const money = (minor: number) => formatMoney(minor, view.money);
  const b = view.bill;

  const submit = async () => {
    if (worked.request === null) return;
    setBusy(true);
    const res = await api('POST', `/api/sales/bills/${b.id}/correct`, worked.request);
    setBusy(false);
    if (res.status !== 201) return notify.problem(refusalOf(t, res.body));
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
        help={s(t, 'help')}
      />
      <CustomerPanel api={api} view={view} draft={draft} setDraft={setDraft} />
      <LinesPanel api={api} view={view} draft={draft} setDraft={setDraft} worked={worked} />
      {(view.lookups.fitters.length > 0 || draft.labour.length > 0) && (
        <LabourPanel view={view} draft={draft} setDraft={setDraft} worked={worked} />
      )}
      <PaymentPanel view={view} draft={draft} setDraft={setDraft} worked={worked} />
      <Panel title={s(t, 'why')} className="flex flex-col gap-3 px-0 pb-3.5 [&>*:not(h2)]:mx-3.5">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Select
            label={s(t, 'reason')}
            value={draft.reason}
            placeholder={s(t, 'reasonPick')}
            onValueChange={(v) => setDraft((d) => ({ ...d, reason: v as CorrectionReason }))}
            options={CORRECTION_REASONS.map((r) => ({ value: r, label: s(t, `reasons.${r}`) }))}
          />
          <TextInput
            label={draft.reason === 'other' ? s(t, 'note') : s(t, 'noteOptional')}
            value={draft.note}
            maxLength={200}
            onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))}
          />
        </div>
      </Panel>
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
          <span>
            <span className="text-muted-foreground">{s(t, 'atDesk')}</span>{' '}
            <DeskWords cashDue={worked.cashDue} money={money} strong />
          </span>
        </span>
        <span className="flex flex-col items-end gap-0.5">
          <Button
            icon={Check}
            busy={busy}
            disabled={worked.request === null || busy}
            onClick={() => void submit()}
          >
            {s(t, 'save')}
          </Button>
          {worked.blocker !== null && (
            <span role="status" className="text-[12.5px] text-muted-foreground">
              {s(t, `blockers.${worked.blocker}`)}
            </span>
          )}
        </span>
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

function LinesPanel({ api, view, draft, setDraft, worked }: PanelProps & { api: Api; worked: Worked }) {
  const { t } = useTranslation();
  const money = (minor: number) => formatMoney(minor, view.money);
  const units = view.money.minorUnits;
  const head = 'px-2 py-2 text-[12.5px] font-semibold text-muted-foreground';
  const set = (key: string, change: Partial<Draft['lines'][number]>) =>
    setDraft((d) => ({ ...d, lines: d.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) }));
  const changedCount = draft.lines.filter((l) => lineChanged(l, units)).length;
  return (
    <Panel
      title={s(t, 'lines')}
      aria-label={s(t, 'lines')}
      className="flex flex-col gap-2 px-0 pb-3.5 [&>*:not(h2)]:mx-3.5"
    >
      <p className="m-0 text-[12.5px] text-muted-foreground">
        {s(t, 'linesCount', { count: draft.lines.length, changed: changedCount })}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className={cn(head, 'w-8 text-start')}>#</th>
              <th className={cn(head, 'text-start')}>{s(t, 'col.item')}</th>
              <th className={cn(head, 'w-32 text-end')}>{s(t, 'col.qty')}</th>
              <th className={cn(head, 'w-36 text-end')}>{s(t, 'col.rate')}</th>
              <th className={cn(head, 'w-32 text-end')}>{s(t, 'col.amount')}</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {draft.lines.map((l, i) => {
              const q = worked.fields[`${l.key}:qty`];
              const p = worked.fields[`${l.key}:price`];
              const amount = lineAmount(l, units);
              const changed = lineChanged(l, units);
              return (
                <tr
                  key={l.key}
                  className={cn('border-b border-line align-top', changed && 'bg-primary-soft/40')}
                >
                  <td className="px-2 py-2.5 text-muted-foreground">{i + 1}</td>
                  <td className="px-2 py-1.5">
                    <div className="flex flex-col gap-1">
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
                      {l.was && l.was.code !== l.code && (
                        <Note>{s(t, 'wasItem', { code: l.was.code, name: l.was.name })}</Note>
                      )}
                      {changed && (
                        <span className="text-[11px] font-bold tracking-[.06em] text-primary uppercase">
                          {l.was ? s(t, 'changed') : s(t, 'new')}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-1.5">
                    <div className="flex flex-col items-end gap-1">
                      <TextBox
                        aria-label={s(t, 'qtyOf', { no: i + 1 })}
                        aria-invalid={q ? true : undefined}
                        inputMode="decimal"
                        className="text-end"
                        value={l.qty}
                        onChange={(e) => set(l.key, { qty: e.target.value })}
                      />
                      {q ? (
                        <Note bad>{s(t, `blockers.${q}`)}</Note>
                      ) : (
                        l.was && qtyChanged(l) && <Note>{s(t, 'was', { value: qtyText(l.was.qty) })}</Note>
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-1.5">
                    <div className="flex flex-col items-end gap-1">
                      <TextBox
                        aria-label={s(t, 'rateOf', { no: i + 1 })}
                        aria-invalid={p ? true : undefined}
                        inputMode="decimal"
                        className="text-end"
                        value={l.price}
                        onChange={(e) => set(l.key, { price: e.target.value, bargained: true })}
                      />
                      {p ? (
                        <Note bad>{s(t, `blockers.${p}`)}</Note>
                      ) : l.was && priceChanged(l, units) ? (
                        <Note>{s(t, 'was', { value: money(l.was.unitPrice) })}</Note>
                      ) : (
                        l.was &&
                        draft.customer?.id !== view.bill.customer?.id &&
                        l.bargained && <Note>{s(t, 'bargainedKept')}</Note>
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-2.5 text-end tabular-nums">
                    {amount === null ? '' : money(amount)}
                  </td>
                  <td className="px-1 py-1.5">
                    <IconButton
                      icon={Trash2}
                      tone="bad"
                      label={s(t, 'removeLine', { no: i + 1 })}
                      onClick={() =>
                        setDraft((d) => ({ ...d, lines: d.lines.filter((x) => x.key !== l.key) }))
                      }
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3">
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
        <Note>{s(t, 'pricesRule')}</Note>
      </div>
    </Panel>
  );
}

function LabourPanel({ view, draft, setDraft, worked }: PanelProps & { worked: Worked }) {
  const { t } = useTranslation();
  const money = (minor: number) => formatMoney(minor, view.money);
  const set = (key: string, change: Partial<Draft['labour'][number]>) =>
    setDraft((d) => ({ ...d, labour: d.labour.map((l) => (l.key === key ? { ...l, ...change } : l)) }));
  return (
    <Panel
      title={s(t, 'labour')}
      aria-label={s(t, 'labour')}
      className="flex flex-col gap-2 px-0 pb-3.5 [&>*:not(h2)]:mx-3.5"
    >
      {draft.labour.map((l, i) => {
        const problem = worked.fields[`${l.key}:amount`] ?? worked.fields[`${l.key}:fitter`];
        return (
          <div key={l.key} className="flex flex-wrap items-start gap-3">
            <Select
              aria-label={s(t, 'fitterOf', { no: i + 1 })}
              value={l.fitterId}
              placeholder={s(t, 'fitterPick')}
              onValueChange={(v) => set(l.key, { fitterId: v })}
              options={view.lookups.fitters.map((f) => ({ value: f.id, label: `${f.name} (${f.code})` }))}
              wrapperClassName="w-64"
            />
            <div className="flex w-40 flex-col items-end gap-1">
              <TextBox
                aria-label={s(t, 'labourAmountOf', { no: i + 1 })}
                inputMode="decimal"
                className="text-end"
                value={l.amount}
                onChange={(e) => set(l.key, { amount: e.target.value })}
              />
              {problem ? (
                <Note bad>{s(t, `blockers.${problem}`)}</Note>
              ) : (
                l.was !== null && <Note>{s(t, 'was', { value: money(l.was) })}</Note>
              )}
            </div>
            <IconButton
              icon={Trash2}
              tone="bad"
              label={s(t, 'removeLabour', { no: i + 1 })}
              onClick={() => setDraft((d) => ({ ...d, labour: d.labour.filter((x) => x.key !== l.key) }))}
            />
          </div>
        );
      })}
      <div>
        <Button
          variant="outline"
          icon={Plus}
          onClick={() =>
            setDraft((d) => ({
              ...d,
              labour: [...d.labour, { key: newKey('f'), fitterId: '', amount: '', was: null }],
            }))
          }
        >
          {s(t, 'addLabour')}
        </Button>
      </div>
      {view.bill.labour.length > 0 && <Note>{s(t, 'labourNote')}</Note>}
    </Panel>
  );
}

function PaymentPanel({ view, draft, setDraft, worked }: PanelProps & { worked: Worked }) {
  const { t } = useTranslation();
  const dates = useDates();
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
  const head = 'px-2 py-2 text-[12.5px] font-semibold text-muted-foreground';
  const atDesk = view.bill.handoverAt;
  return (
    <Panel
      title={s(t, 'payment')}
      aria-label={s(t, 'payment')}
      className="flex flex-col gap-2 px-0 pb-3.5 [&>*:not(h2)]:mx-3.5"
    >
      <p className="m-0 text-[12.5px] text-muted-foreground">
        {s(t, 'paymentHelp')}{' '}
        <strong className="text-ink">
          {s(t, 'covered', { total: money(worked.total), covered: money(worked.covered) })}
        </strong>
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className={cn(head, 'w-44 text-start')}>{s(t, 'col.method')}</th>
              <th className={cn(head, 'w-44 text-start')}>{s(t, 'col.bank')}</th>
              <th className={cn(head, 'w-40 text-start')}>{s(t, 'col.reference')}</th>
              <th className={cn(head, 'w-36 text-end')}>{s(t, 'col.amount')}</th>
              <th className={cn(head, 'text-start')}>{s(t, 'col.status')}</th>
              <th className="w-16" />
            </tr>
          </thead>
          <tbody>
            {draft.payments.map((p, i) => {
              const m = methodOf(p.method);
              const problem =
                worked.fields[`${p.key}:amount`] ??
                worked.fields[`${p.key}:reference`] ??
                worked.fields[`${p.key}:bank`];
              return (
                <tr
                  key={p.key}
                  className={cn(
                    'border-b border-line align-top',
                    p.removed && 'bg-bad-soft/60 [&_button]:line-through [&_input]:line-through',
                  )}
                >
                  <td className="px-2 py-1.5">
                    <Select
                      aria-label={s(t, 'methodOf', { no: i + 1 })}
                      value={p.method}
                      disabled={p.removed}
                      onValueChange={(v) =>
                        set(p.key, { method: v as PaymentMethodCode, bankAccountId: null })
                      }
                      options={methods.map((x) => ({ value: x.code, label: x.name }))}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    {m && m.banks.length > 1 ? (
                      <Select
                        aria-label={s(t, 'bankOf', { no: i + 1 })}
                        value={p.bankAccountId ?? ''}
                        placeholder={s(t, 'bankPick')}
                        disabled={p.removed}
                        onValueChange={(v) => set(p.key, { bankAccountId: v })}
                        options={m.banks.map((b) => ({ value: b.id, label: b.name }))}
                      />
                    ) : (
                      <span className="block py-2 text-muted-foreground">
                        {m && m.banks.length === 1 ? m.banks[0]!.name : '—'}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1.5">
                    {m && m.code !== 'cash' && m.code !== 'on_account' ? (
                      <TextBox
                        aria-label={s(t, 'referenceOf', { no: i + 1 })}
                        value={p.reference}
                        maxLength={40}
                        disabled={p.removed}
                        onChange={(e) => set(p.key, { reference: e.target.value })}
                      />
                    ) : (
                      <span className="block py-2 text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-2 py-1.5">
                    <TextBox
                      aria-label={s(t, 'amountOf', { no: i + 1 })}
                      inputMode="decimal"
                      className="text-end"
                      value={p.amount}
                      disabled={p.removed}
                      onChange={(e) => set(p.key, { amount: e.target.value })}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <div className="flex flex-col gap-0.5">
                      {p.removed ? (
                        <>
                          <span className="font-semibold text-bad">{s(t, 'removed')}</span>
                          {m && m.code !== 'cash' && m.code !== 'on_account' && (
                            <Note>{s(t, 'answerBelow')}</Note>
                          )}
                        </>
                      ) : problem ? (
                        <Note bad>{s(t, `blockers.${problem}`)}</Note>
                      ) : (
                        <>
                          {p.was !== null && <Note>{s(t, 'was', { value: money(p.was) })}</Note>}
                          {p.method === 'cash' && p.was !== null && atDesk !== null && (
                            <span className="w-fit rounded-full bg-ok-soft px-2 text-[12px] font-semibold text-ok">
                              {s(t, 'atDeskSince', { amount: money(worked.oldCash), at: dates.time(atDesk) })}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                  <td className="px-1 py-1.5 text-end">
                    {p.removed ? (
                      <Button variant="ghost" icon={Undo2} onClick={() => set(p.key, { removed: false })}>
                        {s(t, 'undo')}
                      </Button>
                    ) : (
                      <IconButton
                        icon={Trash2}
                        tone="bad"
                        label={s(t, 'removePayment', { no: i + 1 })}
                        onClick={() =>
                          p.was === null
                            ? setDraft((d) => ({ ...d, payments: d.payments.filter((x) => x.key !== p.key) }))
                            : set(p.key, { removed: true })
                        }
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div>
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
        return (
          <div key={key} className="flex flex-col gap-2">
            <div
              role="group"
              aria-label={s(t, 'question', { bank, amount: money(q.amount) })}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warn bg-warn-soft px-3.5 py-3"
            >
              <div className="flex flex-col gap-0.5">
                <strong>
                  {s(t, ref ? 'questionRef' : 'question', { bank, amount: money(q.amount), ref: ref ?? '' })}
                </strong>
                <span className="text-[12.5px] text-muted-foreground">{s(t, 'questionHelp')}</span>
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
                className="flex flex-col gap-2 rounded-lg border border-line bg-surface-2 px-3.5 py-3"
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
                      value={a.reference}
                      maxLength={40}
                      className="w-56"
                      onChange={(e) => answer(key, { reference: e.target.value })}
                    />
                  )}
                  <Note>{s(t, 'ownerOnly')}</Note>
                </div>
              </div>
            )}
          </div>
        );
      })}

      {worked.cashDue !== null && !worked.changes?.unchanged && (
        <div
          role="note"
          className={cn(
            'flex flex-wrap items-center justify-between gap-3 rounded-lg px-3.5 py-3',
            worked.cashDue > 0 ? 'bg-ok-soft' : worked.cashDue < 0 ? 'bg-warn-soft' : 'bg-surface-2',
          )}
        >
          <span className="max-w-[70ch] text-sm">
            {s(t, worked.cashDue > 0 ? 'collectNote' : worked.cashDue < 0 ? 'giveBackNote' : 'nothingNote', {
              amount: money(Math.abs(worked.cashDue)),
            })}
          </span>
          <span className="flex flex-col items-end">
            <span className={cn(FIELD_LABEL, 'text-[11.5px] tracking-[.06em] uppercase')}>
              {s(
                t,
                worked.cashDue > 0
                  ? 'collectTitle'
                  : worked.cashDue < 0
                    ? 'giveBackTitleDesk'
                    : 'nothingTitle',
              )}
            </span>
            {worked.cashDue !== 0 && (
              <strong className="font-display text-[26px] tabular-nums">
                {s(t, 'cashAmount', { amount: money(Math.abs(worked.cashDue)) })}
              </strong>
            )}
          </span>
        </div>
      )}
    </Panel>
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
