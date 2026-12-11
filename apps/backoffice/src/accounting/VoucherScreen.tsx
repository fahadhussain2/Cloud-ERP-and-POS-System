import type { AccountingLookups, VoucherView } from '@erp/contracts';
import { isEmptyDraft } from '@erp/domain';
import {
  formatMoney,
  PageHeader,
  Panel,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@erp/ui';
import { Plus, Save, Send, Trash2 } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { moneyText, moneyValue } from '../catalog/data';
import { href, navigate } from '../router';
import {
  Button,
  DateInput,
  IconButton,
  isMissing,
  loadState,
  notify,
  RecordWait,
  TextBox,
  TextInput,
  useLoad,
} from '../ui';
import {
  accountingRefusal,
  AccountSelect,
  LineEffectHint,
  PartyPicker,
  problemText,
  useAccountingLookups,
  voucherAccounts,
} from './data';

// A journal voucher (ACC-05, W1-19, D-108): a draft the accountant saves and finishes later, then posts once. The
// server checks it with the same rules (`checkJournalVoucher`); a posted one opens in the document view, where it can
// be reversed.

interface Line {
  accountId: string | null;
  party: { id: string; name: string } | null;
  debit: string;
  credit: string;
  memo: string;
}

const blank = (): Line => ({ accountId: null, party: null, debit: '', credit: '', memo: '' });

/** A saved voucher's lines as the form edits them. */
const linesOf = (v: VoucherView, units: number): Line[] =>
  v.lines.map((l) => ({
    accountId: l.accountId,
    party: l.partyId ? { id: l.partyId, name: l.partyName ?? '' } : null,
    debit: l.debit ? moneyText(l.debit, units) : '',
    credit: l.credit ? moneyText(l.credit, units) : '',
    memo: l.memo ?? '',
  }));

export function VoucherScreen({ api, id }: { api: Api; id: string }) {
  const { t } = useTranslation();
  const lookupsLoad = useAccountingLookups(api);
  const lookups = lookupsLoad.data;
  const isNew = id === 'new';
  const load = useLoad<VoucherView>(api, isNew ? null : `/api/accounting/vouchers/${encodeURIComponent(id)}`);
  const saved = load.data;
  // A posted voucher opens in the document view, where it can be reversed.
  const posted = saved?.status === 'posted' ? saved.id : null;
  useEffect(() => {
    if (posted !== null) navigate(href.accountingDocument('journal_voucher', posted));
  }, [posted]);
  // Loading (W2-44 part C, D-153): only an unknown voucher is "not found"; meanwhile the labels show with grey values,
  // and any other failure says so with Try again.
  if (isMissing(load.failure)) return <PageHeader title={t('accounting.document.notFound')} />;
  const state = isNew ? loadState(lookupsLoad) : loadState(lookupsLoad, load);
  if (state.failure || lookups === null || (!isNew && saved === null) || posted !== null)
    return (
      <RecordWait
        state={state}
        kind={t('accounting.types.journal_voucher')}
        what={t('accounting.voucher.what')}
        labels={[
          t('accounting.fields.date'),
          t('accounting.voucher.narration'),
          t('accounting.voucher.lines'),
        ]}
      />
    );
  return <VoucherForm api={api} lookups={lookups} saved={isNew ? null : saved} />;
}

function VoucherForm({
  api,
  lookups,
  saved,
}: {
  api: Api;
  lookups: AccountingLookups;
  saved: VoucherView | null;
}) {
  const { t } = useTranslation();
  const units = lookups.money.minorUnits;
  const [view, setView] = useState<VoucherView | null>(saved);
  // Null until the date is set: a new voucher starts on the shop's business date. Emptied, it stays empty and Save asks
  // for it (W2-29, D-141, owner 2026-12-05): a document's date is never filled in silently.
  const [date, setDate] = useState<string | null>(saved?.date ?? null);
  const dateId = useId();
  const [narration, setNarration] = useState(saved?.narration ?? '');
  const [lines, setLines] = useState<Line[]>(saved ? linesOf(saved, units) : [blank(), blank()]);
  const [busy, setBusy] = useState(false);

  const show = (v: VoucherView) => {
    setView(v);
    setDate(v.date);
    setNarration(v.narration ?? '');
    setLines(linesOf(v, units));
  };
  const day = date ?? lookups.today;
  const accounts = voucherAccounts(lookups.accounts);
  const role = (accountId: string | null) => lookups.accounts.find((a) => a.id === accountId)?.role ?? null;

  const amounts = lines.map((l) => ({
    debit: moneyValue(l.debit, units),
    credit: moneyValue(l.credit, units),
  }));
  const debit = amounts.reduce((s, a) => s + (typeof a.debit === 'number' ? a.debit : 0), 0);
  const credit = amounts.reduce((s, a) => s + (typeof a.credit === 'number' ? a.credit : 0), 0);

  const draft = () => ({
    date: day,
    narration,
    lines: lines.map((l, i) => ({
      accountId: l.accountId,
      partyId: l.party?.id ?? null,
      debit: typeof amounts[i]!.debit === 'number' ? amounts[i]!.debit : 0,
      credit: typeof amounts[i]!.credit === 'number' ? amounts[i]!.credit : 0,
      memo: l.memo,
    })),
  });
  /** Saves the draft and returns it as the server checked it. A new one opens at its own address, unless it posts next. */
  const save = async (posting = false): Promise<VoucherView | null> => {
    if (!day) {
      document.getElementById(dateId)?.focus();
      return null;
    }
    if (amounts.some((a) => a.debit === undefined || a.credit === undefined)) {
      notify.problem(t('accounting.problems.amount_invalid'));
      return null;
    }
    // Nothing on any line is nothing to keep (owner's review of W1-19); the server refuses it too.
    if (isEmptyDraft(draft().lines)) {
      notify.problem(t('accounting.errors.empty_draft'));
      return null;
    }
    setBusy(true);
    const r =
      view === null
        ? await api('POST', '/api/accounting/vouchers', draft())
        : await api('PUT', `/api/accounting/vouchers/${encodeURIComponent(view.id)}`, {
            ...draft(),
            rowVersion: view.rowVersion,
          });
    setBusy(false);
    if (r.status === 201) {
      const made = (r.body as { id: string }).id;
      if (!posting) {
        // W2-26 (D-138): every save says so; a toast outlives the move to the draft's own address.
        notify.done(t('accounting.voucher.saved'));
        navigate(href.voucher(made));
        return null;
      }
      const v = await api('GET', `/api/accounting/vouchers/${encodeURIComponent(made)}`);
      if (v.status === 200) return v.body as VoucherView;
      navigate(href.voucher(made));
      return null;
    }
    if (r.status === 200) {
      show(r.body as VoucherView);
      if (!posting) notify.done(t('accounting.voucher.saved'));
      return r.body as VoucherView;
    }
    notify.problem(accountingRefusal(t, r.body));
    return null;
  };
  const post = async () => {
    const saved = await save(true);
    if (!saved) return;
    // A new draft that can't post yet opens at its own address, with what stops it.
    if (saved.check.problems.length > 0) return view === null ? navigate(href.voucher(saved.id)) : undefined;
    setBusy(true);
    const r = await api('POST', `/api/accounting/vouchers/${encodeURIComponent(saved.id)}/post`, {
      rowVersion: saved.rowVersion,
    });
    setBusy(false);
    if (r.status === 200) {
      notify.done(t('accounting.voucher.posted', { number: (r.body as { number: string }).number }));
      return navigate(href.accountingDocument('journal_voucher', saved.id));
    }
    notify.problem(accountingRefusal(t, r.body));
  };
  const remove = async () => {
    if (!view) return;
    setBusy(true);
    const r = await api(
      'DELETE',
      `/api/accounting/vouchers/${encodeURIComponent(view.id)}?rowVersion=${encodeURIComponent(view.rowVersion)}`,
    );
    setBusy(false);
    if (r.status === 200) {
      notify.done(t('accounting.voucher.deleted'));
      return navigate(href.vouchers);
    }
    notify.problem(accountingRefusal(t, r.body));
  };
  const set = (i: number, patch: Partial<Line>) =>
    setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <>
      <PageHeader
        eyebrow={
          <a href={href.vouchers} className="underline-offset-4 hover:underline">
            {t('nav.vouchers')}
          </a>
        }
        title={view === null ? t('accounting.voucher.new') : t('accounting.voucher.draftTitle')}
        help={t('accounting.voucher.help')}
        actions={
          lookups.can.journal && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" icon={Save} disabled={busy} onClick={() => void save()}>
                {t('accounting.voucher.save')}
              </Button>
              <Button
                icon={Send}
                disabled={busy || debit !== credit || debit === 0}
                onClick={() => void post()}
              >
                {t('accounting.voucher.post')}
              </Button>
              {view && (
                <Button
                  variant="ghost"
                  icon={Trash2}
                  className="text-bad"
                  disabled={busy}
                  onClick={() => void remove()}
                >
                  {t('accounting.voucher.delete')}
                </Button>
              )}
            </div>
          )
        }
      />
      <Panel className="grid grid-cols-1 gap-3.5 p-3.5 sm:grid-cols-[12rem_1fr]">
        <DateInput
          id={dateId}
          label={t('accounting.fields.date')}
          value={day}
          error={day ? undefined : t('app.date.required')}
          max={lookups.today}
          onChange={(v) => setDate(v)}
        />
        <TextInput
          label={t('accounting.voucher.narration')}
          value={narration}
          onChange={(e) => setNarration(e.target.value)}
        />
      </Panel>
      <Panel className="overflow-x-auto px-1.5 pb-2.5">
        <Table aria-label={t('accounting.voucher.lines')}>
          <TableHeader>
            <TableRow>
              <TableHead className="w-80">{t('accounting.fields.account')}</TableHead>
              <TableHead>{t('accounting.fields.party')}</TableHead>
              <TableHead className="w-36 text-end">{t('accounting.fields.debit')}</TableHead>
              <TableHead className="w-36 text-end">{t('accounting.fields.credit')}</TableHead>
              <TableHead>{t('accounting.voucher.memo')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((l, i) => {
              const r = role(l.accountId);
              const partyRole = r === 'AR_CONTROL' ? 'customer' : r === 'AP_CONTROL' ? 'supplier' : null;
              return (
                <TableRow key={i}>
                  <TableCell>
                    <AccountSelect
                      hideLabel
                      label={t('accounting.voucher.accountOf', { row: i + 1 })}
                      accounts={accounts}
                      value={l.accountId}
                      onChange={(accountId) => set(i, { accountId, party: null })}
                    />
                    <LineEffectHint
                      lookups={lookups}
                      accountId={l.accountId}
                      partyName={l.party?.name ?? null}
                      debit={amounts[i]!.debit ?? 0}
                      credit={amounts[i]!.credit ?? 0}
                    />
                  </TableCell>
                  <TableCell>
                    {partyRole && (
                      <PartyPicker
                        api={api}
                        label={t('accounting.voucher.partyOf', { row: i + 1 })}
                        role={partyRole}
                        picked={l.party}
                        onPick={(p) => set(i, { party: p ? { id: p.id, name: p.name } : null })}
                      />
                    )}
                  </TableCell>
                  <TableCell>
                    <TextBox
                      aria-label={t('accounting.voucher.debitOf', { row: i + 1 })}
                      inputMode="decimal"
                      className="text-end"
                      value={l.debit}
                      onChange={(e) => set(i, { debit: e.target.value })}
                    />
                  </TableCell>
                  <TableCell>
                    <TextBox
                      aria-label={t('accounting.voucher.creditOf', { row: i + 1 })}
                      inputMode="decimal"
                      className="text-end"
                      value={l.credit}
                      onChange={(e) => set(i, { credit: e.target.value })}
                    />
                  </TableCell>
                  <TableCell>
                    <TextBox
                      aria-label={t('accounting.voucher.memoOf', { row: i + 1 })}
                      value={l.memo}
                      onChange={(e) => set(i, { memo: e.target.value })}
                    />
                  </TableCell>
                  <TableCell>
                    {lines.length > 2 && (
                      <IconButton
                        icon={Trash2}
                        tone="danger"
                        label={t('accounting.voucher.removeLine', { row: i + 1 })}
                        onClick={() => setLines(lines.filter((_, j) => j !== i))}
                      />
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
            <TableRow>
              <TableCell colSpan={2}>
                <Button size="sm" variant="outline" icon={Plus} onClick={() => setLines([...lines, blank()])}>
                  {t('accounting.voucher.addLine')}
                </Button>
              </TableCell>
              <TableCell className="text-end font-semibold tabular-nums">
                {formatMoney(debit, lookups.money)}
              </TableCell>
              <TableCell className="text-end font-semibold tabular-nums">
                {formatMoney(credit, lookups.money)}
              </TableCell>
              <TableCell colSpan={2} role="status">
                {debit !== credit
                  ? t('accounting.voucher.difference', {
                      amount: formatMoney(Math.abs(debit - credit), lookups.money),
                    })
                  : ''}
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </Panel>
      {view && view.check.problems.length > 0 && <Problems lookups={lookups} view={view} />}
    </>
  );
}

function Problems({ view }: { lookups: AccountingLookups; view: VoucherView }) {
  const { t } = useTranslation();
  return (
    <ul className="m-0 list-disc ps-5 text-sm text-destructive" aria-label={t('accounting.voucher.problems')}>
      {view.check.problems.map((p, i) => (
        <li key={i}>{problemText(t, p.problem, p.row)}</li>
      ))}
    </ul>
  );
}
