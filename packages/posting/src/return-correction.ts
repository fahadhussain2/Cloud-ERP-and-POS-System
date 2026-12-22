import { money, qty } from '@erp/domain';

import { postSaleCorrection } from './sale-correction';
import type {
  LedgerState,
  PostingContext,
  PostingResult,
  PostingReturnCorrection,
  PostingSaleCorrection,
} from './types';

// A return or exchange corrected in the back office (posting rules §4.7, W2-54, D-164): one entry for the difference
// from the version it replaces, dated the correction's business date, as a corrected bill's (§4.6), with its returned
// pieces. The engine is the bill's, which reads the returned lines too.

export function postReturnCorrection(
  doc: PostingReturnCorrection,
  context: PostingContext,
  state: LedgerState,
): PostingResult {
  return postSaleCorrection(doc, context, state);
}

/**
 * What a return's versions took out (their sold lines, by item: an exchange's) and brought back (their returned
 * lines, by `<original line id> <location id>`, or `item:<item id>` without a receipt), from their stock movements:
 * stored when posting live, replayed in a rebuild. `lines` names each version's line: sold or returned, and its key
 * (the original line, or `item:<id>`). Cost corrections (no pieces) and other documents' lines are left out.
 */
export function returnStock(
  lines: ReadonlyMap<string, { sold: boolean; key: string }>,
  movements: readonly {
    sourceLineId: string;
    itemId: string;
    locationId: string;
    qtyDelta: number;
    valueDelta: number;
  }[],
): { out: PostingSaleCorrection['out']; back: PostingReturnCorrection['back'] } {
  const out: PostingSaleCorrection['out'] = {};
  const back: PostingReturnCorrection['back'] = {};
  for (const m of movements) {
    const line = lines.get(m.sourceLineId);
    if (m.qtyDelta === 0 || line === undefined) continue;
    if (line.sold) {
      const o = out[m.itemId] ?? { qty: qty(0), value: money(0) };
      out[m.itemId] = { qty: qty(o.qty - m.qtyDelta), value: money(o.value - m.valueDelta) };
    } else {
      const at = `${line.key} ${m.locationId}`;
      const b = back[at] ?? { qty: qty(0), value: money(0) };
      back[at] = { qty: qty(b.qty + m.qtyDelta), value: money(b.value + m.valueDelta) };
    }
  }
  return { out, back };
}
