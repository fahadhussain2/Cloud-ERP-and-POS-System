import { describe, expect, it } from 'vitest';

import { nameFit } from './labelName';

// How a label's item name fits (W2-30, owner 2026-12-06, D-142): 6 pt on one line when it fits; else smaller on one
// line, never below 5 pt; else two lines at 5 pt (the second ends with "…" if even that is too little).
// The fake measure: the name's width in mm at a size, growing in step with the size as text does.

const measuring = (mmPerPt: number) => {
  const asked: number[] = [];
  return { asked, measure: (pt: number) => (asked.push(pt), pt * mmPerPt) };
};

describe('a label name', () => {
  it('that fits at 6 pt prints at 6 pt on one line', () => {
    const m = measuring(5); // 30 mm at 6 pt
    expect(nameFit(38, m.measure)).toEqual({ pt: 6, lines: 1 });
    expect(m.asked).toEqual([6]);
  });

  it('a little too long shrinks just enough, in quarter points, on one line', () => {
    // 42 mm at 6 pt in 38 mm: 5.43 pt fits, 5.25 is the quarter point under it.
    expect(nameFit(38, measuring(7).measure)).toEqual({ pt: 5.25, lines: 1 });
  });

  it('shrinks as far as 5 pt and no further', () => {
    expect(nameFit(38, measuring(7.6).measure)).toEqual({ pt: 5, lines: 1 });
  });

  it('too long at 5 pt goes onto two lines at 5 pt', () => {
    expect(nameFit(38, measuring(8).measure)).toEqual({ pt: 5, lines: 2 });
    expect(nameFit(38, measuring(30).measure)).toEqual({ pt: 5, lines: 2 });
  });

  it('prints at 6 pt on one line when nothing can measure it', () => {
    expect(nameFit(38, () => 0)).toEqual({ pt: 6, lines: 1 });
    expect(nameFit(38, () => Number.NaN)).toEqual({ pt: 6, lines: 1 });
  });
});
