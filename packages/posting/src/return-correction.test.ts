import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { Money, PaymentMethodCode, Qty } from '@erp/domain';

import correctionCases from '../golden/post-return-correction.json';
import { postReturnCorrection, returnStock } from './return-correction';
import { postSale } from './sale';
import { runGolden, type GoldenFile } from './testing/golden';
import type {
  JournalLine,
  LedgerState,
  PostingContext,
  PostingReturnCorrection,
  PostingRole,
  PostingSale,
} from './types';

// A return or exchange corrected in the back office (posting rules §4.7, W2-54, D-164): the books take only the
// difference between the version and the one it replaces. Accounts as post-sale-correction's, with Sales Returns.

const ROLES: Partial<Record<PostingRole, string>> = {
  CASH_IN_TRANSIT: '1120',
  SUSPENSE: '1190',
  AR_CONTROL: '1200',
  INVENTORY: '1300',
  TAX_PAYABLE: '2300',
  SALES: '4100',
  SALES_RETURNS: '4110',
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
const TARGETS: Record<string, string> = { 'bank-meezan-1': '1161', 'bank-meezan-2': '1162' };

const contextOf = (o: { lockDate?: string; customer?: PostingContext['customer'] } = {}): PostingContext => ({
  accounts: { roles: ROLES, methods: METHODS, targets: TARGETS },
  lockDate: o.lockDate ?? null,
  customer: o.customer ?? null,
});

runGolden(
  correctionCases as unknown as GoldenFile<{
    correction: PostingReturnCorrection;
    state: LedgerState;
    context?: { lockDate?: string; customer?: PostingContext['customer'] };
  }>,
  (i) => postReturnCorrection(i.correction, contextOf(i.context), i.state),
);

describe("what a return's versions took out and brought back", () => {
  it('splits the movements by their line: sold lines by item, returned lines by original line and location', () => {
    const lines = new Map([
      ['rl-1', { sold: false, key: 'ol-1' }],
      ['rl-1v1', { sold: false, key: 'ol-1' }],
      ['rl-2', { sold: false, key: 'item:item-oil' }],
      ['sl-1', { sold: true, key: 'item-b' }],
    ]);
    const m = (
      sourceLineId: string,
      itemId: string,
      locationId: string,
      qtyDelta: number,
      valueDelta: number,
    ) => ({
      sourceLineId,
      itemId,
      locationId,
      qtyDelta,
      valueDelta,
    });
    expect(
      returnStock(lines, [
        m('rl-1', 'item-pads', 'loc-shop', 2000, 620000),
        // The first correction moved one to Damaged, and a cost correction (no pieces) is left out.
        m('rl-1', 'item-pads', 'loc-shop', -1000, -310000),
        m('rl-1v1', 'item-pads', 'loc-damaged', 1000, 310000),
        m('rl-1', 'item-pads', 'loc-shop', 0, 5000),
        m('rl-2', 'item-oil', 'loc-shop', 1000, 80000),
        m('sl-1', 'item-b', 'loc-shop', -1000, -400000),
        // A movement of another document's line is not this return's.
        m('other', 'item-b', 'loc-shop', -1000, -400000),
      ]),
    ).toEqual({
      out: { 'item-b': { qty: 1000, value: 400000 } },
      back: {
        'ol-1 loc-shop': { qty: 1000, value: 310000 },
        'ol-1 loc-damaged': { qty: 1000, value: 310000 },
        'item:item-oil loc-shop': { qty: 1000, value: 80000 },
      },
    });
  });
});

describe('return correction properties', () => {
  const doc = (id: string, n: number, lines: [string, number, number][], method: string, total: number) =>
    ({
      id,
      number: n === 0 ? 'D05-S000007' : `D05-S000007-${n}`,
      branchId: 'br-main',
      businessDate: '2026-12-16',
      customerId: 'cust-1',
      lines: lines.map(([key, q, refund], i) => ({
        id: `${id}-l${i}`,
        lineNo: i + 1,
        itemId: key === 'ol-1' ? 'a' : 'b',
        locationId: q % 2000 === 0 ? 'loc-shop' : 'loc-damaged',
        qty: -q as Qty,
        lineTotal: -refund as Money,
        taxAmount: 0 as Money,
        returnUnitCost: 1000 as Money,
        originalLineId: key,
      })),
      amounts: { billDiscount: 0 as Money, rounding: 0 as Money, taxTotal: 0 as Money },
      payments:
        total === 0
          ? []
          : [
              {
                method: method as PaymentMethodCode,
                amount: -total as Money,
                ...(method === 'bank_transfer' ? { bankAccountId: 'bank-meezan-1' } : {}),
              },
            ],
    }) satisfies PostingSale;

  const version = fc
    .tuple(
      fc.array(
        fc.tuple(
          fc.constantFrom('ol-1', 'ol-2'),
          fc.integer({ min: 1, max: 4 }).map((n) => n * 1000),
          fc.integer({ min: 0, max: 90_000 }),
        ),
        { maxLength: 3 },
      ),
      fc.constantFrom('cash', 'bank_transfer', 'on_account'),
    )
    .map(([lines, method]) => ({ lines, method, total: lines.reduce((s, l) => s + l[2], 0) }));
  const state: LedgerState = {
    costs: {
      a: { avgCost: 1000 as Money, onHand: 20000 as Qty },
      b: { avgCost: 1000 as Money, onHand: 20000 as Qty },
    },
    balances: {
      'loc-shop': { a: 10000 as Qty, b: 10000 as Qty },
      'loc-damaged': { a: 10000 as Qty, b: 10000 as Qty },
    },
  };
  /** What the previous version brought back: each line at the original line's cost. */
  const backOf = (v: PostingSale): PostingReturnCorrection['back'] => {
    const back: Record<string, { qty: Qty; value: Money }> = {};
    for (const l of v.lines) {
      const k = `${l.originalLineId!} ${l.locationId}`;
      const b = back[k] ?? { qty: 0 as Qty, value: 0 as Money };
      back[k] = { qty: (b.qty - l.qty) as Qty, value: (b.value - l.qty) as Money };
    }
    return back;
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

  it('every entry balances, each line is on one side, and the stock moved is what changed', () => {
    fc.assert(
      fc.property(version, version, (p, c) => {
        const previous = doc('r0', 0, p.lines, p.method, p.total);
        const current = doc('r1', 1, c.lines, c.method, c.total);
        const r = postReturnCorrection(
          { previous, current, out: {}, back: backOf(previous) },
          contextOf({ customer: { paymentTermsDays: 0 } }),
          state,
        );
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        const lines = r.posting.journal.lines;
        expect(lines.reduce((s, l) => s + l.debit, 0)).toBe(lines.reduce((s, l) => s + l.credit, 0));
        for (const l of lines) expect(l.debit === 0 || l.credit === 0).toBe(true);
        const pieces = (v: PostingSale) => v.lines.reduce((s, l) => s - l.qty, 0);
        expect(r.posting.movements.reduce((s, m) => s + m.qtyDelta, 0)).toBe(
          pieces(current) - pieces(previous),
        );
      }),
    );
  });

  it('the return and its correction leave the books as the right return made the first time (stock aside)', () => {
    fc.assert(
      fc.property(version, version, (p, c) => {
        const ctx = contextOf({ customer: { paymentTermsDays: 0 } });
        const previous = doc('r0', 0, p.lines, p.method, p.total);
        const current = doc('r1', 1, c.lines, c.method, c.total);
        const returned = postSale(previous, ctx, state);
        const corrected = postReturnCorrection(
          { previous, current, out: {}, back: backOf(previous) },
          ctx,
          state,
        );
        const right = postSale(current, ctx, state);
        expect(returned.ok && corrected.ok && right.ok).toBe(true);
        if (!returned.ok || !corrected.ok || !right.ok) return;
        const both = new Map(nets(returned.posting.journal.lines));
        for (const [k, v] of nets(corrected.posting.journal.lines)) both.set(k, (both.get(k) ?? 0) + v);
        expect(new Map([...both].filter(([, v]) => v !== 0))).toEqual(nets(right.posting.journal.lines));
      }),
    );
  });
});
