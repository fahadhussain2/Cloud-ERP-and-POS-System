-- 0039 A last cost without a date in the opening (W2-56, D-167): an item with no purchase in the legacy dump gets the
-- legacy cost price as its last cost, and nobody knows when or from whom it was bought. A date still needs a cost.
-- `item_costs` and `item_cost_prices` already allow a last cost without a date.
ALTER TABLE erp.opening_balance_lines DROP CONSTRAINT opening_balance_lines_check1;
ALTER TABLE erp.opening_balance_lines ADD CONSTRAINT opening_balance_lines_check1
  CHECK (last_receipt_at IS NULL OR last_cost IS NOT NULL);
