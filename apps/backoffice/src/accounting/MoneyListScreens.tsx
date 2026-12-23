import type { AccountingDocumentType, AccountingLookups, MoneyListRow, MoneyListView } from '@erp/contracts';
import { StatusChip } from '@erp/ui';
import type { TFunction } from 'i18next';
import { Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { PayDialog } from '../purchasing/SuppliersScreen';
import { usePurchasingLookups } from '../purchasing/data';
import { apiQuery, current, only, useFilters, type Filters } from '../reports/frame/filters';
import {
  ChoiceFilter,
  ListTable,
  moneyText,
  PeriodFilter,
  periodOf,
  periodQuery,
  periodWords,
  ReportPage,
  useReport,
  type ListColumn,
  type PeriodValue,
  columnsOf,
} from '../reports/frame/ReportFrame';
import { href, navigate } from '../router';
import { Button, notify } from '../ui';
import { useAccountingLookups } from './data';
import { LIST_PAGE, sourceText } from './lists';
import { MoneyDialog, type NewKind } from './MoneyScreen';

// The money documents' own pages (W2-21 plan, D-129): customer payments (under Sales), supplier payments (under
// Purchasing), expenses, transfers and journal vouchers (under Accounting). Each is on the report frame (D-116): this
// month unless asked, up to 92 days, searched on the server, CSV and print, the filters in the address. Each lists the
// cash desk's records of its kind next to the back office's, marked with the branch, the desk and the cashier, read
// only; *From* shows one or the other. Each page's New button is at the top right, for whoever may record one.

const QUERY = ['preset', 'from', 'to', 'q', 'source', 'categoryId'];

const s = (t: TFunction, key: string, o?: Record<string, unknown>) => t(`accounting.lists.${key}`, o ?? {});

/** Where a row opens: a voucher draft in its editor, anything else in its details. */
const rowHref = (r: MoneyListRow, list: AccountingDocumentType) =>
  r.kind === 'journal_voucher' && r.status === 'draft'
    ? href.voucher(r.id)
    : href.accountingDocument(r.kind, r.id, list);

function StatusCell({ r }: { r: MoneyListRow }) {
  const { t } = useTranslation();
  if (r.status === 'draft') return <StatusChip tone="warn">{t('accounting.status.draft')}</StatusChip>;
  if (r.status === 'not_posted')
    return <StatusChip tone="bad">{t('accounting.status.not_posted')}</StatusChip>;
  if (r.reversedBy)
    return (
      <StatusChip tone="neutral">
        {t('accounting.status.reversed', { number: r.reversedBy.number })}
      </StatusChip>
    );
  return <StatusChip tone="ok">{t('accounting.status.posted')}</StatusChip>;
}

/** Long text (a note, where a row came from) wraps in its cell, so the list keeps to the page's width. */
const Wrapped = ({ children }: { children: ReactNode }) => (
  <span className="block min-w-40 max-w-72 whitespace-normal">{children}</span>
);

const statusSort = (r: MoneyListRow) => (r.reversedBy ? 'reversed' : r.status);

/** Each list's columns between the number and date at the start and the amount, From and status at the end. */
function middleColumns(
  t: TFunction,
  list: AccountingDocumentType,
  parties: boolean,
): ListColumn<MoneyListRow>[] {
  const col = (
    key: string,
    value: (r: MoneyListRow) => string | null,
    wrap = false,
  ): ListColumn<MoneyListRow> => ({
    key,
    label: s(t, `col.${key}`),
    sort: (r) => value(r) ?? '',
    cell: (r) => (wrap ? <Wrapped>{value(r) ?? '—'}</Wrapped> : (value(r) ?? '—')),
  });
  // The name opens the customer's or the supplier's page, for whoever may open it (W2-58).
  const party = (key: 'customer' | 'supplier'): ListColumn<MoneyListRow> => {
    const plain = col(key, (r) => r.party);
    return {
      ...plain,
      cell: (r) =>
        parties && r.partyId !== null ? (
          <a href={href[key](r.partyId)} className="underline-offset-4 hover:underline">
            {r.party}
          </a>
        ) : (
          plain.cell(r)
        ),
    };
  };
  switch (list) {
    case 'customer_receipt':
      return [party('customer'), col('receivedBy', (r) => r.to), col('reference', (r) => r.reference)];
    case 'supplier_payment':
      return [party('supplier'), col('paidFrom', (r) => r.from), col('reference', (r) => r.reference)];
    case 'expense':
      return [
        col('category', (r) => r.category),
        col('paidFrom', (r) => r.from),
        col('note', (r) => r.note, true),
      ];
    case 'fund_transfer':
      return [
        col('route', (r) => (r.from !== null || r.to !== null ? `${r.from ?? '—'} → ${r.to ?? '—'}` : null)),
        col('reference', (r) => r.reference),
      ];
    case 'journal_voucher':
      return [col('narration', (r) => r.note, true)];
  }
}

/** The New button of a list, for whoever may record one; a supplier payment asks for its supplier (D-129). */
function NewButton({
  api,
  lookups,
  list,
  onDone,
}: {
  api: Api;
  lookups: AccountingLookups;
  list: AccountingDocumentType;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const may = {
    customer_receipt: lookups.can.receipt,
    expense: lookups.can.expense,
    fund_transfer: lookups.can.transfer,
    supplier_payment: lookups.can.transfer,
    journal_voucher: lookups.can.journal,
  }[list];
  if (!may) return null;
  const button = (
    <Button
      icon={Plus}
      onClick={() => (list === 'journal_voucher' ? navigate(href.voucher('new')) : setOpen(true))}
    >
      {s(t, `new.${list}`)}
    </Button>
  );
  if (list === 'supplier_payment')
    return (
      <>
        {button}
        {open && <SupplierPayment api={api} onClose={() => setOpen(false)} onDone={onDone} />}
      </>
    );
  const kind: Record<string, NewKind> = {
    customer_receipt: 'receipt',
    expense: 'expense',
    fund_transfer: 'transfer',
  };
  return (
    <>
      {button}
      {open && kind[list] && (
        <MoneyDialog
          api={api}
          lookups={lookups}
          kind={kind[list]}
          onOpenChange={(o) => !o && setOpen(false)}
          onDone={(number) => {
            setOpen(false);
            notify.done(t('accounting.money.saved', { number }));
            onDone();
          }}
        />
      )}
    </>
  );
}

/** The supplier's Pay form (PUR-09), its supplier picked first. */
function SupplierPayment({ api, onClose, onDone }: { api: Api; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const lookups = usePurchasingLookups(api).data;
  if (lookups === null) return null;
  return (
    <PayDialog
      api={api}
      lookups={lookups}
      supplierId={null}
      open
      onOpenChange={(o) => !o && onClose()}
      onDone={(number) => {
        onClose();
        notify.done(t('purchasing.pay.done', { number }));
        onDone();
      }}
    />
  );
}

/** `parties`: whether this person may open the page of the list's customers or suppliers. */
export function MoneyListScreen({
  api,
  list,
  parties = false,
}: {
  api: Api;
  list: AccountingDocumentType;
  parties?: boolean;
}) {
  const { t } = useTranslation();
  const [version, setVersion] = useState(0);
  const lookups = useAccountingLookups(api, version).data;
  const [filters, setFilters] = useFilters(`money-${list}`);
  const period = periodOf(filters, 'thisMonth');
  const query = only({ ...filters, ...periodQuery(period) }, QUERY);
  const set = (next: Filters) =>
    setFilters(only({ ...periodQuery(period), ...current(filters), ...next }, QUERY));
  const setPeriod = (p: PeriodValue) =>
    setFilters(only({ ...current(filters), from: '', to: '', preset: '', ...periodQuery(p) }, QUERY));
  const url = `/api/accounting/documents?type=${list}&${apiQuery(query)}`;
  const { report, load } = useReport<MoneyListView>(api, url, version);
  const page = LIST_PAGE[list];
  const title = t(page.nav);
  const m = report?.money;
  const desk = list !== 'journal_voucher';

  const sourceLabel = (v: string) =>
    v === 'office' ? s(t, 'source.office') : v === 'desk' ? s(t, 'source.desk') : '';
  const columns: ListColumn<MoneyListRow>[] = columnsOf(m, (m) => [
    {
      key: 'number',
      label: s(t, 'col.number'),
      sort: (r) => r.number ?? '',
      cell: (r) => (
        <a href={rowHref(r, list)} className="font-mono font-semibold underline-offset-4 hover:underline">
          {r.number ?? t('accounting.voucher.draft')}
        </a>
      ),
    },
    { key: 'date', label: s(t, 'col.date'), sort: (r) => r.date, cell: (r) => r.date },
    ...middleColumns(t, list, parties),
    {
      key: 'amount',
      label: s(t, 'col.amount'),
      end: true,
      sort: (r) => r.amount,
      cell: (r) => moneyText(r.amount, m),
    },
    ...(desk
      ? [
          {
            key: 'source',
            label: s(t, 'col.source'),
            sort: (r: MoneyListRow) => sourceText(t, r),
            cell: (r: MoneyListRow): ReactNode => <Wrapped>{sourceText(t, r)}</Wrapped>,
          },
        ]
      : [
          {
            key: 'reverses',
            label: s(t, 'col.reverses'),
            sort: (r: MoneyListRow) => r.reverses?.number ?? '',
            cell: (r: MoneyListRow): ReactNode =>
              r.reverses ? (
                <a
                  href={href.accountingDocument(r.reverses.type, r.reverses.id)}
                  className="font-mono underline-offset-4 hover:underline"
                >
                  {r.reverses.number}
                </a>
              ) : (
                '—'
              ),
          },
        ]),
    { key: 'status', label: s(t, 'col.status'), sort: statusSort, cell: (r) => <StatusCell r={r} /> },
  ]);

  return (
    <ReportPage
      title={title}
      help={s(t, `help.${list}`, { lockDate: lookups?.lockDate ?? t('accounting.periods.none') })}
      actions={
        lookups && (
          <NewButton api={api} lookups={lookups} list={list} onDone={() => setVersion((v) => v + 1)} />
        )
      }
      filters={
        <>
          <PeriodFilter value={period} shown={report} onChange={setPeriod} />
          {desk && (
            <ChoiceFilter
              label={s(t, 'source.label')}
              value={filters['source'] ?? ''}
              options={[
                { value: '', label: s(t, 'source.all') },
                { value: 'office', label: s(t, 'source.office') },
                { value: 'desk', label: s(t, 'source.desk') },
              ]}
              onChange={(v) => set({ source: v })}
            />
          )}
          {list === 'expense' && (
            <ChoiceFilter
              label={s(t, 'category')}
              value={filters['categoryId'] ?? ''}
              options={[
                { value: '', label: s(t, 'source.all') },
                ...(lookups?.categories ?? []).map((c) => ({ value: c.id, label: c.name })),
              ]}
              onChange={(v) => set({ categoryId: v })}
            />
          )}
        </>
      }
      search={{ label: s(t, 'search'), value: filters['q'] ?? '', onChange: (q) => set({ q }) }}
      printFilters={[periodWords(report), filters['q'] ?? '', sourceLabel(filters['source'] ?? '')]
        .filter(Boolean)
        .join(' · ')}
      csv={report && `${url}&format=csv`}
      load={load}
      figures={
        report && m
          ? [
              { key: 'count', label: s(t, 'figures.count'), value: String(report.total.count) },
              {
                key: 'total',
                label: s(t, 'figures.total'),
                value: moneyText(report.total.amount, m),
                column: 'amount',
              },
            ]
          : []
      }
    >
      {report && m && (
        <>{report.truncated && <p className="m-0 text-sm text-muted-foreground">{s(t, 'truncated')}</p>}</>
      )}
      <ListTable
        label={title}
        columns={columns}
        rows={report?.rows ?? null}
        rowKey={(r) => `${r.kind}-${r.id}`}
        text={(r) =>
          [r.number, r.party, r.category, r.from, r.to, r.reference, r.note, sourceText(t, r)]
            .filter(Boolean)
            .join(' ')
        }
      />
    </ReportPage>
  );
}
