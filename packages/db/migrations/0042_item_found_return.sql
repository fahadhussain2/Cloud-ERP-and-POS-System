-- A return whose bill was found by an item on it (W2-77, D-186, POS-12): a manager approves it with their PIN, and the
-- approval is a kind of its own, so the reports can name it. No row changes; the list only gets longer.
ALTER TABLE erp.overrides DROP CONSTRAINT overrides_kind_check;
ALTER TABLE erp.overrides ADD CONSTRAINT overrides_kind_check CHECK (kind IN ('below_list', 'below_floor',
  'credit_limit', 'offline_cap', 'no_receipt_return', 'return_permission', 'return_outside_policy', 'void', 'reprint',
  'refund_transfer', 'labour_over_limit', 'labour_refund', 'item_found_return'));
