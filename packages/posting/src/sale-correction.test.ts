import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { money, type Money, type PaymentMethodCode, type Qty } from '@erp/domain';

import correctionCases from '../golden/post-sale-correction.json';
import { postSale } from './sale';
import { correctedLineCost, postSaleCorrection, saleOut } from './sale-correction';
import { runGolden, type GoldenFile } from './testing/golden';
import type {
  JournalLine,
  LedgerState,
  PostingContext,
  PostingRole,
  PostingSale,
  PostingSaleCorrection,
} from './types';

// A bill corrected in the back office (posting rules §4.6, W2-50, D-159): the books take only the difference between
// the version and the one it replaces. Accounts as post-sale.json's.

const ROLES: Partial<Record<PostingRole, string>> = {
  CASH_IN_TRANSIT: '1120',
  SUSPENSE: '1190',
  AR_CONTROL: '1200',
  INVENTORY: '1300',
  TAX_PAYABLE: '2300',
  SALES: '4100',
  SALES_DISCOUNT: '4120',
  ROUNDING: '4210',
  COGS: '5100',
  LABOUR_PAYABLE: '2150',
};
const METHODS: Partial<Record<PaymentMethodCode, string | null>> = {
  cash: null,
  bank_transfer: '1160',
  raast: '1160',
  jazzcash: '1170',
  easypaisa: '1171',
  card: '1180',
  on_account: null,
};
const TARGETS: Record<string, string> = {
  'bank-meezan-1': '1161',
  'bank-meezan-2': '1162',
};

const contextOf = (o: { lockDate?: string; customer?: PostingContext['customer'] } = {}): PostingContext => ({
  accounts: { roles: ROLES, methods: METHODS, targets: TARGETS },
  lockDate: o.lockDate ?? null,
  customer: o.customer ?? null,
});

runGolden(
  correctionCases as unknown as GoldenFile<{
    correction: PostingSaleCorrection;
    state: LedgerState;
    context?: { lockDate?: string; customer?: PostingContext['customer'] };
  }>,
  (i) => postSaleCorrection(i.correction, contextOf(i.context), i.state),
);

describe('what the versions took out of stock', () => {
  it('sums pieces and value by item, leaving out cost corrections', () => {
    expect(
      saleOut([
        { itemId: 'a', qtyDelta: -2000, valueDelta: -620000 },
        { itemId: 'b', qtyDelta: -1000, valueDelta: -40000 },
        { itemId: 'a', qtyDelta: 1000, valueDelta: 310000 },
        { itemId: 'a', qtyDelta: 0, valueDelta: 10000 },
      ]),
    ).toEqual({ a: { qty: 1000, value: 310000 }, b: { qty: 1000, value: 40000 } });
  });
});

