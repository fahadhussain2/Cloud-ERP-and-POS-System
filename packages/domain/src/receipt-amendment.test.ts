import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import problemCases from '../golden/amendment-problems.json';
import changeCases from '../golden/receipt-version-changes.json';
import returnProblemCases from '../golden/return-amendment-problems.json';
import {
  amendmentProblems,
  receiptVersionChanges,
  returnAmendmentProblems,
  type AmendmentCheckInput,
  type ReturnAmendmentCheckInput,
  type VersionLine,
} from './receipt-amendment';
import { runGolden, type GoldenFile } from './testing/golden';

// Amending or cancelling a posted goods receipt (W2-31, D-143): what changes item by item, and when it is refused.

runGolden(changeCases as unknown as GoldenFile<{ before: VersionLine[]; after: VersionLine[] }>, (i) =>
  receiptVersionChanges(i.before, i.after),
);
runGolden(problemCases as unknown as GoldenFile<AmendmentCheckInput>, amendmentProblems);
// Amending or cancelling a posted purchase return (W2-34, D-144).
runGolden(returnProblemCases as unknown as GoldenFile<ReturnAmendmentCheckInput>, returnAmendmentProblems);

describe('version change properties', () => {
  const lines = fc.array(
    fc.record({
      itemId: fc.constantFrom('a', 'b', 'c', 'd'),
      qty: fc.integer({ min: 1, max: 1_000_000 }),
      value: fc.integer({ min: 0, max: 100_000_000 }),
    }),
    { maxLength: 6 },
  );
  it('per item: the old value less what goes out, plus the cost change and what comes in, is the new value', () => {
    fc.assert(
      fc.property(lines, lines, (before, after) => {
        for (const c of receiptVersionChanges(before, after)) {
          expect(c.before.value - c.removed.value + c.costChange + c.added.value).toBe(c.after.value);
          expect(c.before.qty - c.removed.qty + c.added.qty).toBe(c.after.qty);
          expect(c.removed.qty === 0 || c.added.qty === 0).toBe(true);
        }
      }),
    );
  });
  it('a version compared with itself changes nothing', () => {
    fc.assert(
      fc.property(lines, (l) => {
        expect(receiptVersionChanges(l, l)).toEqual([]);
      }),
    );
  });
});
