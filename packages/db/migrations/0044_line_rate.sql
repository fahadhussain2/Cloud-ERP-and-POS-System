-- The price of a bill's line before the discount typed on it (W2-79, D-188, POS-04), only where that says more than
-- the list price does: a lower price without a discount, or a discount off a changed price. NULL on every other line and
-- on every line made before, which read as they did (`shownLine` in packages/domain). `unit_price` stays what was paid
-- for a piece, and `line_discount` stays the list amount less the amount: no stored figure changes its meaning. A rate
-- below the price paid is taken and reported, never refused (CLAUDE.md rule 7), so the table has no rule against it.
-- The table's tenant rule, sync and audit are there already (0008) and take the column in.
ALTER TABLE erp.sales_lines
  ADD COLUMN rate bigint CHECK (rate >= 0);
