import { money, sub, sum, type Money } from '@erp/domain';

/** A method in use in a split payment; `typed` once somebody has typed its amount. */
export interface SplitPart {
  code: string;
  typed?: Money | undefined;
}

/**
 * What each part of a split pays (W2-59 part C, D-169, POS spec §12): the first part nobody typed in takes the rest,
 * never below 0; a typed amount is never changed. `left` is what is still to cover, below 0 when it is too much.
 */
export function splitParts(
  total: Money,
  parts: readonly SplitPart[],
): { amounts: Record<string, Money>; left: Money } {
  const left = sub(total, sum(parts.map((p) => p.typed ?? money(0))));
  const taker = parts.find((p) => p.typed === undefined);
  const rest = left > 0 ? left : money(0);
  return {
    amounts: Object.fromEntries(parts.map((p) => [p.code, p.typed ?? (p === taker ? rest : money(0))])),
    left: taker ? sub(left, rest) : left,
  };
}
