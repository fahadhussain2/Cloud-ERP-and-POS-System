import { describe, expect, it } from 'vitest';

import { isPinText, nextRun, wasScanned, type Run } from './pin-text';

// W2-67: a barcode scanned at the lock screen must not use up one of a person's 5 tries.

const typed = (count: number, gap: number): Run => {
  let run: Run | null = null;
  for (let i = 0; i < count; i++) run = nextRun(run, 1000 + i * gap);
  return run!;
};

describe('what may be tried as a PIN', () => {
  it('4 to 6 digits, nothing else', () => {
    for (const ok of ['4831', '48315', '483150']) expect(isPinText(ok), ok).toBe(true);
    for (const no of ['', '483', '4831507', '5449000000996', '48a1', '48 1', 'C03-S000412'])
      expect(isPinText(no), no).toBe(false);
  });

  it('not what a scanner typed: faster than any hand, with its Enter right behind', () => {
    expect(wasScanned(typed(6, 8), 1000 + 6 * 8)).toBe(true);
    // A person: even fast, and with Enter close behind the last digit.
    expect(wasScanned(typed(4, 90), 1000 + 3 * 90 + 20)).toBe(false);
    // Filled in by hand, then Enter a moment later.
    expect(wasScanned(typed(4, 10), 1000 + 400)).toBe(false);
    expect(wasScanned(null, 1000)).toBe(false);
  });
});
