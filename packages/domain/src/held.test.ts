import { describe, expect, it } from 'vitest';

import deleteCases from '../golden/held-delete.json';
import numberCases from '../golden/held-number.json';
import offlineCases from '../golden/held-offline.json';
import openCases from '../golden/held-open.json';
import priceCases from '../golden/held-prices.json';
import stateCases from '../golden/held-state.json';
import stepCases from '../golden/held-step.json';
import todayCases from '../golden/held-todays-prices.json';
import offCases from '../golden/taken-off.json';
import { addLabour, emptyBill, type Bill, type BillLine } from './bill';
import {
  buildHeldStep,
  checkHeldDelete,
  heldContentOf,
  heldNumber,
  heldOfflineProblem,
  heldOpenProblem,
  heldState,
  lastHeldLine,
  pricesSince,
  takenOff,
  withTodaysPrices,
  type HeldContent,
  type HeldDeleteReason,
  type HeldNow,
  type HeldStep,
  type HeldStepBody,
  type PriceSince,
} from './held';
import { money } from './money';
import type { Qty } from './quantity';
import { BRANCH, CONTEXT, grantsOf } from './testing/counter';
import { runGolden, type GoldenFile } from './testing/golden';

// A held bill on every counter (POS-08, W2-71, D-180): its state from its steps, what came off, who may open or delete
// it, the prices since, and the document each step is.

/** A step as the golden file writes it: `on` is its counter, and the ids are short names. */
interface ShortStep {
  kind: HeldStep['kind'];
  id: string;
  on: string | null;
  at?: string;
  opening?: string;
  base?: string;
  takesOver?: string;
  pickList?: boolean;
  allowed?: boolean;
  sale?: string;
  content?: Pick<HeldContent, 'lines' | 'labour'>;
}
const contentOf = (c: ShortStep['content']): HeldContent => ({
  customerId: null,
  walkinPhone: null,
  lines: c!.lines,
  labour: c!.labour,
  total: money(0),
});
const stepOf = (s: ShortStep): HeldStep => {
  const base = { id: s.id, userId: 'u1', deviceId: s.on, at: s.at ?? '2027-01-14T10:00:00.000Z' };
  switch (s.kind) {
    case 'held':
      return {
        ...base,
        kind: 'held',
        openingId: s.opening ?? null,
        baseId: s.base ?? null,
        label: null,
        pickList: s.pickList ?? false,
        content: contentOf(s.content),
      };
    case 'recalled':
      return {
        ...base,
        kind: 'recalled',
        openingId: s.opening!,
        baseId: s.base!,
        takesOver: s.takesOver ?? null,
      };
    case 'put_back':
      return { ...base, kind: 'put_back', openingId: s.opening! };
    case 'pick_list':
      return { ...base, kind: 'pick_list' };
    case 'billed':
      return {
        ...base,
        kind: 'billed',
        openingId: s.opening!,
        baseId: s.base!,
        saleId: s.sale!,
        saleNumber: s.sale!,
        content: contentOf(s.content),
      };
    case 'deleted':
      return { ...base, kind: 'deleted', allowed: s.allowed! };
  }
};
const summary = (steps: readonly ShortStep[]) => {
  const s = heldState(steps.map(stepOf));
  return (
    s && {
      status: s.status,
      content: s.content.id,
      pickListAt: s.pickListAt,
      opening: s.opening?.openingId ?? null,
      sale: s.sale?.id ?? null,
      extraSales: s.extraSales.map((x) => x.id),
      deletion: s.deletion?.id ?? null,
      off: s.off,
    }
  );
};

runGolden(stateCases as unknown as GoldenFile<ShortStep[]>, summary);

const permutations = <T>(xs: readonly T[]): T[][] =>
  xs.length === 0
    ? [[]]
    : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r]));

describe('the steps can arrive in any order', () => {
  // Two sales of one bill, and two holds made from the same one, are the two places where the first to arrive counts.
  const byArrival = /two counters/;
  for (const c of (stateCases as unknown as GoldenFile<ShortStep[]>).cases) {
    if (byArrival.test(c.name) || c.input.length > 5) continue;
    it(c.name, () => {
      const expected = summary(c.input);
      for (const order of permutations(c.input)) {
        expect(summary(order), order.map((s) => s.id).join(' ')).toStrictEqual(expected);
      }
    });
  }
});

