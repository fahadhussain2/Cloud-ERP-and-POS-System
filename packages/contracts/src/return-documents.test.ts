import { describe, expect, it } from 'vitest';

import returnDocuments from '../../domain/golden/return-document.json';
import { SaleDocumentV1, SaleDocumentV2 } from './documents';

// The return's wire schema (SaleDocumentV2, sync spec §6.1, POS spec §19, W1-13): every return or exchange the domain
// builds passes, a malformed one doesn't, and a plain sale stays version 1.

const built = returnDocuments.cases.flatMap((c) => ('expected' in c ? [c.expected] : []));
const first = () => structuredClone(built[0]!) as unknown as Record<string, unknown> & { lines: object[] };

describe('SaleDocumentV2', () => {
  it('takes every return and exchange the domain builds', () => {
    expect(built.length).toBeGreaterThan(8);
    for (const d of built) expect(SaleDocumentV2.safeParse(d).success, d.kind).toBe(true);
  });

  it('is not a version 1 sale', () => {
    for (const d of built) expect(SaleDocumentV1.safeParse(d).success).toBe(false);
  });

  const line = (change: Record<string, unknown>) => {
    const d = first();
    d.lines = [{ ...d.lines[0], ...change }];
    return d;
  };

  it.each([
    ['version 1', { version: 1 }],
    ['the kind sale', { kind: 'sale' }],
    ['an exchange without sold lines', { kind: 'exchange' }],
    ['no returned line', { lines: [] }],
    ['both an original and no receipt', { noReceipt: { ref: null } }],
    ['neither an original nor no receipt', { returnOf: undefined }],
    ['a refund total of 0', { amounts: { ...(first().amounts as object), returnTotal: 0 } }],
    [
      'a payment of 0',
      { payments: [{ method: 'cash', amount: 0, cashReceived: null, changeDue: null, reference: null }] },
    ],
    ['an unknown field', { extra: 1 }],
  ])('refuses %s', (_name, change) => {
    expect(SaleDocumentV2.safeParse({ ...first(), ...change }).success).toBe(false);
  });

  it.each([
    ['a returned line that adds', { qty: 1000 }],
    ['a refund as a positive total', { lineTotal: 435000 }],
    ['a discount on a returned line', { lineDiscount: 100 }],
    ['a rate beside the refund on a returned line (W2-79)', { rate: 435000 }],
    ['an unknown reason', { reason: 'lost' }],
    ['an unknown condition', { condition: 'broken' }],
    ['an empty note', { note: '' }],
    ['a note of 201 characters', { note: 'x'.repeat(201) }],
    ['no original line on a return with a receipt', { returnOf: null }],
  ])('refuses %s', (_name, change) => {
    expect(SaleDocumentV2.safeParse(line(change)).success).toBe(false);
  });

  it('takes a note of its own, of 1 to 200 characters (W2-75, D-184)', () => {
    expect(SaleDocumentV2.safeParse({ ...first(), note: 'Pads don’t fit' }).success).toBe(true);
    expect(SaleDocumentV2.safeParse({ ...first(), note: '' }).success).toBe(false);
    expect(SaleDocumentV2.safeParse({ ...first(), note: 'x'.repeat(201) }).success).toBe(false);
  });

  // W2-77 (D-186): a manager approved the return of a bill found by an item on it.
  it('takes the approval of a bill found by its item, with no values; an approval it does not know, not', () => {
    const d = built.find((x) => x.overrides.some((o) => o.kind === 'item_found_return'))!;
    expect(SaleDocumentV2.safeParse(d).error).toBeUndefined();
    const withOverride = (change: object) => ({
      ...d,
      overrides: d.overrides.map((o) => (o.kind === 'item_found_return' ? { ...o, ...change } : o)),
    });
    expect(SaleDocumentV2.safeParse(withOverride({ values: { item: 'x' } })).success).toBe(false);
    expect(SaleDocumentV2.safeParse(withOverride({ kind: 'phone_found_return' })).success).toBe(false);
  });

  it('refuses an original line on a return without a receipt', () => {
    const d = built.find((x) => 'noReceipt' in x)!;
    const bad = structuredClone(d) as unknown as { lines: Record<string, unknown>[] };
    bad.lines[0]!.returnOf = { documentId: d.id, number: 'C03-S000412', lineNo: 1 };
    expect(SaleDocumentV2.safeParse(bad).success).toBe(false);
  });

  it("takes an exchange's sold line with its price before the typed discount (W2-79, D-188)", () => {
    const d = structuredClone(built.find((x) => x.kind === 'exchange')!) as unknown as {
      lines: { unitPrice: number; rate?: number; returnOf?: unknown }[];
    };
    const sold = d.lines.find((l) => !('returnOf' in l))!;
    sold.rate = sold.unitPrice;
    expect(SaleDocumentV2.safeParse(d).error).toBeUndefined();
  });

  it('refuses sold lines before the returned ones', () => {
    const d = built.find((x) => x.kind === 'exchange')!;
    const swapped = { ...d, lines: [...d.lines].reverse() };
    expect(SaleDocumentV2.safeParse(swapped).success).toBe(false);
  });
});

