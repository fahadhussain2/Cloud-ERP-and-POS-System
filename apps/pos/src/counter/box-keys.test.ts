import { describe, expect, it } from 'vitest';

import { readBoxKey, type BoxKey, type KeyRun } from './box-keys';

// A key pressed in a box of the bill (W2-59 part B, D-169): a scan never lands there. A shop code starts with letters,
// a maker's barcode has 8 or more digits, and both arrive faster than anyone types.

const price = { own: /[0-9.,]/, maxDigits: 7 };
const phone = { own: /[0-9+\-() ]/, maxDigits: Infinity };

/** Types `keys` one after another, `every` ms apart, into a box that shows `text` (all of it selected, as on focus). */
const typed = (keys: string, every: number, text = '4,500', rules = price) => {
  let run: KeyRun | null = null;
  let now = text;
  let selected = true;
  let last: BoxKey | null = null;
  let at = 1000;
  for (const key of keys) {
    const rest = selected ? '' : now;
    last = readBoxKey(run, { key, at, text: now, rest }, rules);
    if (last.kind === 'scan') return { text: last.keep ?? text, search: last.keys };
    if (last.kind === 'type') {
      run = last.run;
      now = rest + key;
      selected = false;
    }
    at += every;
  }
  return { text: now, search: null };
};

describe('a key in a box of the bill', () => {
  it('a number is typed, slowly or fast', () => {
    expect(typed('1200', 150)).toEqual({ text: '1200', search: null });
    expect(typed('1200', 5)).toEqual({ text: '1200', search: null });
    expect(typed('9999999', 5)).toEqual({ text: '9999999', search: null });
  });

  it('a letter goes to the search, and what was typed before it stays', () => {
    expect(typed('b', 150)).toEqual({ text: '4,500', search: 'b' });
    expect(typed('B', 5)).toEqual({ text: '4,500', search: 'B' });
    // The price typed, then the next item scanned without Enter in between.
    const run = { before: '4,500', keys: '1200', at: 1000 };
    expect(readBoxKey(run, { key: 'B', at: 1900, text: '1200', rest: '1200' }, price)).toEqual({
      kind: 'scan',
      keep: '1200',
      keys: 'B',
    });
  });

  it("a maker's barcode goes to the search whole, and the box stays as it was before it", () => {
    expect(typed('6291041500213', 5)).toEqual({ text: '4,500', search: '62910415' });
    const run = { before: '4,500', keys: '1200', at: 1000 };
    const first = readBoxKey(run, { key: '6', at: 1900, text: '1200', rest: '1200' }, price);
    expect(first).toEqual({ kind: 'type', run: { before: '1200', keys: '6', at: 1900 } });
  });

  it('a code that starts with digits is a scan at its first letter or dash, not a price of its digits', () => {
    expect(typed('4PK-855', 5)).toEqual({ text: '4,500', search: '4P' });
    expect(typed('04465-02220', 5)).toEqual({ text: '4,500', search: '04465-' });
  });

  it('more digits than a price has go to the search, however slowly they come', () => {
    expect(typed('12345678', 400)).toEqual({ text: '4,500', search: '12345678' });
  });

  it('a sign that means nothing here does nothing', () => {
    for (const key of ['-', '+', '%', ' ', '*'])
      expect(readBoxKey(null, { key, at: 1000, text: '4,500', rest: '' }, price)).toEqual({ kind: 'ignore' });
  });

  it('a phone number takes its own signs and as many digits as are typed; a scan goes on to the search', () => {
    expect(typed('+92 300 1234567', 120, '', phone)).toEqual({ text: '+92 300 1234567', search: null });
    expect(typed('6291041500213', 5, '', phone)).toEqual({ text: '', search: '62910415' });
    expect(typed('BRPD001', 5, '03001234567', phone)).toEqual({ text: '03001234567', search: 'B' });
  });
});
