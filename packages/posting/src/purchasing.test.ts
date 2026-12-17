import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { money, qty } from '@erp/domain';

import amendmentCases from '../golden/post-receipt-amendment.json';
import receiptCases from '../golden/post-goods-receipt.json';
import returnCases from '../golden/post-purchase-return.json';
import returnAmendmentCases from '../golden/post-return-amendment.json';
import paymentCases from '../golden/post-supplier-payment.json';
import {
  postGoodsReceipt,
  postPurchaseReturn,
  postReceiptAmendment,
  postReturnAmendment,
  postSupplierPayment,
} from './purchasing';
import { runGolden, type GoldenFile } from './testing/golden';
import type {
  LedgerState,
  PostingContext,
  PostingGoodsReceipt,
  PostingPurchaseReturn,
  PostingReceiptAmendment,
  PostingReturnAmendment,
  PostingSupplierPayment,
} from './types';

// Purchasing in the books (posting rules §5.1, §5.2, §6; W1-16): a goods receipt (stock at its exact net value, the
// average from that value, the supplier's bill, paid by bank or not), a purchase return (out at the average, the
// difference to purchase price variance) and a supplier payment by bank.

const context = (lockDate: string | null = null): PostingContext => ({
  accounts: {
    roles: {
      INVENTORY: '1300',
      AP_CONTROL: '2100',
      COGS: '5100',
      PURCHASE_PRICE_VARIANCE: '5300',
      CASH_SAFE: '1130',
    },
    methods: {},
    targets: { 'bank-hbl': '1160' },
  },
  lockDate,
  customer: null,
});
const empty = (): LedgerState => ({ costs: {}, balances: {} });

runGolden(receiptCases as unknown as GoldenFile<{ receipt: PostingGoodsReceipt; state?: LedgerState }>, (i) =>
  postGoodsReceipt(i.receipt, context(), i.state ?? empty()),
);
runGolden(
  returnCases as unknown as GoldenFile<{
    purchaseReturn: PostingPurchaseReturn;
    state?: LedgerState;
    lockDate?: string;
  }>,
  (i) => postPurchaseReturn(i.purchaseReturn, context(i.lockDate ?? null), i.state ?? empty()),
);
runGolden(paymentCases as unknown as GoldenFile<{ payment: PostingSupplierPayment }>, (i) =>
  postSupplierPayment(i.payment, context()),
);
runGolden(
  amendmentCases as unknown as GoldenFile<{ amendment: PostingReceiptAmendment; state?: LedgerState }>,
  (i) => postReceiptAmendment(i.amendment, context(), i.state ?? empty()),
);
runGolden(
  returnAmendmentCases as unknown as GoldenFile<{ amendment: PostingReturnAmendment; state?: LedgerState }>,
  (i) => postReturnAmendment(i.amendment, context(), i.state ?? empty()),
);

describe('purchasing properties', () => {
  const sum = (lines: { debit: number; credit: number }[]) =>
    lines.reduce((s, l) => s + l.debit - l.credit, 0);
  it('a receipt and a return of it always balance, and the stock goes back to where it was', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({ q: fc.integer({ min: 1, max: 100_000 }), v: fc.integer({ min: 0, max: 50_000_000 }) }),
          {
            minLength: 1,
            maxLength: 6,
          },
        ),
        fc.integer({ min: 0, max: 20_000_000 }),
        (lines, returnCost) => {
          const receipt: PostingGoodsReceipt = {
            id: 'gr',
            number: 'GR000001',
            branchId: 'b',
            businessDate: '2026-11-06',
            supplierId: 's',
            dueDate: '2026-12-06',
            total: money(lines.reduce((s, l) => s + l.v, 0)),
            receivedAt: '2026-11-06T10:00:00.000Z',
            paidFrom: null,
            lines: lines.map((l, n) => ({
              id: `l${n}`,
              itemId: `i${n % 3}`,
              locationId: 'shop',
              qty: qty(l.q),
              value: money(l.v),
            })),
          };
          const r = postGoodsReceipt(receipt, context(), empty());
          if (!r.ok) throw new Error(r.error.code);
          expect(sum(r.posting.journal.lines)).toBe(0);
          const back = postPurchaseReturn(
            {
              id: 'pr',
              number: 'PR000001',
              branchId: 'b',
              businessDate: '2026-11-07',
              supplierId: 's',
              lines: lines.map((l, n) => ({
                id: `r${n}`,
                itemId: `i${n % 3}`,
                locationId: 'shop',
                qty: qty(l.q),
                unitCost: money(returnCost),
              })),
            },
            context(),
            r.posting.state,
          );
          if (!back.ok) throw new Error(back.error.code);
          expect(sum(back.posting.journal.lines)).toBe(0);
          for (const q of Object.values(back.posting.state.balances['shop'] ?? {})) expect(q).toBe(0);
        },
      ),
    );
  });
});

