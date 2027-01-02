import { describe, expect, it } from 'vitest';

import { LINE_KEYS, lineKey, readBoxKey, runWith, scanEnded, type BoxKey, type KeyRun } from './box-keys';

// A key pressed in a box of the bill (W2-59 part B, D-169): a scan never lands there. A shop code starts with letters,
// a maker's barcode has 8 or more digits, and both arrive faster than anyone types.

const price = { own: /[0-9.,]/, maxDigits: 7 };
const phone = { own: /[0-9+\-() ]/, maxDigits: Infinity };

/** Types `keys` one after another, `every` ms apart, into a box that shows `text` (all of it selected, as on focus). */
const typed = (keys: string, every: number, text = '4,500', rules = price) => {
  let run: KeyRun | null = null;
  let now = text;
  let selected = true;
  let at = 1000;
  for (const key of keys) {
    const rest = selected ? '' : now;
    const last: BoxKey = readBoxKey(run, { key, at, text: now, rest }, rules);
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

  // W2-80 (D-189): Q, P and D work at once, so the first letter of a scan may have moved the cursor already.
  it('a run that began with a letter is a scan at its next key, also a digit or a dash', () => {
    const began: KeyRun = { before: '4,500', keys: 'P', at: 1000 };
    const next = (key: string, at: number) => readBoxKey(began, { key, at, text: '4,500', rest: '' }, price);
    for (const key of ['L', '0', '-'])
      expect(next(key, 1005)).toEqual({ kind: 'scan', keep: '4,500', keys: `P${key}` });
    expect(next('0', 1049)).toEqual({ kind: 'scan', keep: '4,500', keys: 'P0' });
    // By hand: P, then the price.
    expect(next('0', 1050)).toEqual({ kind: 'type', run: { before: '4,500', keys: '0', at: 1050 } });
  });

  it('Q, P and D go to a box of the line, Shift+D to the bill, also with Caps Lock; no other letter does (D-189)', () => {
    expect(['q', 'p', 'd', 'Q', 'P', 'D'].map((k) => lineKey(k, false))).toEqual([
      ...['qty', 'price', 'discount'],
      ...['qty', 'price', 'discount'],
    ]);
    // With Shift: a scanner's capitals, and the bill's discount. Caps Lock turns the letter small again.
    expect(['Q', 'P', 'D', 'd'].map((k) => lineKey(k, true))).toEqual(['qty', 'price', 'bill', 'bill']);
    expect(['b', 'H', '1', 'Enter', 'Delete'].map((k) => lineKey(k, false))).toEqual(Array(5).fill(null));
  });

  it('in a line’s box those letters move on; right after another key they are a scan', () => {
    for (const rules of Object.values(LINE_KEYS)) {
      const read = (run: KeyRun | null, key: string, at = 1000, shift = false) =>
        readBoxKey(run, { key, at, shift, text: '1200', rest: '1200' }, rules);
      expect(read(null, 'd')).toEqual({ kind: 'go', to: 'discount' });
      expect(read(null, 'D', 1000, true)).toEqual({ kind: 'go', to: 'bill' });
      expect(read(null, 'h')).toEqual({ kind: 'scan', keep: '1200', keys: 'h' });
      const typed: KeyRun = { before: '4,500', keys: '1200', at: 1000 };
      expect(read(typed, 'q', 1200)).toEqual({ kind: 'go', to: 'qty' });
      // 4PK-855, 90915Q…: the letter is part of the code.
      expect(read(typed, 'P', 1005)).toEqual({ kind: 'scan', keep: '4,500', keys: '1200P' });
    }
    // The phone has no other boxes beside it.
    expect(readBoxKey(null, { key: 'p', at: 1000, text: '', rest: '' }, phone)).toEqual({
      kind: 'scan',
      keep: '',
      keys: 'p',
    });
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

// The note takes letters, digits and signs, so only the speed tells a scan (W2-75, D-184): its keys and its Enter come
// one right after another.
describe('a scan that lands in the note', () => {
  /** Types `keys` after `text`, `every` ms apart, then Enter `last` ms after the final key. */
  const into = (text: string, keys: string, every: number, last = every) => {
    let run: KeyRun | null = null;
    let at = 1000;
    let now = text;
    for (const key of keys) {
      run = runWith(run, { key, at, text: now });
      now += key;
      at += every;
    }
    return scanEnded(run, at - every + last);
  };

  it('is seen at its Enter, with what the note was before it', () => {
    expect(into('Call before', 'BRPD001', 5)).toEqual({ before: 'Call before', keys: 'BRPD001' });
    expect(into('', '6291041500213', 5)).toEqual({ before: '', keys: '6291041500213' });
    expect(into('Call', 'C01-P000128', 20)).toEqual({ before: 'Call', keys: 'C01-P000128' });
  });

  it('a person’s Enter is not one, however fast they typed or however short the word', () => {
    expect(into('', 'Call before coming', 90)).toBeNull();
    expect(into('', 'Call before coming', 30, 200)).toBeNull();
    expect(into('Gate ', '14B', 5)).toBeNull();
    expect(scanEnded(null, 1000)).toBeNull();
  });

  it('only the scan goes: what was typed a moment before it stays', () => {
    let run: KeyRun | null = null;
    run = runWith(run, { key: 'C', at: 1000, text: '' });
    run = runWith(run, { key: 'a', at: 1120, text: 'C' });
    let at = 1500;
    let text = 'Ca';
    for (const key of 'BRPD001') {
      run = runWith(run, { key, at, text });
      text += key;
      at += 4;
    }
    expect(scanEnded(run, at)).toEqual({ before: 'Ca', keys: 'BRPD001' });
  });
});