describe('correction properties', () => {
  const sale = (id: string, n: number, lines: [string, number, number][], payments: [string, number][]) =>
    ({
      id,
      number: n === 0 ? 'C02-S000412' : `C02-S000412-${n}`,
      branchId: 'br-main',
      businessDate: '2026-12-16',
      customerId: 'cust-1',
      lines: lines.map(([itemId, q, total], i) => ({
        id: `${id}-l${i}`,
        lineNo: i + 1,
        itemId,
        locationId: 'loc-shop',
        qty: q as Qty,
        lineTotal: total as Money,
        taxAmount: 0 as Money,
      })),
      amounts: { billDiscount: 0 as Money, rounding: 0 as Money, taxTotal: 0 as Money },
      payments: payments.map(([method, amount]) => ({
        method: method as PaymentMethodCode,
        amount: amount as Money,
        ...(method === 'bank_transfer' ? { bankAccountId: 'bank-meezan-1' } : {}),
      })),
    }) satisfies PostingSale;

  const version = fc
    .tuple(
      fc.array(
        fc.tuple(
          fc.constantFrom('a', 'b', 'c'),
          fc.integer({ min: 1, max: 4 }).map((n) => n * 1000),
          fc.integer({ min: 0, max: 90_000 }),
        ),
        { minLength: 1, maxLength: 3 },
      ),
      fc.constantFrom('cash', 'bank_transfer', 'on_account'),
    )
    .map(([lines, method]) => ({
      lines,
      payments: [[method, lines.reduce((s, l) => s + l[2], 0)]] as [string, number][],
    }));
  const state: LedgerState = {
    costs: { a: { avgCost: 1000 as Money, onHand: 9000 as Qty } },
    balances: { 'loc-shop': { a: 9000 as Qty } },
  };
  const out = {
    a: { qty: 12000 as Qty, value: 12000 as Money },
    b: { qty: 12000 as Qty, value: 0 as Money },
  };

  /** Net debit per account and party, leaving out stock (its cost depends on the average's date). */
  const nets = (lines: readonly JournalLine[]) => {
    const m = new Map<string, number>();
    for (const l of lines) {
      if (l.accountId === '1300' || l.accountId === '5100') continue;
      const k = `${l.accountId} ${l.partyId ?? '-'}`;
      m.set(k, (m.get(k) ?? 0) + l.debit - l.credit);
    }
    return new Map([...m].filter(([, v]) => v !== 0));
  };

  it('every entry balances, and each line is on one side', () => {
    fc.assert(
      fc.property(version, version, (p, c) => {
        const r = postSaleCorrection(
          {
            previous: sale('s0', 0, p.lines, p.payments),
            current: sale('s1', 1, c.lines, c.payments),
            out,
          },
          contextOf({ customer: { paymentTermsDays: 0 } }),
          state,
        );
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        const lines = r.posting.journal.lines;
        expect(lines.reduce((s, l) => s + l.debit, 0)).toBe(lines.reduce((s, l) => s + l.credit, 0));
        for (const l of lines) expect(l.debit === 0 || l.credit === 0).toBe(true);
      }),
    );
  });

  it('the sale and its correction leave the books as the right bill sold the first time (stock aside)', () => {
    fc.assert(
      fc.property(version, version, (p, c) => {
        const ctx = contextOf({ customer: { paymentTermsDays: 0 } });
        const previous = sale('s0', 0, p.lines, p.payments);
        const current = sale('s1', 1, c.lines, c.payments);
        const sold = postSale(previous, ctx, state);
        const corrected = postSaleCorrection({ previous, current, out }, ctx, state);
        const right = postSale(current, ctx, state);
        expect(sold.ok && corrected.ok && right.ok).toBe(true);
        if (!sold.ok || !corrected.ok || !right.ok) return;
        const both = new Map(nets(sold.posting.journal.lines));
        for (const [k, v] of nets(corrected.posting.journal.lines)) both.set(k, (both.get(k) ?? 0) + v);
        expect(new Map([...both].filter(([, v]) => v !== 0))).toEqual(nets(right.posting.journal.lines));
      }),
    );
  });
});

describe('correctedLineCost (W2-50: a return of a corrected version)', () => {
  const m = (itemId: string, qtyDelta: number, valueDelta: number, avgCostAfter: number | null = 1) => ({
    itemId,
    qtyDelta,
    valueDelta,
    avgCostAfter: avgCostAfter === null ? null : money(avgCostAfter),
  });

  it('is what the versions took out, value over pieces; cost corrections and other items left out', () => {
    // Sold 2 at Rs 800, then the correction added a third at Rs 830 and settled a shortfall of Rs 5 (qty 0).
    expect(
      correctedLineCost('oil', [
        m('oil', -2000, -160000),
        m('oil', -1000, -83000),
        m('oil', 0, 500),
        m('flt', -1000, -9),
      ]),
    ).toEqual({ unitCost: 81000, avgCostAfter: 81000 });
  });

  it('is undefined before any version posted, and 0 when nothing had a cost or nothing is out', () => {
    expect(correctedLineCost('oil', [m('flt', -1000, -9)])).toBeUndefined();
    expect(correctedLineCost('oil', [m('oil', -1000, 0, null)])).toEqual({ unitCost: 0, avgCostAfter: null });
    expect(correctedLineCost('oil', [m('oil', -1000, -80000), m('oil', 1000, 80000)])).toEqual({
      unitCost: 0,
      avgCostAfter: null,
    });
  });
});
