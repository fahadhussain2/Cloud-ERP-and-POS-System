import { describe, expect, it } from 'vitest';

import paymentBankCases from '../golden/payment-bank.json';
import quickCashCases from '../golden/quick-cash.json';
import settleCases from '../golden/tender-settle.json';
import tenderCases from '../golden/tender.json';
import { money } from './money';
import {
  checkTender,
  needsBankChoice,
  paymentBank,
  quickCash,
  settleTender,
  type MethodBanks,
  type Tender,
} from './tender';
import { runGolden, type GoldenFile } from './testing/golden';
import { BANKED_METHODS, DELUX_METHODS, withoutReference } from './testing/methods';

interface TenderInput {
  total: number;
  increment?: number;
  hasCreditCustomer?: boolean;
  /** The methods with their banks (W2-23): as a counter checks; without, as the server's tender check does. */
  banked?: boolean;
  /** No method asks for a reference (W2-78, D-187). */
  optionalReference?: boolean;
  tender: Tender;
}

// Tenders go in as they are: the JSON amounts are already whole minor units.
const methodsOf = (i: TenderInput) => (i.banked === true ? BANKED_METHODS : DELUX_METHODS);
const input = (i: TenderInput) => ({
  total: money(i.total),
  increment: money(i.increment ?? 100),
  methods: i.optionalReference === true ? withoutReference(methodsOf(i)) : methodsOf(i),
  tender: i.tender,
  hasCreditCustomer: i.hasCreditCustomer ?? false,
});

runGolden(tenderCases as unknown as GoldenFile<TenderInput>, (i) => checkTender(input(i)));

runGolden(settleCases as unknown as GoldenFile<TenderInput>, (i) => settleTender(input(i)));

runGolden(quickCashCases as GoldenFile<{ total: number; unit: number }>, (i) =>
  quickCash(money(i.total), money(i.unit)),
);

runGolden(paymentBankCases as unknown as GoldenFile<{ method: MethodBanks; named: string | null }>, (i) =>
  paymentBank(i.method, i.named),
);

describe('needsBankChoice (W2-23)', () => {
  it('only a method with more than one bank asks the cashier which', () => {
    const by = (code: string) => BANKED_METHODS.find((m) => m.code === code)!;
    expect(needsBankChoice(by('bank_transfer'))).toBe(true);
    expect(needsBankChoice(by('jazzcash'))).toBe(false);
    expect(needsBankChoice(by('easypaisa'))).toBe(false);
    expect(needsBankChoice(by('cash'))).toBe(false);
    expect(needsBankChoice(DELUX_METHODS[1]!)).toBe(false);
  });
});
