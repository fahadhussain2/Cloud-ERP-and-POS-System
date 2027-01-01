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
    before?: SaleVersion['payments'];
  }>,
  (i) => correctedPayments({ before: [], ...i }),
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

  // A bank's own money, whatever the bill says it was paid by: give-backs are in cash here.
  const atBank = (payments: SaleVersion['payments']) => {
    const out = new Map<string, number>();
    for (const p of payments)
      if (p.method !== 'cash' && p.method !== 'on_account') {
        const key = `${p.method} ${p.bankAccountId ?? '-'}`;
        out.set(key, (out.get(key) ?? 0) + p.amount);
      }
    return out;
  };
  /** `before` corrected to be paid by `tenders`, each bank asked about answered by `yes` (given back in cash). */
  const corrected = (before: SaleVersion, tenders: SaleVersion['payments'], yes: readonly boolean[]) => {
    const changes = saleVersionChanges(before, { ...before, payments: tenders });
    const answers: BankAnswer[] = changes.asked.map((a, i) => ({
      method: a.method,
      bankAccountId: a.bankAccountId,
      received: yes[i] ?? false,
      giveBack: (yes[i] ?? false) ? { via: 'cash' } : null,
    }));
    const out = correctedPayments({ before: before.payments, tenders, asked: changes.asked, answers });
    if (!out.ok) throw new Error(out.problem);
    return { changes, answers, version: { ...before, payments: out.payments } };
  };
  const yesNo = fc.array(fc.boolean(), { minLength: 6, maxLength: 6 });

  it('corrected again with the payment as it was: nothing changed, nothing asked, and the same money stored', () => {
    fc.assert(
      fc.property(version, version, yesNo, (v0, next, yes) => {
        const v1 = corrected(v0, next.payments, yes).version;
        const again = corrected(v1, next.payments, []);
        expect(again.changes.asked).toEqual([]);
        expect(again.changes.payments).toEqual([]);
        const money = (v: SaleVersion, method: string) =>
          v.payments.filter((p) => p.method === method).reduce((s, p) => s + p.amount, 0);
        expect(money(again.version, 'cash')).toBe(money(v1, 'cash'));
        expect(atBank(again.version.payments)).toEqual(atBank(v1.payments));
      }),
    );
  });

  it('corrected twice: a bank keeps what it has, unless the answer is No or the customer paid it more', () => {
    fc.assert(
      fc.property(version, version, version, yesNo, yesNo, (v0, second, third, yes1, yes2) => {
        const v1 = corrected(v0, second.payments, yes1).version;
        const { version: v2, answers } = corrected(v1, third.payments, yes2);
        expect(v2.payments.reduce((s, p) => s + p.amount, 0)).toBe(
          third.payments.reduce((s, p) => s + p.amount, 0),
        );
        const had = atBank(v1.payments);
        const paid = atBank(third.payments);
        const refused = new Set(
          answers.filter((a) => !a.received).map((a) => `${a.method} ${a.bankAccountId ?? '-'}`),
        );
        for (const [key, amount] of atBank(v2.payments))
          if (!refused.has(key)) expect(amount).toBe(Math.max(had.get(key) ?? 0, paid.get(key) ?? 0));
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
        const out = correctedPayments({ before: before.payments, tenders, asked, answers });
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
