import type { HeldBillListRow, HeldBillListStatus, HeldBillListView } from '@erp/contracts';
import { HELD_BILL_VIEWS } from '@erp/contracts';
import { StatusChip } from '@erp/ui';
import { RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { href } from '../router';
import { Button, IconButton, useDates } from '../ui';
import { apiQuery, only } from './frame/filters';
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
  type Figure,
  type ListColumn,
} from './frame/ReportFrame';
import { deletedByText, heldCustomer, heldName, HeldStatusChip, reasonText, s } from './held-words';
import { HeldDeleteDialog } from './HeldDeleteDialog';

// Held bills (W2-71, D-180, the owner's mockup): what waits on the counters now, what was billed with what came off
// before, and what an owner deleted. Whoever reads Bills reads it; Delete is only an owner's (`pos.held.delete`), and
// not for a bill a counter has open. It never refreshes by itself: Refresh reads it again and says when (owner, 29 Dec).

/** Each view sends its own filters only; the others stay in the address for when it is back. */
const QUERY: Record<HeldBillListStatus, readonly string[]> = {
  held: ['status', 'q', 'counter', 'heldById', 'pickList'],
  billed: ['status', 'q', 'counter', 'heldById', 'takenOff', 'preset', 'from', 'to'],
  deleted: ['status', 'q', 'counter', 'heldById', 'preset', 'from', 'to'],
};
const ALL = [...new Set(Object.values(QUERY).flat())];

