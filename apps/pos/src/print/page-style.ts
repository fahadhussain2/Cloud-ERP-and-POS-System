import type { Code128Options } from '@erp/print';

// The page a bill or a desk slip prints on (W2-19, owner's scan test 2026-11-28). Rendered with the print, so it
// exists only while printing and never touches the counter's screens.
//
// - The paper size comes from the print profile (D-048, D-055).
// - The 8 mm margin is inside each page, not asked of the print dialog: with its Margins set to None the browser
//   dropped `@page`'s margin and the bill ran to the paper's edges. Repeated on every page of a long bill.
// - A white page with black ink in both themes: the counter's own page background (grey, or near-black in the dark
//   theme) printed whenever Background graphics was ticked.

export function pageStyle(page: 'a5' | 'a4'): string {
  return (
    `@page { size: ${page === 'a5' ? 'A5 landscape' : 'A4 portrait'}; margin: 0; } ` +
    '.bill-page { box-sizing: border-box; padding: 8mm; -webkit-box-decoration-break: clone; ' +
    'box-decoration-break: clone; } ' +
    '@media print { html, body { background: #fff !important; color: #000 !important; } }'
  );
}

/**
 * The bill code's bars at their real size (W2-35, D-146): Code 128, its narrowest bar 10 mil (0.254 mm), which lands
 * on whole dots at 300 and 600 dpi, 11 mm tall, a quiet zone of 10 modules on each side. About 53 mm for a 4-digit cash
 * due and under 62 mm for any bill. The owner's scanner test (2026-12-07) read nothing wider than about 78 mm, which
 * W2-19's Code 39 at 1/75 inch (95–110 mm) was, nor bars of 7.5 mil, which the bill had before W2-19.
 */
export const BILL_BARS: Code128Options = {
  module: 0.254,
  height: 11,
  quiet: 10,
  mm: true,
};
