import type { AccountingDocumentView, AccountingLookups, PartyHit } from '@erp/contracts';
import { formatMoney, PageHeader, Panel, StatusChip } from '@erp/ui';
import type { TFunction } from 'i18next';
import { Save, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { moneyValue } from '../catalog/data';
import { href } from '../router';
import {
  Button,
  DateInput,
  FIELD_LABEL,
  FormDialog,
  isMissing,
  loadState,
  notify,
  RecordWait,
  Select,
  Table,
  TableBody,
  TableBox,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TextInput,
  useDates,
  useLoad,
} from '../ui';
import {
  accountingRefusal,
  LineEffectHint,
  PartyPicker,
  placeName,
  problemText,
  useAccountingLookups,
} from './data';
import { deskWho, LIST_PAGE } from './lists';

// The money documents' forms and details (W1-19; ACC-04, ACC-05; D-108): a new receipt, expense or transfer in a
// dialog, posted when saved; a document's journal and its reversal. Each kind's list is its own page (W2-21, D-129,
// MoneyListScreens.tsx), which opens these. A desk record's details are read only: where, who, and its journal or why
// it isn't posted. W2-15 (D-127): the back office's own controls; problems at their field, results and other
// refusals as toasts (owner answer 6).

export type NewKind = 'receipt' | 'expense' | 'transfer';

/** The field each problem the API names is about, in a money dialog (owner answer 6: problems at their field). */
const FIELD_OF: Record<string, MoneyField> = {
  date_locked: 'date',
  date_in_future: 'date',
  amount_invalid: 'amount',
  charges_invalid: 'charges',
  customer_required: 'customer',
};
type MoneyField = 'customer' | 'amount' | 'charges' | 'date';

/**
 * A refusal's problems at their fields, when every one names a field; null when the refusal isn't about fields (a
 * toast then).
 */
function fieldProblems(t: TFunction, body: unknown): Partial<Record<MoneyField, string>> | null {
  const b = body as {
    error?: string;
    problems?: (string | { problem: string })[];
    lockDate?: string;
  } | null;
  const codes =
    b?.error === 'invalid' && b.problems?.length
      ? b.problems.map((p) => (typeof p === 'string' ? p : p.problem))
      : b?.error === 'date_locked' || b?.error === 'date_in_future'
        ? [b.error]
        : [];
  if (codes.length === 0 || !codes.every((c) => FIELD_OF[c])) return null;
  const at: Partial<Record<MoneyField, string>> = {};
  for (const c of codes)
    at[FIELD_OF[c]!] = b?.error === 'invalid' ? problemText(t, c) : accountingRefusal(t, b);
  return at;
}

/** A new receipt, expense or transfer: checked by the server and posted when saved (D-108). */
export function MoneyDialog({
  api,
  lookups,
  kind,
  onOpenChange,
  onDone,
}: {
  api: Api;
  lookups: AccountingLookups;
  kind: NewKind;
  onOpenChange: (open: boolean) => void;
  onDone: (number: string) => void;
}) {
  const { t } = useTranslation();
  const dates = useDates();
  const banks = lookups.banks;
  const categories = lookups.categories.filter((c) => c.active);
  const [customer, setCustomer] = useState<PartyHit | null>(null);
  const [bank, setBank] = useState(banks[0]?.id ?? '');
  const [category, setCategory] = useState(categories[0]?.id ?? '');
  const [from, setFrom] = useState<string>('safe');
  const [to, setTo] = useState<string>(banks[0]?.id ?? 'safe');
  const [amount, setAmount] = useState('');
  const [charges, setCharges] = useState('');
  const [chargesCategory, setChargesCategory] = useState(categories[0]?.id ?? '');
  const [date, setDate] = useState(lookups.today);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [problems, setProblems] = useState<Partial<Record<MoneyField, string>>>({});
  const [duplicate, setDuplicate] = useState(false);
  // Out of the safe below its balance in the books (D-160): asked once, then Save anyway sends it.
  const [safeShort, setSafeShort] = useState(false);
  const [busy, setBusy] = useState(false);
  const places = [{ id: 'safe', name: placeName(lookups, 'safe') }, ...banks];
  const clear = (k: MoneyField) => setProblems((p) => (p[k] ? { ...p, [k]: undefined } : p));
  const submit = async () => {
    // Every problem at once, at its field (owner answer 6).
    const wrong: typeof problems = {};
    const value = moneyValue(amount, lookups.money.minorUnits);
    if (typeof value !== 'number' || value <= 0) wrong.amount = t('accounting.problems.amount_invalid');
    const fee = charges.trim() === '' ? 0 : moneyValue(charges, lookups.money.minorUnits);
    if (typeof fee !== 'number' || fee < 0) wrong.charges = t('accounting.problems.charges_invalid');
    if (kind === 'receipt' && !customer) wrong.customer = t('accounting.problems.customer_required');
    // An emptied date is asked for, not sent (W2-29, D-141).
    if (!date) wrong.date = t('app.date.required');
    setProblems(wrong);
    if (Object.keys(wrong).length > 0 || typeof value !== 'number' || typeof fee !== 'number') return;
    const common = {
      amount: value,
      reference,
      note,
      allowDuplicate: duplicate,
    };
    const fromSafe = { allowSafeBelowZero: safeShort };
    const [url, body] =
      kind === 'receipt'
        ? [
            '/api/accounting/receipts',
            {
              ...common,
              customerId: customer!.id,
              // A bank, or the safe for cash taken at the office (W2-51, D-160); never the drawer.
              receivedInto: bank,
              receivedOn: date,
            },
          ]
        : kind === 'expense'
          ? [
              '/api/accounting/expenses',
              { ...common, ...fromSafe, categoryId: category, paidFrom: bank, paidOn: date },
            ]
          : [
              '/api/accounting/transfers',
              {
                ...common,
                ...fromSafe,
                from,
                to,
                charges: fee,
                chargesCategoryId: fee > 0 ? chargesCategory : null,
                movedOn: date,
              },
            ];
    setBusy(true);
    const r = await api('POST', url, body);
    setBusy(false);
    if (r.status === 201) return onDone((r.body as { number: string }).number);
    if (r.status === 409 && (r.body as { error?: string }).error === 'possible_duplicate') {
      // Not a field's problem: a toast, and the main button becomes Save anyway.
      setDuplicate(true);
      return notify.problem(t('accounting.problems.possible_duplicate'));
    }
    if (r.status === 409 && (r.body as { error?: string }).error === 'safe_below_zero') {
      setSafeShort(true);
      const balance = (r.body as { balance: number }).balance;
      return notify.problem(
        t('accounting.problems.safe_below_zero', {
          balance: formatMoney(balance, lookups.money),
          date: dates.date(date),
        }),
      );
    }
    const at = fieldProblems(t, r.body);
    if (at) setProblems(at);
    else notify.problem(accountingRefusal(t, r.body));
  };
  const options = (list: { id: string; name: string }[]) => list.map((b) => ({ value: b.id, label: b.name }));
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={t(`accounting.new.${kind}`)}
      description={t(`accounting.new.${kind}Help`)}
      actionLabel={duplicate || safeShort ? t('accounting.new.saveAnyway') : t('accounting.new.save')}
      actionIcon={Save}
      cancelLabel={t('accounting.cancel')}
      busy={busy}
      size="lg"
      errors={problems}
      onSubmit={() => void submit()}
    >
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        {kind === 'receipt' && (
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <span className={FIELD_LABEL}>{t('accounting.fields.customer')}</span>
            <PartyPicker
              api={api}
              label={t('accounting.fields.customer')}
              role="customer"
              picked={customer}
              error={problems.customer}
              onPick={(p) => {
                setCustomer(p);
                clear('customer');
              }}
            />
          </div>
        )}
        {kind === 'expense' && (
          <Select
            label={t('accounting.fields.category')}
            value={category}
            onValueChange={setCategory}
            options={options(categories)}
          />
        )}
        {kind !== 'transfer' && (
          <Select
            label={t(kind === 'receipt' ? 'accounting.fields.intoBank' : 'accounting.fields.paidFrom')}
            value={bank}
            onValueChange={(v) => {
              setBank(v);
              setSafeShort(false);
            }}
            options={options(places)}
          />
        )}
        {kind === 'transfer' && (
          <>
            <Select
              label={t('accounting.fields.from')}
              value={from}
              onValueChange={(v) => {
                setFrom(v);
                setSafeShort(false);
              }}
              options={options(places)}
            />
            <Select
              label={t('accounting.fields.to')}
              value={to}
              onValueChange={setTo}
              options={options(places)}
            />
          </>
        )}
        <TextInput
          label={t('accounting.fields.amount')}
          error={problems.amount}
          inputMode="decimal"
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value);
            setDuplicate(false);
            setSafeShort(false);
            clear('amount');
          }}
        />
        <DateInput
          label={t('accounting.fields.date')}
          error={problems.date}
          value={date}
          max={lookups.today}
          onChange={(v) => {
            setDate(v);
            setDuplicate(false);
            setSafeShort(false);
            clear('date');
          }}
        />
        {kind === 'transfer' && (
          <>
            <TextInput
              label={t('accounting.fields.charges')}
              error={problems.charges}
              inputMode="decimal"
              value={charges}
              onChange={(e) => {
                setCharges(e.target.value);
                clear('charges');
              }}
            />
            <Select
              label={t('accounting.fields.chargesCategory')}
              value={chargesCategory}
              onValueChange={setChargesCategory}
              options={options(categories)}
            />
          </>
        )}
        <TextInput
          label={t('accounting.fields.reference')}
          value={reference}
          onChange={(e) => setReference(e.target.value)}
        />
        <TextInput
          label={t('accounting.fields.note')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </FormDialog>
  );
}
export function DocumentScreen({ api, type, id }: { api: Api; type: string; id: string }) {
  const dates = useDates();
  const { t } = useTranslation();
  const lookupsLoad = useAccountingLookups(api);
  const lookups = lookupsLoad.data;
  const [version, setVersion] = useState(0);
  const [reversing, setReversing] = useState(false);
  const load = useLoad<AccountingDocumentView>(
    api,
    `/api/accounting/documents/${encodeURIComponent(type)}/${encodeURIComponent(id)}`,
    version,
  );
  const doc = load.data;
  // Loading (W2-44 part C, D-153): only an unknown document is "not found"; meanwhile the labels show with grey values,
  // and any other failure says so with Try again.
  if (isMissing(load.failure)) return <PageHeader title={t('accounting.document.notFound')} />;
  const state = loadState(lookupsLoad, load);
  if (state.failure || lookups === null || doc === null)
    return (
      <RecordWait
        state={state}
        kind={t(`accounting.types.${type}`, { defaultValue: t('accounting.document.one') })}
        what={t('accounting.document.what')}
        labels={['number', 'date', 'amount', 'description'].map((f) => t(`accounting.fields.${f}`))}
      />
    );
  const m = lookups.money;
  const page = LIST_PAGE[doc.list];
  const kind = doc.desk ? t(`accounting.deskKinds.${doc.desk.kind}`) : t(`accounting.types.${doc.type}`);
  return (
    <>
      <PageHeader
        eyebrow={
          <a href={page.href} className="underline-offset-4 hover:underline">
            {t(page.nav)}
          </a>
        }
        title={`${kind} ${doc.number ?? ''}`}
        help={
          doc.reverses ? t('accounting.money.reverses', { number: doc.reverses.number }) : doc.description
        }
        actions={
          doc.canReverse && (
            <Button variant="outline" icon={Undo2} onClick={() => setReversing(true)}>
              {t('accounting.document.reverse')}
            </Button>
          )
        }
      />
      <Panel className="grid grid-cols-1 gap-2 p-3.5 sm:grid-cols-4">
        <Fact label={t('accounting.fields.date')} value={doc.date} />
        <Fact label={t('accounting.fields.amount')} value={formatMoney(doc.amount, m)} />
        <Fact label={t('accounting.fields.reference')} value={doc.reference ?? '—'} />
        {doc.desk ? (
          <>
            <Fact label={t('accounting.document.recordedAt')} value={deskWho(t, doc.desk)} />
            <Fact label={t('accounting.document.atDesk')} value={dates.dateTime(doc.desk.at)} />
            {doc.desk.from && <Fact label={t('accounting.fields.from')} value={doc.desk.from} />}
            {doc.desk.to && <Fact label={t('accounting.fields.to')} value={doc.desk.to} />}
          </>
        ) : (
          <>
            {/* Where the money went (W2-58): an expense and a transfer already say it in their details. */}
            {doc.type === 'customer_receipt' && (
              <Fact label={t('accounting.fields.receivedInto')} value={doc.to ?? '—'} />
            )}
            {doc.type === 'supplier_payment' && (
              <Fact label={t('accounting.fields.paidFrom')} value={doc.from ?? '—'} />
            )}
            <Fact label={t('accounting.document.by')} value={doc.createdBy ?? '—'} />
          </>
        )}
        {doc.note && <Fact label={t('accounting.fields.note')} value={doc.note} />}
        {doc.status === 'not_posted' && (
          <div className="sm:col-span-2">
            <span className={FIELD_LABEL}>{t('accounting.fields.status')}</span>
            <p className="m-0 flex flex-wrap items-center gap-2">
              <StatusChip tone="bad">{t('accounting.status.not_posted')}</StatusChip>
              <span>
                {doc.exception
                  ? t('accounting.document.notPostedBecause', {
                      reason: t(`reports.exc.kinds.${doc.exception.kind}`, {
                        defaultValue: doc.exception.kind,
                      }),
                    })
                  : t('accounting.document.notPostedYet')}
              </span>
              <a href={href.exceptions} className="underline-offset-4 hover:underline">
                {t('accounting.lists.seeExceptions')}
              </a>
            </p>
          </div>
        )}
        {doc.reversedBy && (
          <div>
            <span className={FIELD_LABEL}>{t('accounting.fields.status')}</span>
            <p className="m-0">
              <a
                href={href.accountingDocument('journal_voucher', doc.reversedBy.id)}
                className="font-mono font-semibold underline-offset-4 hover:underline"
              >
                {t('accounting.status.reversed', { number: doc.reversedBy.number })}
              </a>
            </p>
          </div>
        )}
        {doc.reverses && (
          <div>
            <span className={FIELD_LABEL}>{t('accounting.document.reversesLabel')}</span>
            <p className="m-0">
              <a
                href={href.accountingDocument(doc.reverses.type, doc.reverses.id)}
                className="font-mono font-semibold underline-offset-4 hover:underline"
              >
                {doc.reverses.number}
              </a>
            </p>
          </div>
        )}
      </Panel>
      {doc.journal.lines.length > 0 && (
        <TableBox title={t('accounting.document.journal', { number: doc.journal.number ?? '' })}>
          <Table aria-label={t('accounting.document.journal', { number: doc.journal.number ?? '' })}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('accounting.fields.account')}</TableHead>
                <TableHead>{t('accounting.fields.party')}</TableHead>
                <TableHead className="text-end">{t('accounting.fields.debit')}</TableHead>
                <TableHead className="text-end">{t('accounting.fields.credit')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {doc.journal.lines.map((l, i) => (
                <TableRow key={i}>
                  <TableCell>
                    <a href={href.ledger(l.accountId)} className="underline-offset-4 hover:underline">
                      <span className="font-mono">{l.accountCode}</span> {l.accountName}
                    </a>
                    <LineEffectHint
                      lookups={lookups}
                      accountId={l.accountId}
                      partyName={l.partyName}
                      debit={l.debit}
                      credit={l.credit}
                    />
                  </TableCell>
                  <TableCell>{l.partyName ?? ''}</TableCell>
                  <TableCell className="text-end tabular-nums">
                    {l.debit ? formatMoney(l.debit, m) : ''}
                  </TableCell>
                  <TableCell className="text-end tabular-nums">
                    {l.credit ? formatMoney(l.credit, m) : ''}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableBox>
      )}
      {reversing && (
        <ReverseDialog
          api={api}
          lookups={lookups}
          doc={doc}
          onOpenChange={setReversing}
          onDone={() => {
            setReversing(false);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span className={FIELD_LABEL}>{label}</span>
      <p className="m-0">{value}</p>
    </div>
  );
}

function ReverseDialog({
  api,
  lookups,
  doc,
  onOpenChange,
  onDone,
}: {
  api: Api;
  lookups: AccountingLookups;
  doc: AccountingDocumentView;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [date, setDate] = useState(lookups.today);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    // An emptied date is asked for, not sent (W2-29, D-141).
    if (!date) return setError(t('app.date.required'));
    setBusy(true);
    const r = await api('POST', '/api/accounting/reverse', { type: doc.type, id: doc.id, date });
    setBusy(false);
    if (r.status === 201) {
      // W2-26 (D-138): every save says so, naming the voucher that reverses it.
      const by = (r.body as { number: string }).number;
      notify.done(t('accounting.document.reversed', { number: doc.number, by }));
      return onDone();
    }
    // A date problem shows at the date; anything else is a toast (owner answer 6).
    const at = fieldProblems(t, r.body);
    if (at?.date) setError(at.date);
    else notify.problem(accountingRefusal(t, r.body));
  };
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={t('accounting.document.reverseTitle', { number: doc.number ?? '' })}
      description={t('accounting.document.reverseHelp')}
      actionLabel={t('accounting.document.reverse')}
      actionIcon={Undo2}
      cancelLabel={t('accounting.cancel')}
      busy={busy}
      size="sm"
      errors={{ date: error }}
      onSubmit={() => void submit()}
    >
      <DateInput
        label={t('accounting.fields.date')}
        error={error}
        value={date}
        min={doc.date}
        max={lookups.today}
        onChange={(v) => {
          setDate(v);
          setError(undefined);
        }}
      />
    </FormDialog>
  );
}
