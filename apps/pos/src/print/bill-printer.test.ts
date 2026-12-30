import type { AnySaleDocument, Money } from '@erp/domain';
import type { PrintJob } from '@erp/print/bill';
import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';

import type { CheckoutSettings, PaymentMethodRow } from '../db/checkout';
import { billPrinter } from './bill-printer';

// A bill paid by a method that has been hidden since (W2-69, D-177) prints its name and its bank as before. The bank is
// named only where the cashier chose it (W2-23, D-131): by the method paid with, not by any method that has that bank.

const method = (
  code: PaymentMethodRow['code'],
  name: string,
  bankOptions: PaymentMethodRow['bankOptions'] = [],
): PaymentMethodRow => ({
  id: `m-${code}`,
  code,
  name,
  isCash: code === 'cash',
  requiresReference: code !== 'cash',
  sort: 1,
  banks: bankOptions.map((b) => b.id),
  bankOptions,
});
const CASH = method('cash', 'Cash');
const RAAST = method('raast', 'Raast', [
  { id: 'b1', name: 'Meezan 1' },
  { id: 'b2', name: 'Soneri' },
]);
const SETTINGS: CheckoutSettings = {
  increment: 100 as Money,
  timeZone: 'Asia/Karachi',
  cutoffHour: 4,
  labourLimit: 0 as Money,
  methods: [CASH],
  known: [CASH, RAAST],
  printProfile: null,
  receiptHeader: [],
};

const TRANSFER = method('bank_transfer', 'Bank transfer', [
  { id: 'b3', name: 'HBL' },
  { id: 'b1', name: 'Meezan 1' },
]);

/** What the counter prints for a bill paid by one method into one bank. */
const printedWith = (settings: CheckoutSettings, code: string, bankAccountId: string): PrintJob => {
  const jobs: PrintJob[] = [];
  const { printDocument } = billPrinter({
    counter: {
      print: (job: PrintJob) => void jobs.push(job),
    } as unknown as Parameters<typeof billPrinter>[0]['counter'],
    settings,
    shopName: 'Shop',
    money: { locale: 'en-PK', currency: 'PKR', minorUnits: 2 },
    timeZone: 'Asia/Karachi',
    customers: [],
    fitters: {},
    deviceCode: 'C01',
    user: { id: 'u1', fullName: 'Asif Khan' } as Parameters<typeof billPrinter>[0]['user'],
    nameOf: (id) => id,
    t: ((key: string) => key) as unknown as TFunction,
  });
  const document = { customerId: null, sellerId: 'u1', payments: [{ method: code, bankAccountId }] };
  printDocument(document as unknown as AnySaleDocument, {}, null);
  return jobs[0]!;
};

describe('printing a bill paid by a hidden method', () => {
  it('has the method’s name and the bank the cashier chose', () => {
    const job = printedWith(SETTINGS, 'raast', 'b2');
    expect(job.methodNames).toEqual({ cash: 'Cash', raast: 'Raast' });
    expect(job.bankNames).toEqual({ b2: 'Soneri' });
  });
});

describe('the bank on a bill', () => {
  // Raast has HBL alone; Bank transfer has it too, beside Meezan 1.
  const known = [CASH, method('raast', 'Raast', [{ id: 'b3', name: 'HBL' }]), TRANSFER];

  it('is named when the method has more than one to choose from', () => {
    expect(printedWith({ ...SETTINGS, known }, 'bank_transfer', 'b3').bankNames).toEqual({ b3: 'HBL' });
  });

  it('is not named when the method has only that one, though another method shares it', () => {
    expect(printedWith({ ...SETTINGS, known }, 'raast', 'b3').bankNames).toEqual({});
  });
});
