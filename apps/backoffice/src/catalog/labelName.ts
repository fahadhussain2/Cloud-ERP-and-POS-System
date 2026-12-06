// The item name on a label (W2-30, owner 2026-12-06, D-142): 6 pt on one line when it fits; else smaller on one line,
// never below 5 pt; else two lines at 5 pt, the second ending with "…" if even that is too little (the CSS clamps it).
// The bars give up the height a second line takes, never their width.

/** The name's size when it fits, as on the legacy label (D-106). */
export const NAME_PT = 6;
/** The smallest size a name prints at on one line, and the size of a two-line name. */
export const NAME_MIN_PT = 5;
/** Sizes step by a quarter point. */
const STEP = 0.25;

export interface NameFit {
  pt: number;
  lines: 1 | 2;
}

/**
 * How a name fits a label `widthMm` wide, given its width in mm at a size (`measure`). A measure that gives nothing
 * (0 or NaN, no canvas) leaves the name at 6 pt on one line.
 */
export function nameFit(widthMm: number, measure: (pt: number) => number): NameFit {
  const full = measure(NAME_PT);
  if (!(full > widthMm)) return { pt: NAME_PT, lines: 1 };
  // Text grows in step with its size: start from the size that would just fit, then make sure.
  for (let pt = Math.floor((NAME_PT * widthMm) / full / STEP) * STEP; pt >= NAME_MIN_PT; pt -= STEP) {
    if (measure(pt) <= widthMm) return { pt, lines: 1 };
  }
  return { pt: NAME_MIN_PT, lines: 2 };
}

/** The label's font (`.item-label` in styles.css): the canvas must measure what the label prints. */
const FONT = "'Arial Narrow', Arial, sans-serif";
const PX_PER_MM = 96 / 25.4;
let canvas: HTMLCanvasElement | undefined;

/** The name's width in mm at a size, as the browser draws it in the label's font; 0 where nothing can measure it. */
export function measureName(name: string): (pt: number) => number {
  canvas ??= document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => 0;
  return (pt) => {
    ctx.font = `${pt}pt ${FONT}`;
    return ctx.measureText(name).width / PX_PER_MM;
  };
}
