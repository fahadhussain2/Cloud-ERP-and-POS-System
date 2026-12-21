import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import paymentCases from '../golden/corrected-payments.json';
import problemCases from '../golden/correction-problems.json';
import returnChangeCases from '../golden/return-version-changes.json';
import changeCases from '../golden/sale-version-changes.json';
import {
  CORRECTION_REASONS,
  RETURN_CORRECTION_REASONS,
  correctedPayments,
  correctionProblems,
  correctionReasonProblem,
  replacedNumber,
  returnVersionChanges,
  saleVersionChanges,
  type AskedPayment,
  type BankAnswer,
  type CorrectionCheckInput,
  type ReturnVersion,
  type SaleVersion,
  type CorrectionTender,
} from './sale-correction';
import { runGolden, type GoldenFile } from './testing/golden';

// Correcting a bill in the back office (W2-50, D-159): when it may be corrected, what changed between the two
// versions, and the payments the new version stores once the banks are answered.

runGolden(problemCases as unknown as GoldenFile<CorrectionCheckInput>, correctionProblems);
runGolden(changeCases as unknown as GoldenFile<{ before: SaleVersion; after: SaleVersion }>, (i) =>
  saleVersionChanges(i.before, i.after),
);
runGolden(
  paymentCases as unknown as GoldenFile<{
    tenders: CorrectionTender[];
    asked: AskedPayment[];
    answers: BankAnswer[];
  }>,
  correctedPayments,
);
// W2-54 (D-164): a return or exchange.
runGolden(returnChangeCases as unknown as GoldenFile<{ before: ReturnVersion; after: ReturnVersion }>, (i) =>
  returnVersionChanges(i.before, i.after),
);

describe('the reason', () => {
  it('is one of the reasons, with a note for Other', () => {
    expect(CORRECTION_REASONS).toEqual([
      'wrong_item',
      'wrong_price',
      'wrong_payment',
      'wrong_customer',
      'wrong_labour',
      'other',
    ]);
    expect(correctionReasonProblem('wrong_item', null)).toBeNull();
    expect(correctionReasonProblem('wrong_item', 'two sets, not one')).toBeNull();
    expect(correctionReasonProblem('other', null)).toBe('note_required');
    expect(correctionReasonProblem('other', '   ')).toBe('note_required');
    expect(correctionReasonProblem('other', 'customer brought it back the same hour')).toBeNull();
    expect(correctionReasonProblem('lost', null)).toBe('reason_invalid');
    expect(correctionReasonProblem('wrong_item', 'x'.repeat(201))).toBe('note_too_long');
  });

  it('for a return or exchange: the same, with Wrong condition and without Wrong customer (W2-54)', () => {
    expect(RETURN_CORRECTION_REASONS).toEqual([
      'wrong_item',
      'wrong_price',
      'wrong_payment',
      'wrong_labour',
      'wrong_condition',
      'other',
    ]);
    expect(correctionReasonProblem('wrong_condition', null, 'return')).toBeNull();
    expect(correctionReasonProblem('wrong_condition', null)).toBe('reason_invalid');
    expect(correctionReasonProblem('wrong_customer', null, 'return')).toBe('reason_invalid');
    expect(correctionReasonProblem('other', null, 'return')).toBe('note_required');
  });
});