// W2-39 (D-149): a return refunds Labour Charges only with a manager's approval (`labour_refund`), as a negative labour
// line naming the original bill's labour line; an exchange can add new Labour Charges.
describe('SaleDocumentV2 with Labour Charges (W2-39)', () => {
  const FITTER = '019a0000-0000-7000-8000-0000000000f1';
  const withReceipt = () =>
    structuredClone(built.find((x) => 'returnOf' in x && x.kind === 'return')!) as unknown as Record<
      string,
      unknown
    > & {
      lines: { lineNo: number }[];
      amounts: Record<string, number>;
      returnOf: { id: string; number: string };
    };
  const refund = (d: ReturnType<typeof withReceipt>, extra: object = {}) => ({
    lineNo: d.lines.length + 1,
    fitterId: FITTER,
    amount: -250000,
    returnOf: { documentId: d.returnOf.id, number: d.returnOf.number, lineNo: 3 },
    ...extra,
  });
  const approval = {
    kind: 'labour_refund',
    lineNo: null,
    requestedBy: '019a0000-0000-7000-8000-0000000000a1',
    approvedBy: '019a0000-0000-7000-8000-0000000000a2',
    reason: 'owner_instruction',
    note: 'fitted wrong',
    at: '2026-11-03T10:00:00.000Z',
    values: { lines: [{ lineNo: 3, amount: 250000 }] },
  };

  it('accepts a return that refunds Labour Charges, with its approval', () => {
    const d = withReceipt();
    const doc = {
      ...d,
      labour: [refund(d)],
      amounts: { ...d.amounts, labourTotal: -250000 },
      overrides: [approval],
    };
    expect(SaleDocumentV2.safeParse(doc).error).toBeUndefined();
  });

  it('accepts a return of Labour Charges only, with no item coming back', () => {
    const d = withReceipt();
    const doc = {
      ...d,
      lines: [],
      labour: [{ ...refund(d), lineNo: 1 }],
      amounts: { ...d.amounts, returnTotal: 0, labourTotal: -250000 },
      overrides: [approval],
    };
    expect(SaleDocumentV2.safeParse(doc).error).toBeUndefined();
  });

  it.each([
    ['a refund naming no original line', { returnOf: undefined }],
    ['a refund of 0', { amount: 0 }],
  ])('refuses %s', (_name, change) => {
    const d = withReceipt();
    expect(
      SaleDocumentV2.safeParse({ ...d, labour: [refund(d, change)], overrides: [approval] }).success,
    ).toBe(false);
  });

  it('refuses a labour approval without lines', () => {
    const d = withReceipt();
    const bad = { ...approval, values: { lines: [] } };
    expect(SaleDocumentV2.safeParse({ ...d, labour: [refund(d)], overrides: [bad] }).success).toBe(false);
  });
});
