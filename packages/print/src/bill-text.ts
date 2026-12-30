import { QTY_SCALE, type Qty } from '@erp/domain';

// How a bill writes a quantity and an item, wherever it is shown or printed.

/**
 * A quantity as people read it: 2, 1.5, 1.005. The decimal text is built from the integer thousandths (no float), then
 * formatted for the locale, as formatMoney does with money.
 */
export function formatQty(q: Qty, locale: string): string {
  const abs = Math.abs(q);
  const fraction = String(abs % QTY_SCALE)
    .padStart(3, '0')
    .replace(/0+$/, '');
  const decimal = `${q < 0 ? '-' : ''}${(abs - (abs % QTY_SCALE)) / QTY_SCALE}${fraction ? `.${fraction}` : ''}`;
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(
    decimal as Intl.StringNumericLiteral,
  );
}

/** An item's name with its size, as every bill has it. A server from before W2-74 sends no size. */
export const itemName = (i: { name: string; variant?: string | null }) =>
  [i.name, i.variant].filter(Boolean).join(' ');