describe('version change properties', () => {
  const method = fc.constantFrom('cash', 'bank_transfer', 'jazzcash', 'on_account');
  const version = fc.record({
    customerId: fc.constantFrom(null, 'cust-1'),
    lines: fc.array(
      fc.record({
        itemId: fc.constantFrom('a', 'b', 'c'),
        qty: fc.integer({ min: 1, max: 5 }).map((n) => n * 1000),
        unitPrice: fc.integer({ min: 0, max: 50_000 }),
      }),
      { maxLength: 4 },
    ),
    billDiscount: fc.constant(0),
    labour: fc.array(
      fc.record({ fitterId: fc.constantFrom('f1', 'f2'), amount: fc.integer({ min: 1, max: 9_000 }) }),
      { maxLength: 2 },
    ),
    payments: fc.array(
      fc.record({
        method,
        bankAccountId: fc.constantFrom(null, 'bank-1', 'bank-2'),
        amount: fc.integer({ min: 1, max: 90_000 }),
      }),
      { minLength: 1, maxLength: 3 },
    ),
    total: fc.integer({ min: 0, max: 200_000 }),
  }) as fc.Arbitrary<SaleVersion>;

  it('pieces: before − removed + added = after, and never both removed and added', () => {
    fc.assert(
      fc.property(version, version, (before, after) => {
        for (const c of saleVersionChanges(before, after).items) {
          expect(c.before - c.removed + c.added).toBe(c.after);
          expect(c.removed === 0 || c.added === 0).toBe(true);
        }
      }),
    );
  });

  it('a version compared with itself is unchanged, with nothing for the desk', () => {
    fc.assert(
      fc.property(version, (v) => {
        const c = saleVersionChanges(v, v);
        expect(c.unchanged).toBe(true);
        expect(c.cash).toBe(0);
        expect(c.asked).toEqual([]);
      }),
    );
  });

  it('the stored payments add up to the tenders, whatever the answers', () => {
    fc.assert(
      fc.property(version, version, fc.array(fc.boolean(), { maxLength: 6 }), (before, after, yes) => {
        const tenders = after.payments.filter((p) => p.amount > 0);
        const asked = saleVersionChanges(before, { ...after, payments: tenders }).asked;
        const answers: BankAnswer[] = asked.map((a, i) => ({
          method: a.method,
          bankAccountId: a.bankAccountId,
          received: yes[i] ?? false,
          giveBack: (yes[i] ?? false) ? { via: 'cash' } : null,
        }));
        const out = correctedPayments({ tenders, asked, answers });
        expect(out.ok).toBe(true);
        if (out.ok)
          expect(out.payments.reduce((s, p) => s + p.amount, 0)).toBe(
            tenders.reduce((s, p) => s + p.amount, 0),
          );
      }),
    );
  });
});

describe('replacedNumber (part C)', () => {
  it('reads the version a correction replaces from its number', () => {
    expect(replacedNumber('C03-S000412-1')).toBe('C03-S000412');
    expect(replacedNumber('C03-S000412-2')).toBe('C03-S000412-1');
    expect(replacedNumber('C03-S000412-10')).toBe('C03-S000412-9');
    expect(replacedNumber('C03-S000412')).toBeNull();
    expect(replacedNumber('D01-H000004')).toBeNull();
    expect(replacedNumber('C03-S000412-0')).toBeNull();
  });
});

describe('return version change properties (W2-54)', () => {
  const version = fc
    .record({
      returned: fc.array(
        fc.record({
          key: fc.constantFrom('line-1', 'line-2', 'item:item-oil'),
          itemId: fc.constantFrom('item-a', 'item-b'),
          qty: fc.integer({ min: 1, max: 3 }).map((n) => n * 1000),
          condition: fc.constantFrom('resellable' as const, 'defective' as const),
          reason: fc.constantFrom('wrong_part' as const, 'defective' as const),
          refund: fc.integer({ min: 0, max: 90_000 }),
        }),
        { maxLength: 3 },
      ),
      method: fc.constantFrom('cash' as const, 'raast' as const, 'on_account' as const),
    })
    .map(({ returned, method }): ReturnVersion => {
      const refund = returned.reduce((t, r) => t + r.refund, 0);
      return {
        customerId: 'cust-1',
        returned,
        sold: [],
        billDiscount: 0,
        labour: [],
        payments: refund === 0 ? [] : [{ method, bankAccountId: null, amount: -refund }],
        total: -refund,
      };
    });

  it('a version against itself is unchanged and asks nothing', () => {
    fc.assert(
      fc.property(version, (v) => {
        const c = returnVersionChanges(v, JSON.parse(JSON.stringify(v)) as ReturnVersion);
        expect(c.unchanged).toBe(true);
        expect(c.asked).toEqual([]);
        expect(c.cash).toBe(0);
      }),
    );
  });

  it("the desk's difference is the new cash less the old, and a refund lowered by Raast is asked as sent", () => {
    fc.assert(
      fc.property(version, version, (b, a) => {
        const cashOf = (v: ReturnVersion) =>
          v.payments.filter((p) => p.method === 'cash').reduce((t, p) => t + p.amount, 0);
        const c = returnVersionChanges(b, a);
        expect(c.cash).toBe(cashOf(a) - cashOf(b));
        for (const q of c.asked) expect(q).toMatchObject({ method: 'raast', direction: 'sent' });
      }),
    );
  });
});
