-- 0038 Correct a return or exchange in the back office (W2-54, D-164; posting rules §4.7), as a bill (0035): the owner
-- or a manager makes a new version that replaces it, and its posting is only the difference (source type
-- `return_correction`). A refund a bank or wallet sent anyway is kept as sent and collected back in cash at the desk
-- or put on the customer's account (give_back `on_account`).

-- Why: a return's condition may be wrong (Shop or Damaged); its customer never changes.
ALTER TABLE erp.sales_documents DROP CONSTRAINT sales_documents_correct_reason_check;
ALTER TABLE erp.sales_documents ADD CONSTRAINT sales_documents_correct_reason_check
  CHECK (correct_reason IN ('wrong_item', 'wrong_price', 'wrong_payment', 'wrong_customer', 'wrong_labour',
    'wrong_condition', 'other'));

-- Has the bank received it (money in) or sent it (a refund)? Yes, and the extra was given back in cash at the desk,
-- by transfer from that bank, or (a refund only) put on the customer's account.
ALTER TABLE erp.sales_correction_payments DROP CONSTRAINT sales_correction_payments_give_back_check;
ALTER TABLE erp.sales_correction_payments ADD CONSTRAINT sales_correction_payments_give_back_check
  CHECK (give_back IN ('cash', 'transfer', 'on_account'));

ALTER TABLE erp.postings DROP CONSTRAINT postings_source_type_check;
ALTER TABLE erp.postings ADD CONSTRAINT postings_source_type_check CHECK (source_type IN ('sale', 'cash_handover',
  'payment', 'cash_movement', 'cash_session', 'sales_void', 'opening', 'goods_receipt', 'purchase_return',
  'supplier_payment', 'stock_transfer', 'stock_transfer_receipt', 'stock_adjustment', 'customer_receipt', 'expense',
  'fund_transfer', 'journal_voucher', 'receipt_amendment', 'return_amendment', 'sale_correction',
  'return_correction'));

-- sales.return.correct for the roles made from the Manager template, as the template now has it (answer 2: owner and
-- manager); the Owner's `*` covers it. As 0035: the tenants found with RLS off, each changed in its own context.
-- BEGIN return-correct
ALTER TABLE erp.roles NO FORCE ROW LEVEL SECURITY;
ALTER TABLE erp.roles DISABLE ROW LEVEL SECURITY;
CREATE TEMPORARY TABLE return_correct_tenants ON COMMIT DROP AS
  SELECT DISTINCT tenant_id FROM erp.roles
  WHERE template_key = 'manager' AND NOT 'sales.return.correct' = ANY (permissions);
ALTER TABLE erp.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE erp.roles FORCE ROW LEVEL SECURITY;
DO $$
DECLARE
  t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM return_correct_tenants LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    UPDATE erp.roles SET permissions = array_append(permissions, 'sales.return.correct')
    WHERE template_key = 'manager' AND NOT 'sales.return.correct' = ANY (permissions);
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
-- END return-correct
