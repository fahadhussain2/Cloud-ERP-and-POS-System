import type { DocumentRow, PurchaseReturnListView, ReceiptListView } from '@erp/contracts';
import { StatusChip } from '@erp/ui';
import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { apiQuery } from '../reports/frame/filters';
import {
  ChoiceFilter,
  columnsOf,
  ListTable,
  moneyText,
  PeriodFilter,
  periodWords,
  ReportPage,
  useListFilters,
  useReport,
  type ListColumn,
} from '../reports/frame/ReportFrame';
import { href } from '../router';
import { buttonClass, useDates } from '../ui';
import { usePurchasingLookups } from './data';

// The goods receipts and purchase returns lists on the report frame (W2-44 part D, D-154), as Bills and Returns: one
// Dates button from This month (up to 92 days), Supplier and Status, one search on the server (the number, the
// supplier's bill number on a receipt, the supplier's name), all in the address. The drafts come first whatever their
// dates (unfinished work); the totals row counts the posted ones that stand. CSV and Print from the frame; the
// loading states of part A. A failure is a failure, never an empty list.

type Kind = 'receipts' | 'returns';
const QUERY = ['preset', 'from', 'to', 'q', 'status', 'supplier'];

/** A shop day (an ISO date) in the shop's format, day first (W2-29). */
function useDay() {
  const dates = useDates();
  return (iso: string) => dates.date(`${iso}T12:00:00Z`);
}

function PurchaseList({ api, kind }: { api: Api; kind: Kind }) {
  const { t } = useTranslation();
  const day = useDay();
  const receipts = kind === 'receipts';
  const lookups = usePurchasingLookups(api).data;
  const f = useListFilters(receipts ? 'goodsReceipts' : 'purchaseReturns', QUERY, 'thisMonth');
  const url = `/api/purchasing/${kind}?${apiQuery(f.query)}`;
  const { report, load } = useReport<ReceiptListView | PurchaseReturnListView>(api, url);
  const rows = report ? ('receipts' in report ? report.receipts : report.returns) : null;
  const title = t(receipts ? 'purchasing.receipts.title' : 'purchasing.returns.title');
  const link = receipts ? href.receipt : href.purchaseReturn;
  const m = report?.money;
  const columns: ListColumn<DocumentRow>[] = columnsOf(m, (m) => [
    {
      key: 'number',
      label: t('purchasing.fields.number'),
      sort: (r) => r.number ?? '',
      cell: (r) => (
        <>
          <a
            href={link(r.id)}
            className="font-mono font-semibold text-ink underline-offset-4 hover:underline"
          >
            {r.number ?? t('purchasing.draft')}
          </a>
          {r.status === 'draft' && (
            <span className="ms-2 inline-block">
              <StatusChip tone="warn">{t('purchasing.draft')}</StatusChip>
            </span>
          )}
          {/* W2-33, W2-34: each document once, as it stands now; a cancelled one is marked (its reason is on its page). */}
          {r.cancelled && (
            <span className="ms-2 inline-block">
              <StatusChip tone="bad">{t('purchasing.amend.cancelled')}</StatusChip>
            </span>
          )}
        </>
      ),
    },
    {
      key: 'supplier',
      label: t('purchasing.fields.supplier'),
      sort: (r) => r.supplierName ?? '',
      cell: (r) => r.supplierName ?? '—',
    },
    { key: 'date', label: t('purchasing.fields.date'), sort: (r) => r.date, cell: (r) => day(r.date) },
    ...(receipts
      ? [
          {
            key: 'billNo',
            label: t('purchasing.fields.billNo'),
            sort: (r: DocumentRow) => r.billNo ?? '',
            cell: (r: DocumentRow) => r.billNo ?? '—',
          },
        ]
      : []),
    {
      key: 'amount',
      label: t('purchasing.fields.amount'),
      end: true,
      sort: (r) => r.amount ?? 0,
      cell: (r) => moneyText(r.amount, m),
    },
  ]);
  const suppliers = lookups?.suppliers ?? [];
  const statuses = [
    { value: '', label: t('purchasing.list.any') },
    { value: 'draft', label: t('purchasing.draft') },
    { value: 'posted', label: t('purchasing.posted') },
    { value: 'cancelled', label: t('purchasing.amend.cancelled') },
  ];
  const supplier = suppliers.find((x) => x.id === f.filters['supplier'])?.name ?? '';
  const status = f.filters['status']
    ? (statuses.find((x) => x.value === f.filters['status'])?.label ?? '')
    : '';
  return (
    <ReportPage
      title={title}
      help={t(receipts ? 'purchasing.receipts.help' : 'purchasing.returns.help')}
      actions={
        lookups?.can.receive && (
          <a href={link('new')} className={buttonClass()}>
            <Plus aria-hidden="true" className="size-4" />
            {t(receipts ? 'purchasing.receipts.add' : 'purchasing.returns.add')}
          </a>
        )
      }
      filters={
        <>
          <PeriodFilter value={f.period} shown={report} onChange={f.setPeriod} />
          <ChoiceFilter
            label={t('purchasing.fields.supplier')}
            value={f.filters['supplier'] ?? ''}
            options={[
              { value: '', label: t('purchasing.list.any') },
              ...suppliers.map((x) => ({ value: x.id, label: x.name })),
            ]}
            onChange={(v) => f.set({ supplier: v })}
          />
          <ChoiceFilter
            label={t('purchasing.list.status')}
            value={f.filters['status'] ?? ''}
            options={statuses}
            onChange={(v) => f.set({ status: v })}
          />
        </>
      }
      search={{
        label: t(receipts ? 'purchasing.list.searchReceipts' : 'purchasing.list.searchReturns'),
        value: f.filters['q'] ?? '',
        onChange: (q) => f.set({ q }),
      }}
      printFilters={[periodWords(report), supplier, status, f.filters['q'] ?? ''].filter(Boolean).join(' · ')}
      csv={report && `${url}&format=csv`}
      load={load}
      figures={
        report && m
          ? [
              {
                key: 'count',
                label: t(receipts ? 'purchasing.list.countReceipts' : 'purchasing.list.countReturns'),
                value: String(report.total.count),
              },
              {
                key: 'total',
                label: t('purchasing.list.total'),
                value: moneyText(report.total.amount, m),
                column: 'amount',
              },
            ]
          : []
      }
    >
      <ListTable
        label={title}
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        text={(r) => `${r.number ?? ''} ${r.supplierName ?? ''} ${r.billNo ?? ''}`}
      />
    </ReportPage>
  );
}

export const ReceiptsScreen = ({ api }: { api: Api }) => <PurchaseList api={api} kind="receipts" />;
export const ReturnsScreen = ({ api }: { api: Api }) => <PurchaseList api={api} kind="returns" />;
