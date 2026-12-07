// Code 128 barcodes (POS spec §13, D-146, W2-35): the bill code on printed bills. Not built yet: the tests come first.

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
  /** The units are millimetres: the drawing carries its real size. */
  mm?: boolean;
}

export function encodeCode128(text: string): number[] {
  throw new Error(`not built yet (W2-35): ${text}`);
}

export function code128Width(text: string, options: Code128Options): number {
  throw new Error(`not built yet (W2-35): ${text} ${JSON.stringify(options)}`);
}

export function code128Svg(text: string, options: Code128Options): string {
  throw new Error(`not built yet (W2-35): ${text} ${JSON.stringify(options)}`);
}
