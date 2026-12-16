-- 0035 Correct a bill in the back office (W2-50, D-159; posting rules §4.6). A finalized bill never changes (rule 3):
-- the owner or a manager makes a new version that replaces it (`replaces_id`, the next `version`, the number with -1,
-- -2…), and the old one is marked `replaced`. The new version is a sales document like any other, made by the back
-- office: no device sequence, payload hash or signature, but the counter that sold the bill stays its device (the
-- counters and the desk keep a device on every bill they pull). Its posting is only the difference from the version
-- it replaces (source type `sale_correction`); its cash difference goes to the desk's queue like any bill's.

ALTER TABLE erp.sales_documents
  -- The version this one replaces (the same tenant's); null on a bill from a counter.
  ADD COLUMN replaces_id uuid,
  -- 0 for a counter's bill, then 1, 2…
  ADD COLUMN version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  ADD COLUMN origin text NOT NULL DEFAULT 'device' CHECK (origin IN ('device', 'backoffice')),
  -- Why and by whom (owner answer: required).
  ADD COLUMN correct_reason text CHECK (correct_reason IN ('wrong_item', 'wrong_price', 'wrong_payment',
    'wrong_customer', 'wrong_labour', 'other')),
  ADD COLUMN correct_note text CHECK (char_length(correct_note) <= 200),
  ADD COLUMN corrected_by_user_id uuid,
  ADD FOREIGN KEY (tenant_id, replaces_id) REFERENCES erp.sales_documents (tenant_id, id),
  ADD FOREIGN KEY (tenant_id, corrected_by_user_id) REFERENCES erp.users (tenant_id, id),
  ADD CHECK ((replaces_id IS NULL) = (version = 0)),
  ADD CHECK ((replaces_id IS NULL) = (origin = 'device')),
  ADD CHECK (origin = 'device' OR (correct_reason IS NOT NULL AND corrected_by_user_id IS NOT NULL));

-- A back-office version has no device sequence, hash or signature; a counter's bill always has them.
ALTER TABLE erp.sales_documents ALTER COLUMN seq DROP NOT NULL;
ALTER TABLE erp.sales_documents ALTER COLUMN payload_hash DROP NOT NULL;
ALTER TABLE erp.sales_documents ALTER COLUMN signature DROP NOT NULL;
ALTER TABLE erp.sales_documents ADD CONSTRAINT sales_documents_origin_signed_check CHECK (
  (origin = 'device') = (seq IS NOT NULL AND payload_hash IS NOT NULL AND signature IS NOT NULL));

ALTER TABLE erp.sales_documents DROP CONSTRAINT sales_documents_status_check;
ALTER TABLE erp.sales_documents ADD CONSTRAINT sales_documents_status_check
  CHECK (status IN ('finalized', 'voided', 'replaced'));

-- A bill is replaced at most once: two people correcting the same version at once, the second is refused.
CREATE UNIQUE INDEX sales_documents_replaces_key ON erp.sales_documents (tenant_id, replaces_id)
  WHERE replaces_id IS NOT NULL;

-- Each bank or wallet amount a correction took off, and the answer to "Has the bank received it?" (owner, 16 Dec:
-- required, kept with the name): No, it never came; Yes, and it was given back in cash at the desk or by transfer
-- from that bank, with its reference.
CREATE TABLE erp.sales_correction_payments (
  id uuid PRIMARY KEY DEFAULT erp.uuid_v7(),
  tenant_id uuid NOT NULL,
  -- The version that took it off.
  document_id uuid NOT NULL,
  line_no smallint NOT NULL CHECK (line_no > 0),
  method_id uuid NOT NULL,
  bank_account_id uuid,
  amount bigint NOT NULL CHECK (amount > 0),
  received boolean NOT NULL,
  give_back text CHECK (give_back IN ('cash', 'transfer')),
  reference text CHECK (char_length(reference) BETWEEN 1 AND 40),
  answered_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, document_id) REFERENCES erp.sales_documents (tenant_id, id),
  FOREIGN KEY (tenant_id, method_id) REFERENCES erp.payment_methods (tenant_id, id),
  FOREIGN KEY (tenant_id, bank_account_id) REFERENCES erp.bank_accounts (tenant_id, id),
  FOREIGN KEY (tenant_id, answered_by_user_id) REFERENCES erp.users (tenant_id, id),
  UNIQUE (tenant_id, document_id, line_no),
  CHECK (received = (give_back IS NOT NULL)),
  CHECK ((give_back = 'transfer') = (reference IS NOT NULL))
);
SELECT erp.enable_tenant_rls('erp.sales_correction_payments');
REVOKE UPDATE, DELETE ON erp.sales_correction_payments FROM erp_app;