describe('amendment properties (W2-31, D-143)', () => {
  const sum = (lines: { debit: number; credit: number }[]) =>
    lines.reduce((s, l) => s + l.debit - l.credit, 0);
  const lines = fc.array(
    fc.record({
      item: fc.integer({ min: 0, max: 2 }),
      q: fc.integer({ min: 1, max: 50_000 }),
      v: fc.integer({ min: 0, max: 5_000_000 }),
    }),
    { minLength: 1, maxLength: 4 },
  );
  const receipt = (
    id: string,
    ls: readonly { item: number; q: number; v: number }[],
    supplierId = 's',
  ): PostingGoodsReceipt => ({
    id,
    number: id,
    branchId: 'b',
    businessDate: '2026-11-06',
    supplierId,
    dueDate: '2026-12-06',
    total: money(ls.reduce((s, l) => s + l.v, 0)),
    receivedAt: '2026-11-06T10:00:00.000Z',
    paidFrom: null,
    lines: ls.map((l, n) => ({
      id: `${id}-${n}`,
      itemId: `i${l.item}`,
      locationId: 'shop',
      qty: qty(l.q),
      value: money(l.v),
    })),
  });
  const amend = (previous: PostingGoodsReceipt, current: PostingGoodsReceipt): PostingReceiptAmendment => ({
    previous,
    current,
    firstReceivedAt: previous.receivedAt,
    earlier: [],
  });
  const withChanges = (a: LedgerState, b: LedgerState): LedgerState => ({
    costs: { ...a.costs, ...b.costs },
    balances: { shop: { ...a.balances['shop'], ...b.balances['shop'] } },
  });

  it('always balances, and the stock ends as if the amended version had been received', () => {
    fc.assert(
      fc.property(lines, fc.oneof(lines, fc.constant([])), (before, after) => {
        const first = receipt('GR000001', before);
        const r = postGoodsReceipt(first, context(), empty());
        if (!r.ok) throw new Error(r.error.code);
        const current = receipt('GR000001-1', after);
        const a = postReceiptAmendment(amend(first, current), context(), r.posting.state);
        if (!a.ok) throw new Error(a.error.code);
        expect(sum(a.posting.journal.lines)).toBe(0);
        const right = postGoodsReceipt(current, context(), empty());
        if (!right.ok) throw new Error(right.error.code);
        const ended = withChanges(r.posting.state, a.posting.state).balances['shop'] ?? {};
        for (const i of ['i0', 'i1', 'i2'])
          expect(ended[i] ?? 0).toBe(right.posting.state.balances['shop']?.[i] ?? 0);
      }),
    );
  });

  it('a version the same as the one it replaces moves no stock and posts only the bill again', () => {
    fc.assert(
      fc.property(lines, (ls) => {
        const first = receipt('GR000001', ls);
        const r = postGoodsReceipt(first, context(), empty());
        if (!r.ok) throw new Error(r.error.code);
        const a = postReceiptAmendment(amend(first, receipt('GR000001-1', ls)), context(), r.posting.state);
        if (!a.ok) throw new Error(a.error.code);
        expect(a.posting.movements).toEqual([]);
        expect(a.posting.journal.lines.every((l) => l.accountId === '2100')).toBe(true);
      }),
    );
  });
});

