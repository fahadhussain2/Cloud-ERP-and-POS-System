-- 0030 Amend and cancel a posted purchase return (W2-34, D-144; posting rules §5.2a; owner answers 1–4), as 0029 does
-- for goods receipts. A posted return never changes (rule 3): a new version replaces it. Amend makes a draft copy
-- (`replaces_id`, the next `version`), changed and posted with a reason; Cancel posts a version with no lines at once.
-- The posting of a version is the difference from the one it replaces (source type `return_amendment`). Whether a
-- return is replaced is read from the version that points to it, so the posted row is never touched.

ALTER TABLE erp.purchase_returns
  -- The version this one replaces (the same tenant's); null on an original.
  ADD COLUMN replaces_id uuid,
  -- 0 for an original, then 1, 2…; the number is the original's with -1, -2… (taken when it is posted).
  ADD COLUMN version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  -- A cancellation: no lines, total 0, posted when it is made.
  ADD COLUMN cancelled boolean NOT NULL DEFAULT false,
  -- Why it was amended or cancelled (owner answer 3: required to post).
  ADD COLUMN amend_reason text CHECK (char_length(amend_reason) <= 500),
  ADD FOREIGN KEY (tenant_id, replaces_id) REFERENCES erp.purchase_returns (tenant_id, id),
  ADD CHECK ((replaces_id IS NULL) = (version = 0)),
  ADD CHECK (NOT cancelled OR (replaces_id IS NOT NULL AND status = 'posted' AND total = 0)),
  ADD CHECK (status = 'draft' OR replaces_id IS NULL OR amend_reason IS NOT NULL);

-- A return is replaced at most once, drafts included: one draft amendment at a time, and two people can't both amend
-- or cancel the same version.
CREATE UNIQUE INDEX purchase_returns_replaces_key ON erp.purchase_returns (tenant_id, replaces_id)
  WHERE replaces_id IS NOT NULL;

ALTER TABLE erp.postings DROP CONSTRAINT postings_source_type_check;
ALTER TABLE erp.postings ADD CONSTRAINT postings_source_type_check CHECK (source_type IN ('sale', 'cash_handover',
  'payment', 'cash_movement', 'cash_session', 'sales_void', 'opening', 'goods_receipt', 'purchase_return',
  'supplier_payment', 'stock_transfer', 'stock_transfer_receipt', 'stock_adjustment', 'customer_receipt', 'expense',
  'fund_transfer', 'journal_voucher', 'receipt_amendment', 'return_amendment'));

-- pur.return.amend (owner answer 1) for the roles made from the Manager template, as the template now has it; the
-- Owner's `*` covers it, the Purchaser doesn't get it. As 0029: the tenants found with RLS off, each changed in its
-- own context.
-- BEGIN return-amend
ALTER TABLE erp.roles NO FORCE ROW LEVEL SECURITY;
ALTER TABLE erp.roles DISABLE ROW LEVEL SECURITY;
CREATE TEMPORARY TABLE return_amend_tenants ON COMMIT DROP AS
  SELECT DISTINCT tenant_id FROM erp.roles
  WHERE template_key = 'manager' AND NOT 'pur.return.amend' = ANY (permissions);
ALTER TABLE erp.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE erp.roles FORCE ROW LEVEL SECURITY;
DO $$
DECLARE
  t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM return_amend_tenants LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    UPDATE erp.roles SET permissions = array_append(permissions, 'pur.return.amend')
    WHERE template_key = 'manager' AND NOT 'pur.return.amend' = ANY (permissions);
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
-- END return-amend
