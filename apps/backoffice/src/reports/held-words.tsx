import type { HeldBillListRow } from '@erp/contracts';
import { StatusChip } from '@erp/ui';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

// How a held bill is named and where it stands, in the same words on the list, on its page and in the delete dialog
// (W2-71, D-180).

const DAY_MS = 86_400_000;
export const s = (t: TFunction, key: string, o?: Record<string, unknown>) => t(`heldBills.${key}`, o ?? {});

/** Its name; without one, its customer's. */
export function heldName(t: TFunction, r: HeldBillListRow): string {
  return r.label ?? r.customer?.name ?? s(t, 'walkIn');
}
export function heldCustomer(t: TFunction, r: HeldBillListRow): string {
  if (r.customer) return `${r.customer.name} (${r.customer.code})`;
  return r.walkinPhone ? s(t, 'walkInPhone', { phone: r.walkinPhone }) : s(t, 'walkIn');
}
/** *Waiting 40 min*, *3 hours*, *2 days*: as of the list, whose clock is the server's. */
export function waitingText(t: TFunction, heldAt: string, now: string): string {
  const minutes = Math.max(0, Math.floor((Date.parse(now) - Date.parse(heldAt)) / 60_000));
  if (minutes < 60) return s(t, 'waiting.minutes', { count: minutes });
  if (minutes < 1440) return s(t, 'waiting.hours', { count: Math.floor(minutes / 60) });
  return s(t, 'waiting.days', { count: Math.floor(minutes / 1440) });
}
/** Where a held bill stands: open on a counter, or waiting, in amber from a day on. */
export function HeldStatusChip({ row, now }: { row: HeldBillListRow; now: string }) {
  const { t } = useTranslation();
  if (row.billed) return <StatusChip tone="ok">{s(t, 'status.billed')}</StatusChip>;
  if (row.deleted) return <StatusChip tone="bad">{s(t, 'status.deleted')}</StatusChip>;
  if (row.open) return <StatusChip tone="accent">{s(t, 'openOn', { counter: row.open.on })}</StatusChip>;
  const text = waitingText(t, row.heldAt, now);
  return Date.parse(now) - Date.parse(row.heldAt) >= DAY_MS ? (
    <StatusChip tone="warn">{text}</StatusChip>
  ) : (
    <StatusChip tone="neutral">{text}</StatusChip>
  );
}
export const deletedByText = (t: TFunction, d: NonNullable<HeldBillListRow['deleted']>) =>
  `${d.by} · ${d.on ?? s(t, 'backOffice')}`;
export const reasonText = (t: TFunction, reason: string, note: string | null) =>
  note === null ? s(t, `reasons.${reason}`) : `${s(t, `reasons.${reason}`)}: ${note}`;
