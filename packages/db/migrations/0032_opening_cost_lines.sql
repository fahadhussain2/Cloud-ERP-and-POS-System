-- 0032 Cost lines in the opening (W2-38, D-148): an item with no stock at the opening still gets its legacy cost. A
-- `cost` line names the item and its unit cost (and, when known, its last purchase); it has no quantity, location,
-- party, account or amount, so it moves no stock and adds nothing to the journal. Posting sets the item's average
-- from it only when the item has none and nothing on hand (posting rules §7).
ALTER TABLE erp.opening_balance_lines DROP CONSTRAINT opening_balance_lines_kind_check;
ALTER TABLE erp.opening_balance_lines ADD CONSTRAINT opening_balance_lines_kind_check
  CHECK (kind IN ('stock', 'cost', 'customer', 'supplier', 'account'));

ALTER TABLE erp.opening_balance_lines DROP CONSTRAINT opening_balance_lines_check;
ALTER TABLE erp.opening_balance_lines ADD CONSTRAINT opening_balance_lines_check CHECK (CASE kind
  WHEN 'stock' THEN item_id IS NOT NULL AND location_id IS NOT NULL AND qty IS NOT NULL AND qty <> 0
    AND party_id IS NULL AND account_id IS NULL AND amount IS NULL
  WHEN 'cost' THEN item_id IS NOT NULL AND unit_cost IS NOT NULL AND location_id IS NULL AND qty IS NULL
    AND party_id IS NULL AND account_id IS NULL AND amount IS NULL
  WHEN 'account' THEN account_id IS NOT NULL AND amount IS NOT NULL AND amount <> 0 AND item_id IS NULL
    AND party_id IS NULL
  ELSE party_id IS NOT NULL AND amount IS NOT NULL AND amount <> 0 AND item_id IS NULL AND account_id IS NULL
END);
