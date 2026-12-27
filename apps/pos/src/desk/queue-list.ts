import {
  queueGroups,
  sum,
  type LocalHandover,
  type Money,
  type QueueBill,
  type QueueEntry,
} from '@erp/domain';

import type { VoidCashRow } from '../db/desk';

// The list at the cash desk (W2-66 part B, D-174, cash desk spec §3): one list, a box per salesman. What waits is the
// domain's answer (`queueGroups`) and the voided bills whose cash goes back; here they are only put in order, and the
// digits the cashier types leave the bills that end in them.

export interface WaitingBill extends Omit<QueueBill, 'kind'> {
  /** `voided`: its cash was taken, and goes back after a manager's PIN (W1-23). */
  kind: QueueBill['kind'] | 'voided';
  /** On a voided bill: its void, when this desk knows it. */
  voidNumber: string | null;
}

export interface WaitingBox {
  sellerId: string;
  /** null when the desk has no name for them. */
  sellerName: string | null;
  /** First what comes in, then refunds, then voided bills; each oldest first. */
  bills: WaitingBill[];
  /** What this salesman brings: null when it is one bill or none, or while the list is filtered. */
  toReceive: Money | null;
}

const ORDER = ['in', 'payout', 'voided'] as const;

/** Digits alone, no longer than a bill's number has them: the end of a number. A scan has letters. */
export function typedDigits(text: string): string | null {
  const t = text.trim();
  return /^\d{1,6}$/.test(t) ? t : null;
}

/** A corrected bill (`C03-S000412-1`) is found by its own ending and by the number on the first paper. */
const endsIn = (number: string, digits: string) =>
  number.endsWith(digits) || number.replace(/-\d+$/, '').endsWith(digits);

export function queueList({
  queue,
  local,
  voidCash,
  sellers,
  digits,
}: {
  queue: readonly QueueEntry[];
  local: readonly LocalHandover[];
  /** Oldest first. */
  voidCash: readonly VoidCashRow[];
  sellers: Readonly<Record<string, string>>;
  digits: string | null;
}): WaitingBox[] {
  const boxes = new Map<string, WaitingBox>();
  const add = (sellerId: string, bill: WaitingBill) => {
    const box = boxes.get(sellerId) ?? {
      sellerId,
      sellerName: sellers[sellerId] ?? null,
      bills: [],
      toReceive: null,
    };
    if (digits === null || endsIn(bill.number, digits)) box.bills.push(bill);
    boxes.set(sellerId, box);
  };
  for (const g of queueGroups({ entries: queue, local, sellers }))
    for (const b of g.bills) add(g.sellerId, { ...b, voidNumber: null });
  for (const v of [...voidCash].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)))
    add(v.sellerId, {
      id: v.id,
      number: v.number,
      createdAt: v.createdAt,
      kind: 'voided',
      amount: v.amount,
      cashReceived: null,
      changeDue: null,
      replaces: null,
      voidNumber: v.voidNumber,
    });
  const name = (b: WaitingBox) => `${b.sellerName === null ? 1 : 0}\n${b.sellerName ?? ''}\n${b.sellerId}`;
  return [...boxes.values()]
    .filter((b) => b.bills.length > 0)
    .map((b) => {
      const incoming = b.bills.filter((x) => x.kind === 'in');
      return {
        ...b,
        bills: ORDER.flatMap((kind) => b.bills.filter((x) => x.kind === kind)),
        toReceive: digits === null && incoming.length > 1 ? sum(incoming.map((x) => x.amount)) : null,
      };
    })
    .sort((a, b) => (name(a) < name(b) ? -1 : 1));
}

/** Minutes a bill may wait before the list says how long it has. */
const LATE_MINUTES = 15;

export interface Waited {
  unit: 'minutes' | 'hours' | 'days';
  count: number;
}

/** How long a bill has waited, once that is long. */
export function waited(createdAt: string, nowMs: number): Waited | null {
  const minutes = Math.floor((nowMs - Date.parse(createdAt)) / 60_000);
  if (minutes <= LATE_MINUTES) return null;
  if (minutes < 60) return { unit: 'minutes', count: minutes };
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? { unit: 'hours', count: hours } : { unit: 'days', count: Math.floor(hours / 24) };
}
