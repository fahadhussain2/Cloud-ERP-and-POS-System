import { describe, expect, it } from 'vitest';

import dayCases from '../golden/fitter-day.json';
import cases from '../golden/fitters-to-pay.json';
import { fitterDay, fittersToPay, type FittersToPayInput } from './fitters';
import { runGolden, type GoldenFile } from './testing/golden';

// What each fitter can be paid now (W2-39, D-149, owner answer 1), for the desk's panel and the back-office list.
runGolden(cases as unknown as GoldenFile<FittersToPayInput>, (i) => fittersToPay(i));

// What makes up one fitter's amount (W2-68, D-176).
const days = dayCases as unknown as GoldenFile<{ figures: FittersToPayInput; fitterId: string }>;
runGolden(days, (i) => fitterDay(i.figures, i.fitterId));

describe('the box on a fitter adds up to their amount, in every golden case of both', () => {
  const inputs = [
    ...(cases as unknown as GoldenFile<FittersToPayInput>).cases.map((c) => ({
      name: c.name,
      figures: c.input,
    })),
    ...days.cases.map((c) => ({ name: c.name, figures: c.input.figures })),
  ];
  it.each(inputs)('$name', ({ figures }) => {
    for (const f of fittersToPay(figures)) {
      const day = fitterDay(figures, f.partyId);
      const lines = day.lines.reduce((t, l) => t + l.amount, 0);
      expect(lines + day.fromBefore - day.paidToday + day.paidBack).toBe(f.owed);
      expect(day.paidToday).toBe(f.paidToday);
      const waiting = day.lines.filter((l) => l.waiting).reduce((t, l) => t + l.amount, 0);
      expect(waiting).toBe(f.waiting);
      expect(new Set(day.lines.filter((l) => l.kind === 'job').map((l) => l.documentId)).size).toBe(f.jobs);
    }
  });
});
