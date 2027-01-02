import { money, qty, type AnySaleDocument } from '@erp/domain';
import { BillPrint, type PrintJob } from '@erp/print/bill';
import { cleanup, render } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import { i18n } from '../i18n';

// The counter's printed bill, recorded for every kind of bill (W2-74 plan part B). Taken from the bill as the counter
// printed it before its code was shared with the back office, so the move can't change it by a dot (D-127). A recording
// changes only together with a decision to change the printed bill.

const line = (over: Record<string, unknown> = {}) => ({
  lineNo: 1,
  itemId: 'i-brpd',
  qty: qty(1000),
  listPrice: money(450000),
  floorPrice: null,
  unitPrice: money(450000),
  lineDiscount: money(0),
  billShare: money(0),
  lineTotal: money(450000),
  ...over,
});
const hose = (over: Record<string, unknown> = {}) =>
  line({
    lineNo: 2,
    itemId: 'i-hose',
    qty: qty(1500),
    listPrice: money(33300),
    unitPrice: money(33300),
    lineTotal: money(49950),
    ...over,
  });
const back = (over: Record<string, unknown> = {}) =>
  line({
    qty: qty(-1000),
    listPrice: null,
    lineTotal: money(-450000),
    returnOf: { documentId: 'o1', number: 'C03-S000400', lineNo: 1 },
    reason: 'wrong_part',
    condition: 'resellable',
    note: null,
    ...over,
  });
const amounts = (over: Record<string, unknown> = {}) => ({
  subtotal: money(499950),
  lineDiscountTotal: money(0),
  billDiscount: money(0),
  rounding: money(50),
  taxTotal: money(0),
  total: money(500000),
  ...over,
});
const cash = (amount: number, received: number | null, change: number | null) => ({
  method: 'cash',
  amount: money(amount),
  cashReceived: received,
  changeDue: change,
  reference: null,
});
const sale = (over: Record<string, unknown> = {}) =>
  ({
    version: 1,
    kind: 'sale',
    id: 'd1',
    number: 'C03-S000412',
    createdAt: '2026-11-02T10:15:30.000Z',
    businessDate: '2026-11-02',
    lines: [line(), hose()],
    amounts: amounts(),
    payments: [cash(500000, 500000, 0)],
    cashDue: money(500000),
    ...over,
  }) as unknown as AnySaleDocument;
const returned = (over: Record<string, unknown> = {}) =>
  sale({
    version: 2,
    kind: 'return',
    number: 'C03-S000431',
    returnOf: { id: 'o1', number: 'C03-S000400', businessDate: '2026-11-01' },
    lines: [back()],
    amounts: amounts({
      subtotal: money(0),
      returnTotal: money(450000),
      rounding: money(0),
      total: money(-450000),
    }),
    payments: [{ ...cash(-450000, null, null) }],
    cashDue: money(-450000),
    ...over,
  });
const labour = (amount: number, over: Record<string, unknown> = {}) => ({
  lineNo: 3,
  fitterId: 'f-akram',
  amount: money(amount),
  ...over,
});

const job = (document: AnySaleDocument, over: Partial<PrintJob> = {}): PrintJob => ({
  document,
  profile: null,
  shopName: 'Delux City Auto Corner',
  headerLines: ['Shop 14, Auto Market', '021-1234567'],
  items: {
    'i-brpd': { code: 'BRPD001', name: 'BRAKE PADS FRONT COROLLA', unit: 'PCS' },
    'i-hose': { code: 'HOSE001', name: 'FUEL HOSE 8MM', unit: 'METER' },
  },
  fitters: { 'f-akram': 'Akram' },
  sellerName: 'Sara',
  customer: null,
  methodNames: { cash: 'Cash', jazzcash: 'JazzCash', bank: 'Bank transfer', on_account: 'On account' },
  bankNames: { bm: 'Meezan 3' },
  money: { locale: 'en-PK', currency: 'PKR', minorUnits: 2 },
  timeZone: 'Asia/Karachi',
  reprint: null,
  ...over,
});
const A4 = { paperFormat: 'a4', copies: 2, policyText: 'No returns on electrical parts.' };
const profile = (over: Record<string, unknown> = {}) =>
  ({
    id: 'p1',
    name: 'Laser',
    codeType: 'barcode',
    headerLines: [],
    ...A4,
    ...over,
  }) as unknown as PrintJob['profile'];
const VOID = {
  number: 'C03-V000002',
  at: '2026-11-02T11:00:00.000Z',
  by: 'Sara',
  approvedBy: 'Asif Khan',
  reason: 'Wrong item',
};

