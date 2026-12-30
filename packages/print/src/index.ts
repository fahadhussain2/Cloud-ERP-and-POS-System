// Printing building blocks shared by the counter, the cash desk and the back office (architecture §8).
// The printed bill itself is its own entry, `@erp/print/bill` (W2-74): it needs React, which the API doesn't have.
export { billHeaderLines, type BillHeaderSource } from './bill-header';
export { formatQty, itemName } from './bill-text';
export {
  CODE39_CHARACTERS,
  Code39Error,
  code39Svg,
  code39Width,
  encodeCode39,
  type Code39Options,
  type Code39Problem,
} from './code39';
export {
  Code128Error,
  code128Svg,
  code128Width,
  encodeCode128,
  type Code128Options,
  type Code128Problem,
} from './code128';
