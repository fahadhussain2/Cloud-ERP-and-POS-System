// Code 128 barcodes (POS spec §13, D-146, W2-35): the bill code on printed bills. The owner's scanner test
// (2026-12-07) showed the cash-desk scanner reads no code wider than about 78 mm; Code 128 carries the bill code in
// about 53–62 mm with bars of 10 mil, where Code 39 needs 71–86 mm. Drawn as SVG bars, so no barcode font is needed on
// the counter. Pure, no DOM. Item labels stay Code 39 (`code39.ts`, D-106).

export type Code128Problem = 'empty' | 'unsupported_character';

export class Code128Error extends Error {
  readonly code: Code128Problem;

  constructor(code: Code128Problem, message: string) {
    super(message);
    this.name = 'Code128Error';
    this.code = code;
  }
}

export interface Code128Options {
  /** Width of the narrowest bar or space (one module), in SVG units. */
  module: number;
  height: number;
  /** Blank margin on each side, in modules (at least 10). */
  quiet: number;
  /**
   * The units are millimetres: the drawing carries its real size (`width` and `height` in mm), so a printed barcode
   * keeps its bars' widths. Without it the drawing has no size of its own and fills its box.
   */
  mm?: boolean;
}

/**
 * The bar and space widths of each symbol value 0–105, in modules: bar, space, bar, space, bar, space, 11 modules in
 * all. The same table printed the owner's test sheet, which the scanner read (rows H–J).
 */
// prettier-ignore
const PATTERNS = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 ' +
  '122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 ' +
  '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 ' +
  '113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 ' +
  '431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 ' +
  '241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 ' +
  '131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232'
).split(' ');
/** The stop: 13 modules, ending on a bar. */
const STOP = '2331112';

const TO_C = 99;
const TO_B = 100;
const START_B = 104;
const START_C = 105;

/** Code set C carries a run of digits only when it saves symbols: 4 or more (2 per symbol, one to switch). */
const MIN_C_RUN = 4;

/**
 * The symbol values: the start, the text, the check (start + Σ value × position, mod 103). Code set B for letters,
 * signs and short digit runs; code set C, two digits a symbol, for runs of 4 or more digits. An odd run puts its first
 * digit in code set B, so the run ends in code set C. The stop is not listed: `code128Svg` draws it.
 */
export function encodeCode128(text: string): number[] {
  if (text === '') throw new Code128Error('empty', 'nothing to encode');
  for (const c of text) {
    const code = c.codePointAt(0)!;
    if (code < 32 || code > 126)
      throw new Code128Error('unsupported_character', `Code 128 (code set B) can't carry "${c}"`);
  }

  const values: number[] = [];
  let set: 'B' | 'C' | null = null;
  const use = (next: 'B' | 'C') => {
    if (set === next) return;
    values.push(set === null ? (next === 'B' ? START_B : START_C) : next === 'B' ? TO_B : TO_C);
    set = next;
  };

  let i = 0;
  while (i < text.length) {
    const run = /^\d*/.exec(text.slice(i))![0].length;
    if (run >= MIN_C_RUN) {
      if (run % 2 === 1) {
        use('B');
        values.push(text.charCodeAt(i) - 32);
        i += 1;
      }
      use('C');
      const end = i + run - (run % 2);
      for (; i < end; i += 2) values.push(Number(text.slice(i, i + 2)));
    } else {
      use('B');
      values.push(text.charCodeAt(i) - 32);
      i += 1;
    }
  }

  const check = values.reduce((sum, v, k) => sum + v * Math.max(k, 1), 0) % 103;
  return [...values, check];
}

// Rounded so fractional widths don't print as 0.30000000000000004.
const unit = (n: number) => String(Math.round(n * 1000) / 1000);

/** The widths, in modules, of every bar and space between the quiet zones: each symbol, then the stop. */
function elements(text: string): number[] {
  return [
    ...encodeCode128(text)
      .map((v) => PATTERNS[v]!)
      .join(''),
    ...STOP,
  ].map(Number);
}

/** The width of `code128Svg`'s drawing, in the options' units: 11 modules a symbol, the stop's 13, both quiet zones. */
export function code128Width(text: string, options: Code128Options): number {
  const modules = elements(text).reduce((a, b) => a + b, 0);
  return Number(unit((modules + 2 * options.quiet) * options.module));
}

/** An SVG image of the barcode, black bars on nothing, sized in the options' units. */
export function code128Svg(text: string, options: Code128Options): string {
  const { module, height, quiet } = options;
  const bars: string[] = [];
  let x = quiet * module;
  elements(text).forEach((modules, k) => {
    const width = modules * module;
    if (k % 2 === 0)
      bars.push(`<rect x="${unit(x)}" y="0" width="${unit(width)}" height="${unit(height)}"/>`);
    x += width;
  });
  const total = x + quiet * module;
  const size = options.mm ? `width="${unit(total)}mm" height="${unit(height)}mm" ` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" ${size}viewBox="0 0 ${unit(total)} ${unit(height)}" ` +
    `preserveAspectRatio="none" shape-rendering="crispEdges" fill="#000">${bars.join('')}</svg>`
  );
}
