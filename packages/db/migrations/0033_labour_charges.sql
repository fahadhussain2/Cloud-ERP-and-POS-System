-- 0033 Labour Charges (W2-39, D-149; POS-02, CSH-06; posting rules §4.1, §4.2, §4.5). A fitter outside the shop fits
-- a part; his charge goes on the customer's bill and is his money, not the shop's sales: a liability per fitter, paid
-- from the desk's drawer every day. Fitters are parties with a fitter account (as suppliers have a supplier account);
-- a bill's labour lines are their own table (a sales line always names an item); the shop's limit for a charge with
-- no manager's PIN is a column on the tenant row, which counters receive (answer 5).

-- 2150 Labour payable (fitters), kept per fitter on the party ledger.
ALTER TABLE erp.accounts DROP CONSTRAINT accounts_system_role_check;
ALTER TABLE erp.accounts ADD CONSTRAINT accounts_system_role_check CHECK (system_role IN (
  'CASH_DRAWER', 'CASH_IN_TRANSIT', 'AR_CONTROL', 'AP_CONTROL', 'INVENTORY', 'COGS', 'SALES', 'SALES_RETURNS',
  'SALES_DISCOUNT', 'ROUNDING', 'CASH_SHORT_OVER', 'INVENTORY_ADJUSTMENT', 'PURCHASE_PRICE_VARIANCE',
  'OPENING_BALANCE_EQUITY', 'RETAINED_EARNINGS', 'TAX_PAYABLE', 'TAX_RECOVERABLE', 'SUSPENSE', 'CASH_SAFE',
  'LABOUR_PAYABLE'));
ALTER TABLE erp.party_ledger_entries DROP CONSTRAINT party_ledger_entries_role_check;
ALTER TABLE erp.party_ledger_entries ADD CONSTRAINT party_ledger_entries_role_check
  CHECK (role IN ('customer', 'supplier', 'fitter'));
ALTER TABLE erp.party_balances DROP CONSTRAINT party_balances_role_check;
ALTER TABLE erp.party_balances ADD CONSTRAINT party_balances_role_check
  CHECK (role IN ('customer', 'supplier', 'fitter'));

-- A party is a fitter when it has a live fitter account. Its code is unique among all parties, as today.
CREATE TABLE erp.fitter_accounts (
  id uuid PRIMARY KEY DEFAULT erp.uuid_v7(),
  tenant_id uuid NOT NULL,
  party_id uuid NOT NULL,
  row_version bigint NOT NULL,
  txid xid8 NOT NULL,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL,
  created_by_user_id uuid,
  updated_at timestamptz NOT NULL,
  updated_by_user_id uuid,
  FOREIGN KEY (tenant_id, party_id) REFERENCES erp.parties (tenant_id, id),
  UNIQUE (tenant_id, party_id)
);
SELECT erp.enable_tenant_rls('erp.fitter_accounts');
SELECT erp.enable_sync('erp.fitter_accounts');
SELECT erp.enable_audit('erp.fitter_accounts');
SELECT erp.enable_audit_log('erp.fitter_accounts');

-- A bill's Labour Charges: + charged on a sale or exchange, − refunded on a return (with the line it refunds). The
-- fitter is whom the counter named; one the server doesn't know is kept as sent (no foreign key) and flagged (rule 7).
CREATE TABLE erp.sales_labour_lines (
  id uuid PRIMARY KEY DEFAULT erp.uuid_v7(),
  tenant_id uuid NOT NULL,
  document_id uuid NOT NULL,
  line_no smallint NOT NULL CHECK (line_no > 0),
  fitter_party_id uuid NOT NULL,
  amount bigint NOT NULL CHECK (amount <> 0),
  original_labour_line_id uuid,
  row_version bigint NOT NULL,
  txid xid8 NOT NULL,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL,
  created_by_user_id uuid,
  updated_at timestamptz NOT NULL,
  updated_by_user_id uuid,
  FOREIGN KEY (tenant_id, document_id) REFERENCES erp.sales_documents (tenant_id, id),
  FOREIGN KEY (tenant_id, original_labour_line_id) REFERENCES erp.sales_labour_lines (tenant_id, id),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, document_id, line_no),
  CHECK (amount < 0 OR original_labour_line_id IS NULL)
);
CREATE INDEX sales_labour_lines_fitter_idx ON erp.sales_labour_lines (tenant_id, fitter_party_id);
CREATE INDEX sales_labour_lines_original_idx ON erp.sales_labour_lines (tenant_id, original_labour_line_id)
  WHERE original_labour_line_id IS NOT NULL;
SELECT erp.enable_tenant_rls('erp.sales_labour_lines');
SELECT erp.enable_sync('erp.sales_labour_lines');
SELECT erp.enable_audit('erp.sales_labour_lines');