describe('return amendment properties (W2-34, D-144)', () => {
  const sum = (lines: { debit: number; credit: number }[]) =>
    lines.reduce((s, l) => s + l.debit - l.credit, 0);
  const lines = fc.array(
    fc.record({
      item: fc.integer({ min: 0, max: 2 }),
      q: fc.integer({ min: 1, max: 5_000 }),
      c: fc.integer({ min: 0, max: 500_000 }),
    }),
    { minLength: 1, maxLength: 4 },
  );
  const purchaseReturn = (
    id: string,
    ls: readonly { item: number; q: number; c: number }[],
    supplierId = 's',
  ): PostingPurchaseReturn => ({
    id,
    number: id,
    branchId: 'b',
    businessDate: '2026-11-08',
    supplierId,
    lines: ls.map((l, n) => ({
      id: `${id}-${n}`,
      itemId: `i${l.item}`,
      locationId: 'shop',
      qty: qty(l.q),
      unitCost: money(l.c),
    })),
  });
  // What a posting took out of stock, by item (qty-0 cost corrections left out), as the loader reads it.
  const outOf = (movements: readonly { itemId: string; qtyDelta: number; valueDelta: number }[]) => {
    const out: Record<string, { qty: number; value: number }> = {};
    for (const m of movements) {
      if (m.qtyDelta === 0) continue;
      const o = (out[m.itemId] ??= { qty: 0, value: 0 });
      o.qty -= m.qtyDelta;
      o.value -= m.valueDelta;
    }
    return out as PostingReturnAmendment['out'];
  };
  const stock = (n: number): LedgerState => ({
    costs: {
      i0: { avgCost: money(10_000), onHand: qty(n) },
      i1: { avgCost: money(25_000), onHand: qty(n) },
      i2: { avgCost: money(7_000), onHand: qty(n) },
    },
    balances: { shop: { i0: qty(n), i1: qty(n), i2: qty(n) } },
  });
  const withChanges = (a: LedgerState, b: LedgerState): LedgerState => ({
    costs: { ...a.costs, ...b.costs },
    balances: { shop: { ...a.balances['shop'], ...b.balances['shop'] } },
  });

  it('always balances, and the stock ends as if only the amended version had been returned', () => {
    fc.assert(
      fc.property(
        lines,
        fc.oneof(lines, fc.constant([])),
        fc.integer({ min: 0, max: 30_000 }),
        (before, after, n) => {
          const first = purchaseReturn('PR000001', before);
          const r = postPurchaseReturn(first, context(), stock(n));
          if (!r.ok) throw new Error(r.error.code);
          const current = purchaseReturn('PR000001-1', after);
          const a = postReturnAmendment(
            { current, previous: first, chain: [first.id], out: outOf(r.posting.movements) },
            context(),
            withChanges(stock(n), r.posting.state),
          );
          if (!a.ok) throw new Error(a.error.code);
          expect(sum(a.posting.journal.lines)).toBe(0);
          const right = postPurchaseReturn(current, context(), stock(n));
          if (!right.ok) throw new Error(right.error.code);
          const ended =
            withChanges(withChanges(stock(n), r.posting.state), a.posting.state).balances['shop'] ?? {};
          for (const i of ['i0', 'i1', 'i2'])
            expect(ended[i] ?? 0).toBe(withChanges(stock(n), right.posting.state).balances['shop']?.[i] ?? 0);
        },
      ),
    );
  });

  it('a cancellation brings back exactly what went out, and the supplier owes what he did before', () => {
    // Stock that never goes below 0, so no shortfall is settled (D-124 has its own golden case).
    fc.assert(
      fc.property(lines, fc.integer({ min: 20_000, max: 30_000 }), (ls, n) => {
        const first = purchaseReturn('PR000001', ls);
        const r = postPurchaseReturn(first, context(), stock(n));
        if (!r.ok) throw new Error(r.error.code);
        const a = postReturnAmendment(
          {
            current: purchaseReturn('PR000001-1', []),
            previous: first,
            chain: [first.id],
            out: outOf(r.posting.movements),
          },
          context(),
          withChanges(stock(n), r.posting.state),
        );
        if (!a.ok) throw new Error(a.error.code);
        const owed = (p: { partyEntries: readonly { partyId: string; amount: number }[] }) =>
          p.partyEntries.reduce((s, e) => s + e.amount, 0);
        expect(owed(r.posting) + owed(a.posting)).toBe(0);
        const value = (ms: readonly { valueDelta: number }[]) => ms.reduce((s, m) => s + m.valueDelta, 0);
        expect(value(r.posting.movements) + value(a.posting.movements)).toBe(0);
      }),
    );
  });

  it('a version the same as the one it replaces moves no stock and posts only the debit note again', () => {
    fc.assert(
      fc.property(lines, (ls) => {
        const first = purchaseReturn('PR000001', ls);
        const r = postPurchaseReturn(first, context(), stock(10_000));
        if (!r.ok) throw new Error(r.error.code);
        const a = postReturnAmendment(
          {
            current: purchaseReturn('PR000001-1', ls),
            previous: first,
            chain: [first.id],
            out: outOf(r.posting.movements),
          },
          context(),
          withChanges(stock(10_000), r.posting.state),
        );
        if (!a.ok) throw new Error(a.error.code);
        expect(a.posting.movements).toEqual([]);
        expect(a.posting.journal.lines.every((l) => l.accountId === '2100')).toBe(true);
      }),
    );
  });
});