const BILLS: Record<string, PrintJob> = {
  'a sale paid in cash, with rounding': job(sale({ payments: [cash(500000, 600000, 100000)] })),
  'two payments: cash and one with a reference': job(
    sale({
      payments: [
        cash(300000, 300000, 0),
        { method: 'jazzcash', amount: money(200000), cashReceived: null, changeDue: null, reference: 'JC-1' },
      ],
      cashDue: money(300000),
    }),
    { customer: { code: 'C0042', name: 'Khan Motors' } },
  ),
  'a payment into a named bank': job(
    sale({
      payments: [
        {
          method: 'bank',
          amount: money(500000),
          cashReceived: null,
          changeDue: null,
          reference: 'TT 88',
          bankAccountId: 'bm',
        },
      ],
      cashDue: money(0),
    }),
  ),
  'a line below its list, one above it, and a bill discount': job(
    sale({
      lines: [
        line({
          qty: qty(2000),
          unitPrice: money(420000),
          lineDiscount: money(60000),
          billShare: money(2350),
          lineTotal: money(837650),
        }),
        hose({ unitPrice: money(35000), billShare: money(150), lineTotal: money(52350) }),
      ],
      amounts: amounts({
        subtotal: money(892500),
        lineDiscountTotal: money(60000),
        billDiscount: money(2500),
        rounding: money(0),
        total: money(890000),
      }),
      payments: [cash(890000, 890000, 0)],
      cashDue: money(890000),
    }),
  ),
  'a lower price, a discount off a lower price, and one off the list price (W2-79)': job(
    sale({
      lines: [
        line({
          unitPrice: money(420000),
          rate: money(420000),
          lineDiscount: money(30000),
          lineTotal: money(420000),
        }),
        line({
          lineNo: 2,
          unitPrice: money(410000),
          rate: money(420000),
          lineDiscount: money(40000),
          lineTotal: money(410000),
        }),
        line({ lineNo: 3, unitPrice: money(440000), lineDiscount: money(10000), lineTotal: money(440000) }),
      ],
      amounts: amounts({
        subtotal: money(1350000),
        lineDiscountTotal: money(80000),
        rounding: money(0),
        total: money(1270000),
      }),
      payments: [cash(1270000, 1270000, 0)],
      cashDue: money(1270000),
    }),
  ),
  'Labour Charges, one by a fitter not known here': job(
    sale({
      labour: [labour(150000), labour(50000, { lineNo: 4, fitterId: 'f-new' })],
      amounts: amounts({ labourTotal: money(200000), total: money(700000) }),
      payments: [cash(700000, 700000, 0)],
      cashDue: money(700000),
    }),
  ),
  'an item gone from the counter, and one with no unit kept': job(sale(), {
    items: { 'i-brpd': { code: 'BRPD001', name: 'BRAKE PADS FRONT COROLLA' } },
  }),
  'a cash due with paisa has no code': job(sale({ cashDue: money(499950) })),
  'a bill issued again after a void': job(sale({ reissueOf: { id: 'o9', number: 'C03-S000411' } })),
  'a reprint': job(sale(), { reprint: { at: '2026-11-02T11:00:00.000Z', by: 'Asif Khan', counter: 'C02' } }),
  'a voided bill, printed again': job(sale(), {
    voided: VOID,
    reprint: { at: '2026-11-03T06:00:00.000Z', by: 'Sara', counter: 'C03' },
  }),
  'a return paid out at the desk': job(returned()),
  'a return credited to the account': job(
    returned({
      payments: [
        {
          method: 'on_account',
          amount: money(-450000),
          cashReceived: null,
          changeDue: null,
          reference: null,
        },
      ],
      cashDue: money(0),
    }),
    { customer: { code: 'C0042', name: 'Khan Motors' } },
  ),
  'a return refunded by another method, defective': job(
    returned({
      lines: [back({ reason: 'defective', condition: 'defective' })],
      payments: [
        { method: 'jazzcash', amount: money(-450000), cashReceived: null, changeDue: null, reference: 'R-7' },
      ],
      cashDue: money(0),
    }),
  ),
  'a return without a receipt': job(returned({ returnOf: null, noReceipt: { ref: null } })),
  'a return of an old bill': job(returned({ returnOf: null, noReceipt: { ref: '4471' } })),
  'a return with Labour Charges refunded': job(
    returned({
      labour: [labour(-150000, { lineNo: 2 })],
      amounts: amounts({
        subtotal: money(0),
        returnTotal: money(450000),
        labourTotal: money(-150000),
        rounding: money(0),
        total: money(-600000),
      }),
      payments: [cash(-600000, null, null)],
      cashDue: money(-600000),
    }),
  ),
  'an exchange the customer pays on': job(
    returned({
      kind: 'exchange',
      lines: [back({ unitPrice: money(33300), lineTotal: money(-33300) }), line({ lineNo: 2 })],
      amounts: amounts({
        subtotal: money(450000),
        returnTotal: money(33300),
        rounding: money(0),
        total: money(416700),
      }),
      payments: [cash(416700, 420000, 3300)],
      cashDue: money(416700),
    }),
  ),
  'a corrected bill with more to pay': job(sale({ number: 'C03-S000412-1' }), {
    corrected: { replaces: 'C03-S000412', paidBefore: money(450000), cashDue: money(50000) },
  }),
  'a corrected bill with cash given back': job(sale({ number: 'C03-S000412-1' }), {
    corrected: { replaces: 'C03-S000412', paidBefore: money(550000), cashDue: money(-50000) },
  }),
  'a corrected return': job(returned({ number: 'C03-S000431-1' }), {
    corrected: {
      replaces: 'C03-S000431',
      paidBefore: money(-400000),
      cashDue: money(-50000),
      isReturn: true,
    },
  }),
  'two copies on A4, with a policy of its own': job(sale(), { profile: profile() }),
  'a thermal profile prints the A4 page': job(sale(), {
    profile: profile({ paperFormat: 'thermal_80', copies: 1, policyText: null }),
  }),
  'A5 as the shop has it': job(sale(), { profile: profile({ paperFormat: 'a5', copies: 1 }) }),
  'a bill with a note (W2-75)': job(
    sale({ note: 'Deliver to House 14-B, Block 5, Gulshan-e-Iqbal. Call before coming.' }),
  ),
  'a return with a note (W2-75)': job(returned({ note: 'Pads didn’t fit the 2016 model.' })),
};

afterEach(cleanup);

describe('the counter’s printed bill, as recorded', () => {
  it.each(Object.entries(BILLS))('%s', (_, j) => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <BillPrint job={j} />
      </I18nextProvider>,
    );
    expect(container.textContent).not.toMatch(/\b(print|return)\.\w/);
    expect(container.firstChild).toMatchSnapshot();
  });
});