-- The bill's Labour Charges in its total (0 on every bill before).
ALTER TABLE erp.sales_documents ADD COLUMN labour_total bigint NOT NULL DEFAULT 0;

-- A fitter payment from the drawer names the fitter in `party_id`.
ALTER TABLE erp.cash_movements DROP CONSTRAINT cash_movements_kind_check;
ALTER TABLE erp.cash_movements ADD CONSTRAINT cash_movements_kind_check
  CHECK (kind IN ('expense', 'supplier_payment', 'bank_deposit', 'to_safe', 'from_safe', 'void_cash',
    'fitter_payment'));
-- 0012's unnamed check tied `party_id` to supplier payments only; a fitter payment names a party too.
ALTER TABLE erp.cash_movements DROP CONSTRAINT cash_movements_check1;
ALTER TABLE erp.cash_movements ADD CONSTRAINT cash_movements_party_check
  CHECK ((party_id IS NOT NULL) = (kind IN ('supplier_payment', 'fitter_payment')));

-- A charge above the limit, approved with a manager's PIN; a refund of Labour Charges on a return.
ALTER TABLE erp.overrides DROP CONSTRAINT overrides_kind_check;
ALTER TABLE erp.overrides ADD CONSTRAINT overrides_kind_check CHECK (kind IN ('below_list', 'below_floor',
  'credit_limit', 'offline_cap', 'no_receipt_return', 'return_permission', 'return_outside_policy', 'void', 'reprint',
  'refund_transfer', 'labour_over_limit', 'labour_refund'));

-- Accepted and flagged, never refused (rule 7): a fitter the server doesn't know or who is inactive, a charge above
-- the limit with no approval, a fitter paid more than he could be paid then.
ALTER TABLE erp.exceptions DROP CONSTRAINT exceptions_kind_check;
ALTER TABLE erp.exceptions ADD CONSTRAINT exceptions_kind_check CHECK (kind IN ('below_floor_no_override',
  'discount_over_limit', 'document_inconsistent', 'credit_limit_exceeded', 'offline_cap_exceeded', 'negative_stock',
  'missing_handover', 'handover_amount_mismatch', 'cash_received_for_void', 'seq_gap', 'clock_skew',
  'revoked_device_doc', 'bad_signature', 'no_cost', 'posting_failed', 'posted_after_lock', 'duplicate_handover',
  'handover_not_permitted', 'cash_not_permitted', 'float_mismatch', 'void_not_permitted', 'duplicate_void',
  'return_over_quantity', 'return_original_invalid', 'return_price_mismatch', 'return_not_permitted',
  'refund_before_payment', 'void_cash_duplicate', 'void_cash_not_voided', 'void_cash_without_handover',
  'void_cash_amount_mismatch', 'bank_missing', 'bank_not_linked', 'unknown_fitter', 'labour_over_limit',
  'fitter_overpaid'));

-- The most Labour Charges a salesman puts on one line without a manager's PIN (answer 5): Rs 10,000; 0 = never.
ALTER TABLE erp.tenants ADD COLUMN labour_approval_limit bigint NOT NULL DEFAULT 1000000
  CHECK (labour_approval_limit >= 0);

-- BEGIN labour-books
-- Every existing tenant, each in its own context (the migration role is under the forced RLS too, and the changes are
-- audited per tenant): 2150 under 2000 Liabilities, unless the tenant already has the role or the code; and the
-- template Manager's three labour permissions (answer 3; the Owner's `*` covers them). RLS is lifted only to read
-- which tenants there are.
ALTER TABLE erp.accounts NO FORCE ROW LEVEL SECURITY;
ALTER TABLE erp.accounts DISABLE ROW LEVEL SECURITY;
CREATE TEMPORARY TABLE labour_tenants ON COMMIT DROP AS SELECT DISTINCT tenant_id FROM erp.accounts;
ALTER TABLE erp.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE erp.accounts FORCE ROW LEVEL SECURITY;
DO $$
DECLARE
  t uuid;
  p text;
BEGIN
  FOR t IN SELECT tenant_id FROM labour_tenants LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    INSERT INTO erp.accounts (tenant_id, code, name, type, parent_id, is_postable, system_role)
    SELECT t, '2150', 'Labour payable (fitters)', 'liability', l.id, true, 'LABOUR_PAYABLE'
    FROM erp.accounts l
    WHERE l.code = '2000'
      AND NOT EXISTS (SELECT 1 FROM erp.accounts a WHERE a.system_role = 'LABOUR_PAYABLE' OR a.code = '2150');
    FOREACH p IN ARRAY ARRAY['pos.labour.over_limit', 'pos.return.labour', 'fitters.edit'] LOOP
      UPDATE erp.roles SET permissions = array_append(permissions, p)
      WHERE template_key = 'manager' AND NOT p = ANY (permissions);
    END LOOP;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
-- END labour-books