export function HeldBillsScreen({ api, permissions }: { api: Api; permissions: readonly string[] }) {
  const { t } = useTranslation();
  const dates = useDates();
  const when = dates.dateTime;
  const f = useListFilters('heldBills', ALL, 'thisMonth');
  const status = HELD_BILL_VIEWS.find((v) => v === f.filters['status']) ?? 'held';
  const url = `/api/reports/held-bills?${apiQuery(only({ ...f.query, status }, QUERY[status]))}`;
  const [version, setVersion] = useState(0);
  const { report: answer, load } = useReport<HeldBillListView>(api, url, version);
  // The rows of the view before are not this one's: its headings are others.
  const report = answer?.status === status ? answer : null;
  const [deleting, setDeleting] = useState<HeldBillListRow | null>(null);
  const mayDelete = permissions.includes('pos.held.delete');
  const refresh = () => setVersion((v) => v + 1);
  const now = report?.at ?? '';

  const shared = (m: Parameters<typeof moneyText>[1]) => ({
    name: {
      key: 'name',
      label: s(t, 'col.name'),
      sort: (r) => heldName(t, r),
      cell: (r) => (
        <a href={href.heldBill(r.id)} className="font-medium underline-offset-4 hover:underline">
          {heldName(t, r)}
        </a>
      ),
    } satisfies ListColumn<HeldBillListRow>,
    customer: {
      key: 'customer',
      label: s(t, 'col.customer'),
      sort: (r) => heldCustomer(t, r),
      cell: (r) => heldCustomer(t, r),
    } satisfies ListColumn<HeldBillListRow>,
    heldBy: {
      key: 'heldBy',
      label: s(t, 'col.heldBy'),
      sort: (r) => `${r.heldBy} ${r.heldOn}`,
      cell: (r) => `${r.heldBy} · ${r.heldOn}`,
    } satisfies ListColumn<HeldBillListRow>,
    items: {
      key: 'items',
      label: s(t, 'col.items'),
      end: true,
      sort: (r) => r.items,
      cell: (r) => String(r.items),
    } satisfies ListColumn<HeldBillListRow>,
    total: {
      key: 'total',
      label: s(t, status === 'billed' ? 'col.totalHeld' : 'col.total'),
      end: true,
      sort: (r) => r.total,
      cell: (r) => moneyText(r.total, m),
    } satisfies ListColumn<HeldBillListRow>,
    pickList: {
      key: 'pickList',
      label: s(t, 'col.pickList'),
      sort: (r) => r.pickListAt ?? '',
      cell: (r) => (r.pickListAt === null ? '—' : s(t, 'printed')),
    } satisfies ListColumn<HeldBillListRow>,
  });
  const columns: ListColumn<HeldBillListRow>[] = columnsOf<HeldBillListRow>(report?.money, (m) => {
    const c = shared(m);
    if (status === 'billed')
      return [
        c.name,
        c.customer,
        c.heldBy,
        c.total,
        {
          key: 'takenOff',
          label: s(t, 'col.takenOff'),
          sort: (r) => r.billed?.takenOffValue ?? 0,
          cell: (r) => {
            const n = r.billed?.takenOff ?? 0;
            if (n === 0) return '—';
            const text = s(t, 'parts', { count: n, value: moneyText(r.billed!.takenOffValue, m) });
            // Parts may have left the shelf with the pick list: worth a look.
            return r.pickListAt === null ? text : <StatusChip tone="warn">{text}</StatusChip>;
          },
        },
        {
          key: 'billed',
          label: s(t, 'col.totalBilled'),
          end: true,
          sort: (r) => r.billed?.total ?? 0,
          cell: (r) => moneyText(r.billed?.total ?? 0, m),
        },
        {
          key: 'bill',
          label: s(t, 'col.bill'),
          sort: (r) => r.billed?.number ?? '',
          cell: (r) => (
            <a
              href={href.bill(r.billed?.number ?? '')}
              className="font-mono underline-offset-4 hover:underline"
            >
              {r.billed?.number}
            </a>
          ),
        },
        {
          key: 'billedAt',
          label: s(t, 'col.billedAt'),
          sort: (r) => r.billed?.at ?? '',
          cell: (r) => (r.billed ? when(r.billed.at) : ''),
        },
      ];
    if (status === 'deleted')
      return [
        c.name,
        c.customer,
        c.heldBy,
        c.items,
        c.total,
        c.pickList,
        {
          key: 'deletedAt',
          label: s(t, 'col.deletedAt'),
          sort: (r) => r.deleted?.at ?? '',
          cell: (r) => (r.deleted ? when(r.deleted.at) : ''),
        },
        {
          key: 'deletedBy',
          label: s(t, 'col.deletedBy'),
          sort: (r) => r.deleted?.by ?? '',
          cell: (r) => (r.deleted ? deletedByText(t, r.deleted) : ''),
        },
        {
          key: 'reason',
          label: s(t, 'col.reason'),
          sort: (r) => r.deleted?.reason ?? '',
          cell: (r) => (r.deleted ? reasonText(t, r.deleted.reason, r.deleted.note) : ''),
        },
      ];
    return [
      c.name,
      c.customer,
      { key: 'heldAt', label: s(t, 'col.heldAt'), sort: (r) => r.heldAt, cell: (r) => when(r.heldAt) },
      c.heldBy,
      c.items,
      c.total,
      c.pickList,
      {
        key: 'status',
        label: s(t, 'col.status'),
        sort: (r) => (r.open ? '' : r.heldAt),
        cell: (r) => <HeldStatusChip row={r} now={now} />,
      },
      ...(mayDelete
        ? [
            {
              key: 'actions',
              label: '',
              end: true,
              cell: (r: HeldBillListRow) =>
                r.open ? null : (
                  <IconButton
                    icon={Trash2}
                    tone="danger"
                    label={s(t, 'delete.of', { name: heldName(t, r) })}
                    className="print:hidden"
                    onClick={() => setDeleting(r)}
                  />
                ),
            },
          ]
        : []),
    ];
  });

  const m = report?.money;
  const figures: Figure[] =
    report && m
      ? [
          { key: 'count', label: s(t, `figures.${status}`), value: String(report.totals.count) },
          {
            key: 'total',
            label: s(t, status === 'billed' ? 'col.totalHeld' : 'col.total'),
            value: moneyText(report.totals.total, m),
            column: 'total',
          },
          ...(status === 'billed'
            ? [
                {
                  key: 'takenOff',
                  label: s(t, 'col.takenOff'),
                  value: moneyText(report.totals.takenOffValue, m),
                  column: 'takenOff',
                },
                {
                  key: 'billed',
                  label: s(t, 'col.totalBilled'),
                  value: moneyText(report.totals.billed, m),
                  column: 'billed',
                },
              ]
            : []),
        ]
      : [];
  const choices = (values: readonly string[], key: string) => [
    { value: '', label: s(t, 'any') },
    ...values.map((v) => ({ value: v, label: s(t, `${key}.${v}`) })),
  ];

  return (
    <>
      <ReportPage
        title={t('nav.heldBills')}
        help={s(t, `help.${status}`)}
        actions={
          <span className="flex items-center gap-3">
            {report && (
              <span className="text-[13px] text-muted-foreground" aria-live="polite">
                {s(t, 'updated', { at: dates.time(report.at) })}
              </span>
            )}
            <Button
              type="button"
              variant="outline"
              icon={RefreshCw}
              onClick={refresh}
              disabled={load.loading}
            >
              {s(t, 'refresh')}
            </Button>
          </span>
        }
        filters={
          <>
            <ChoiceFilter
              label={s(t, 'filter.status')}
              value={status}
              options={HELD_BILL_VIEWS.map((v) => ({ value: v, label: s(t, `views.${v}`) }))}
              onChange={(v) => f.set({ status: v })}
            />
            {status !== 'held' && (
              <PeriodFilter
                value={f.period}
                shown={report?.from && report.to ? { from: report.from, to: report.to } : null}
                onChange={f.setPeriod}
              />
            )}
            <ChoiceFilter
              label={s(t, 'filter.counter')}
              value={f.filters['counter'] ?? ''}
              options={[
                { value: '', label: s(t, 'any') },
                ...(report?.counters ?? []).map((c) => ({ value: c, label: c })),
              ]}
              onChange={(v) => f.set({ counter: v })}
            />
            <ChoiceFilter
              label={s(t, 'filter.heldBy')}
              value={f.filters['heldById'] ?? ''}
              options={[
                { value: '', label: s(t, 'any') },
                ...(report?.people ?? []).map((p) => ({ value: p.id, label: p.name })),
              ]}
              onChange={(v) => f.set({ heldById: v })}
            />
            {status === 'held' && (
              <ChoiceFilter
                label={s(t, 'filter.pickList')}
                value={f.filters['pickList'] ?? ''}
                options={choices(['printed', 'none'], 'pickLists')}
                onChange={(v) => f.set({ pickList: v })}
              />
            )}
            {status === 'billed' && (
              <ChoiceFilter
                label={s(t, 'filter.takenOff')}
                value={f.filters['takenOff'] ?? ''}
                options={choices(['some', 'none'], 'takenOffs')}
                onChange={(v) => f.set({ takenOff: v })}
              />
            )}
          </>
        }
        search={{ label: s(t, 'search'), value: f.filters['q'] ?? '', onChange: (q) => f.set({ q }) }}
        printFilters={[
          s(t, `views.${status}`),
          report?.from && report.to ? periodWords({ from: report.from, to: report.to }) : '',
          f.filters['q'] ?? '',
        ]
          .filter(Boolean)
          .join(' · ')}
        csv={report && `${url}&format=csv`}
        load={load}
        figures={figures}
      >
        {report?.truncated && <p className="m-0 text-sm text-muted-foreground">{s(t, 'truncated')}</p>}
        <ListTable
          key={status}
          label={t('nav.heldBills')}
          columns={columns}
          rows={report?.rows ?? null}
          rowKey={(r) => r.id}
          text={(r) => `${heldName(t, r)} ${heldCustomer(t, r)}`}
          empty={s(t, `none.${status}`)}
        />
      </ReportPage>
      {deleting && report && (
        <HeldDeleteDialog
          api={api}
          bill={deleting}
          money={report.money}
          onClose={() => setDeleting(null)}
          onOver={() => {
            setDeleting(null);
            refresh();
          }}
        />
      )}
    </>
  );
}