-- Bills up to this many days old may be corrected (owner, 16 Dec: 90, its own setting; returns keep theirs).
ALTER TABLE erp.tenants ADD COLUMN correction_window_days integer NOT NULL DEFAULT 90
  CHECK (correction_window_days BETWEEN 0 AND 3650);

-- Fitter pays back (owner, 16 Dec): cash a fitter hands back at the desk for what he owes the shop, naming him.
ALTER TABLE erp.cash_movements DROP CONSTRAINT cash_movements_kind_check;
ALTER TABLE erp.cash_movements ADD CONSTRAINT cash_movements_kind_check
  CHECK (kind IN ('expense', 'supplier_payment', 'bank_deposit', 'to_safe', 'from_safe', 'void_cash',
    'fitter_payment', 'fitter_payback'));
ALTER TABLE erp.cash_movements DROP CONSTRAINT cash_movements_party_check;
ALTER TABLE erp.cash_movements ADD CONSTRAINT cash_movements_party_check
  CHECK ((party_id IS NOT NULL) = (kind IN ('supplier_payment', 'fitter_payment', 'fitter_payback')));

ALTER TABLE erp.postings DROP CONSTRAINT postings_source_type_check;
ALTER TABLE erp.postings ADD CONSTRAINT postings_source_type_check CHECK (source_type IN ('sale', 'cash_handover',
  'payment', 'cash_movement', 'cash_session', 'sales_void', 'opening', 'goods_receipt', 'purchase_return',
  'supplier_payment', 'stock_transfer', 'stock_transfer_receipt', 'stock_adjustment', 'customer_receipt', 'expense',
  'fund_transfer', 'journal_voucher', 'receipt_amendment', 'return_amendment', 'sale_correction'));

-- Accepted and flagged, never refused (rule 7): a counter that didn't know a bill was corrected voids or returns it.
ALTER TABLE erp.exceptions DROP CONSTRAINT exceptions_kind_check;
ALTER TABLE erp.exceptions ADD CONSTRAINT exceptions_kind_check CHECK (kind IN ('below_floor_no_override',
  'discount_over_limit', 'document_inconsistent', 'credit_limit_exceeded', 'offline_cap_exceeded', 'negative_stock',
  'missing_handover', 'handover_amount_mismatch', 'cash_received_for_void', 'seq_gap', 'clock_skew',
  'revoked_device_doc', 'bad_signature', 'no_cost', 'posting_failed', 'posted_after_lock', 'duplicate_handover',
  'handover_not_permitted', 'cash_not_permitted', 'float_mismatch', 'void_not_permitted', 'duplicate_void',
  'return_over_quantity', 'return_original_invalid', 'return_price_mismatch', 'return_not_permitted',
  'refund_before_payment', 'void_cash_duplicate', 'void_cash_not_voided', 'void_cash_without_handover',
  'void_cash_amount_mismatch', 'bank_missing', 'bank_not_linked', 'unknown_fitter', 'labour_over_limit',
  'fitter_overpaid', 'void_of_corrected_bill', 'return_of_corrected_bill'));

-- sales.bill.correct for the roles made from the Manager template, as the template now has it; the Owner's `*` covers
-- it and sales.bill.correct_transfer. As 0029: the tenants found with RLS off, each changed in its own context.
-- BEGIN bill-correct
ALTER TABLE erp.roles NO FORCE ROW LEVEL SECURITY;
ALTER TABLE erp.roles DISABLE ROW LEVEL SECURITY;
CREATE TEMPORARY TABLE bill_correct_tenants ON COMMIT DROP AS
  SELECT DISTINCT tenant_id FROM erp.roles
  WHERE template_key = 'manager' AND NOT 'sales.bill.correct' = ANY (permissions);
ALTER TABLE erp.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE erp.roles FORCE ROW LEVEL SECURITY;
DO $$
DECLARE
  t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM bill_correct_tenants LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    UPDATE erp.roles SET permissions = array_append(permissions, 'sales.bill.correct')
    WHERE template_key = 'manager' AND NOT 'sales.bill.correct' = ANY (permissions);
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
-- END bill-correct
