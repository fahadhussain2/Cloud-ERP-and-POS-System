-- 0036 Cash in safe on back-office payments and receipts (W2-51, D-160; posting rules §5.1, §6). A supplier payment and
-- a customer receipt with no bank are paid from, or received into, the safe (CASH_SAFE), as an expense already is. A
-- goods receipt paid with the bill says the safe with `paid_from_safe`: there a null bank already means "on account".
-- The cash drawer is never named here; it stays the desk's (D-098, D-108). The posted guards compare whole rows, so
-- the new column is covered.

ALTER TABLE erp.supplier_payments ALTER COLUMN bank_account_id DROP NOT NULL;
ALTER TABLE erp.customer_receipts ALTER COLUMN bank_account_id DROP NOT NULL;

ALTER TABLE erp.goods_receipts
  ADD COLUMN paid_from_safe boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT goods_receipts_paid_from_one_check CHECK (NOT (paid_from_safe AND paid_from_bank_account_id IS NOT NULL));
