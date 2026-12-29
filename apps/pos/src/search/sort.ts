// Sorting the Stock position by a column (D-179, POS spec §20). Pure, as the search index is.

/** The table's columns, in their order. */
export const SORT_COLUMNS = ['item', 'stock', 'cost', 'sale', 'rack', 'brand', 'category', 'fits'] as const;
export type SortBy = (typeof SORT_COLUMNS)[number];
export interface Sort {
  by: SortBy;
  /** Least, lowest or A first. */
  up: boolean;
}

/** The numbers inside a text count as numbers (R3-A2 before R3-A10); small and capital letters are the same. */
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Rows by one value each: a row without one is last both ways, and equal values keep the order they came in. */
export function sortRows<T>(
  rows: readonly T[],
  valueOf: (row: T) => string | number | null | undefined,
  up: boolean,
): T[] {
  const withValue: { row: T; value: string | number }[] = [];
  const without: T[] = [];
  for (const row of rows) {
    const value = valueOf(row);
    if (value === null || value === undefined || value === '') without.push(row);
    else withValue.push({ row, value });
  }
  const way = up ? 1 : -1;
  withValue.sort(
    (a, b) =>
      way *
      (typeof a.value === 'number' && typeof b.value === 'number'
        ? a.value - b.value
        : collator.compare(String(a.value), String(b.value))),
  );
  return [...withValue.map((x) => x.row), ...without];
}
