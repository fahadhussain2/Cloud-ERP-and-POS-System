import { describe, expect, it } from 'vitest';

import cases from '../golden/shown-line.json';
import { mulQty } from './money';
import type { Money } from './money';
import type { Qty } from './quantity';
import { shownLine, type LinePrices } from './shown-line';
import { runGolden, type GoldenFile } from './testing/golden';

// What a sold line shows as its rate and its discount (W2-79, D-188). One rule for the counter, the paper, the pick
// list, Bill details and the reports.

const file = cases as unknown as GoldenFile<LinePrices>;
runGolden(file, shownLine);

describe('quantity × rate − discount is the amount', () => {
  for (const c of file.cases)
    it(c.name, () => {
      const { rate, discount } = shownLine(c.input);
      const amount = mulQty(c.input.qty as Qty, c.input.unitPrice as Money);
      expect(mulQty(c.input.qty as Qty, rate) - (discount ?? 0)).toBe(amount);
    });
});
