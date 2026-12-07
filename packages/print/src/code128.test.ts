import { describe, expect, it } from 'vitest';

import cases from '../golden/code128.json';
import { Code128Error, code128Svg, code128Width, encodeCode128 } from './code128';

// W2-35, D-146 (owner's scanner test, 2026-12-07): the bill code as Code 128, short enough for the scanner's window.

// Golden cases as in packages/domain: an input and either the expected values or the error code.
describe(cases.description, () => {
  for (const c of cases.cases as { name: string; input: string; expected?: number[]; error?: string }[]) {
    it(c.name, () => {
      if (c.error === undefined) {
        expect(encodeCode128(c.input)).toStrictEqual(c.expected);
        return;
      }
      let thrown: unknown;
      try {
        encodeCode128(c.input);
      } catch (err) {
        thrown = err;
      }
      expect(thrown, 'expected a Code128Error').toBeInstanceOf(Code128Error);
      expect((thrown as Code128Error).code).toBe(c.error);
    });
  }
});

const ONE = { module: 1, height: 50, quiet: 10 };

/** The bars of a drawing: where each starts and how wide it is. */
const bars = (svg: string) =>
  [...svg.matchAll(/<rect x="([\d.]+)" y="0" width="([\d.]+)"/g)].map((m) => ({
    x: Number(m[1]),
    width: Number(m[2]),
  }));

describe('code128Svg', () => {
  it('draws 3 bars per symbol and 4 for the stop', () => {
    // 'C02': Start B, 3 symbols, the check = 5 symbols, then the stop.
    expect(bars(code128Svg('C02', ONE))).toHaveLength(5 * 3 + 4);
  });

  it('is 11 modules per symbol, 13 for the stop, and both quiet zones', () => {
    expect(code128Width('C02', ONE)).toBe(5 * 11 + 13 + 20);
    expect(code128Svg('C02', ONE)).toContain('viewBox="0 0 88 50"');
  });

  it('starts after the quiet zone with Start B (2 1 1 2 1 4) and ends with the stop (2 3 3 1 1 1 2)', () => {
    const drawn = bars(code128Svg('C02', ONE));
    expect(drawn.slice(0, 3)).toStrictEqual([
      { x: 10, width: 2 },
      { x: 13, width: 1 },
      { x: 15, width: 2 },
    ]);
    // The stop's bars: 2 at 0, 3 after a 3-wide space, 1 after a 1-wide space, 2 after another; 10 modules of quiet.
    const stop = 88 - 10 - 13;
    expect(drawn.slice(-4)).toStrictEqual([
      { x: stop, width: 2 },
      { x: stop + 5, width: 3 },
      { x: stop + 9, width: 1 },
      { x: stop + 11, width: 2 },
    ]);
  });

  it('draws every bar 1 to 4 modules wide, and every symbol 11 modules with its bars on even modules', () => {
    for (const text of cases.cases.filter((c) => c.expected !== undefined).map((c) => c.input)) {
      const drawn = bars(code128Svg(text, ONE));
      for (const bar of drawn) expect(bar.width).toBeGreaterThanOrEqual(1);
      for (const bar of drawn) expect(bar.width).toBeLessThanOrEqual(4);
      const symbols = encodeCode128(text).length;
      for (let s = 0; s < symbols; s += 1) {
        const own = drawn.slice(s * 3, s * 3 + 3);
        expect(own[0]!.x, `${text}: symbol ${s} starts on its own 11 modules`).toBe(10 + s * 11);
        // Bar modules of a symbol are even in number (the standard's parity), spaces fill the rest of 11.
        expect(own.reduce((w, b) => w + b.width, 0) % 2, `${text}: symbol ${s}`).toBe(0);
        expect(own[2]!.x + own[2]!.width).toBeLessThan(10 + (s + 1) * 11);
      }
    }
  });

  it('refuses what encodeCode128 refuses', () => {
    expect(() => code128Svg('', ONE)).toThrow(Code128Error);
  });
});

describe('code128Svg in millimetres', () => {
  const BILL = { module: 0.254, height: 11, quiet: 10, mm: true };

  it('writes its real size on the svg, as wide as code128Width says', () => {
    const svg = code128Svg('C03-S000412 3000', BILL);
    // 16 symbols × 11 + 13 + 20 = 209 modules of 0.254 mm.
    expect(code128Width('C03-S000412 3000', BILL)).toBe(53.086);
    expect(svg).toMatch(/^<svg [^>]*width="53.086mm" height="11mm"/);
    expect(svg).toContain('viewBox="0 0 53.086 11"');
  });

  it('has no size of its own without it', () => {
    expect(code128Svg('C02', ONE)).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox=/);
  });
});
