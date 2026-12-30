import type { AnySaleDocument, Money } from '@erp/domain';
import type { PrintJob } from '@erp/print/bill';
import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';

import type { CheckoutSettings, PaymentMethodRow } from '../db/checkout';
import { billPrinter } from './bill-printer';

// A bill paid by a method that has been hidden since (W2-69, D-177) prints its name and its bank as before.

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

describe('printing a bill paid by a hidden method', () => {
  it('has the method’s name and the bank the cashier chose', () => {
    const jobs: PrintJob[] = [];
    const { printDocument } = billPrinter({
      counter: {
        print: (job: PrintJob) => void jobs.push(job),
      } as unknown as Parameters<typeof billPrinter>[0]['counter'],
      settings: SETTINGS,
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
    printDocument({ customerId: null, sellerId: 'u1' } as unknown as AnySaleDocument, {}, null);
    expect(jobs[0]!.methodNames).toEqual({ cash: 'Cash', raast: 'Raast' });
    expect(jobs[0]!.bankNames).toEqual({ b1: 'Meezan 1', b2: 'Soneri' });
  });
});