runGolden(offCases as unknown as GoldenFile<Record<'before' | 'after', ShortStep['content']>>, (i) =>
  takenOff(contentOf(i.before), contentOf(i.after)),
);

runGolden(
  openCases as unknown as GoldenFile<{
    held: HeldNow;
    device: string;
    userId: string;
    approverId: string | null;
    warned: boolean;
    silent: string[];
  }>,
  (i) =>
    heldOpenProblem({
      held: i.held,
      deviceId: i.device,
      branchId: BRANCH,
      grants: grantsOf(i.userId),
      approverGrants: i.approverId === null ? null : grantsOf(i.approverId),
      warned: i.warned,
      inContact: (d) => !i.silent.includes(d),
    }),
);

runGolden(offlineCases as unknown as GoldenFile<HeldNow>, (i) => heldOfflineProblem(i, 'C02'));

const billOf = (lines: Pick<BillLine, 'id' | 'itemId' | 'list' | 'unitPrice'>[]): Bill => ({
  ...emptyBill('u1', 't1'),
  lines: lines.map((l) => ({
    ...l,
    qty: 1000 as Qty,
    allowsFraction: false,
    floor: null,
    approval: null,
  })),
});

runGolden(
  priceCases as unknown as GoldenFile<{
    lines: Pick<BillLine, 'id' | 'itemId' | 'list' | 'unitPrice' | 'rate'>[];
    prices: Parameters<typeof pricesSince>[1];
  }>,
  (i) => pricesSince(billOf(i.lines), i.prices),
);

runGolden(
  todayCases as unknown as GoldenFile<{
    lines: Pick<BillLine, 'id' | 'list' | 'unitPrice' | 'approval'>[];
    since: PriceSince[];
    billDiscount?: number;
  }>,
  (i) => {
    const lines = i.lines.map((l) => ({
      itemId: `i-${l.id}`,
      qty: 1000 as Qty,
      allowsFraction: false,
      floor: money(0),
      ...l,
    }));
    const bill = withTodaysPrices(
      { ...emptyBill('u1', 't1'), lines, billDiscount: money(i.billDiscount ?? 0) },
      i.since,
    );
    return {
      lines: bill.lines.map(({ id, list, unitPrice, approval }) => ({ id, list, unitPrice, approval })),
      billDiscount: bill.billDiscount,
    };
  },
);

runGolden(
  deleteCases as unknown as GoldenFile<{
    approverId: string;
    reason: HeldDeleteReason | null;
    note: string | null;
  }>,
  (i) =>
    checkHeldDelete({
      approverGrants: grantsOf(i.approverId),
      branchId: BRANCH,
      reason: i.reason,
      note: i.note,
    }),
);

runGolden(stepCases as unknown as GoldenFile<HeldStepBody>, (body) =>
  buildHeldStep({
    heldBillId: '019a9000-0000-7000-8000-000000000001',
    userId: '019a0000-0000-7000-8000-0000000000a1',
    body,
    context: { ...CONTEXT, seq: 12, createdAtMs: Date.parse('2027-01-14T22:30:00.000Z') },
  }),
);

describe("a held bill's content", () => {
  const line = { id: 'l1', itemId: 'i1', list: money(485000), unitPrice: money(470000) };
  const bill = addLabour(billOf([line]), { id: 'l2', fitterId: 'f1', amount: money(150000) }, money(0), null);

  it('is its lines, its Labour Charges, who it is for and its total', () => {
    expect(heldContentOf(bill, { customerId: 'c1', walkinPhone: null, total: money(620000) })).toStrictEqual({
      customerId: 'c1',
      walkinPhone: null,
      lines: [{ itemId: 'i1', qty: 1000, unitPrice: 470000 }],
      labour: [{ fitterId: 'f1', amount: 150000 }],
      total: 620000,
    });
  });

  it('keeps its last line, item or Labour Charges', () => {
    expect(lastHeldLine(bill)).toBe(false);
    expect(lastHeldLine(billOf([line]))).toBe(true);
  });
});

runGolden(numberCases as GoldenFile<string>, heldNumber);
