-- 0027 A bank on each payment (W2-23 part B, D-131). A non-cash method takes money into one or more banks, in the
-- order the cashier sees them (erp.payment_method_banks; the first is also payment_methods.bank_account_id, for a
-- document that names none, owner answer 6). Each sale payment and desk collection keeps the bank it went into, and
-- posts there. A link is never deleted: one the owner takes away goes inactive, so which banks a method took is kept.
CREATE TABLE erp.payment_method_banks (
  id uuid PRIMARY KEY DEFAULT erp.uuid_v7(),
  tenant_id uuid NOT NULL REFERENCES erp.tenants (id),
  payment_method_id uuid NOT NULL,
  bank_account_id uuid NOT NULL,
  -- The bank's name as the counter shows it: copied by the triggers below, so a counter needs no bank list.
  bank_name text NOT NULL,
  -- 1 = first: the bank a payment that names none goes into.
  sort smallint NOT NULL CHECK (sort > 0),
  is_active boolean NOT NULL DEFAULT true,
  row_version bigint NOT NULL,
  txid xid8 NOT NULL,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL,
  created_by_user_id uuid,
  updated_at timestamptz NOT NULL,
  updated_by_user_id uuid,
  FOREIGN KEY (tenant_id, payment_method_id) REFERENCES erp.payment_methods (tenant_id, id),
  FOREIGN KEY (tenant_id, bank_account_id) REFERENCES erp.bank_accounts (tenant_id, id),
  UNIQUE (tenant_id, payment_method_id, bank_account_id)
);
SELECT erp.enable_tenant_rls('erp.payment_method_banks');
SELECT erp.enable_sync('erp.payment_method_banks');
SELECT erp.enable_sync_notify('erp.payment_method_banks');
SELECT erp.enable_audit('erp.payment_method_banks');
SELECT erp.enable_audit_log('erp.payment_method_banks');

-- The bank's name, from the bank, on every write of the link.
CREATE FUNCTION erp.payment_method_bank_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.bank_name := (SELECT name FROM erp.bank_accounts WHERE tenant_id = NEW.tenant_id AND id = NEW.bank_account_id);
  RETURN NEW;
END $$;
CREATE TRIGGER bank_name BEFORE INSERT OR UPDATE ON erp.payment_method_banks
  FOR EACH ROW EXECUTE FUNCTION erp.payment_method_bank_name();

-- A bank renamed: its links carry the new name, so the counters pull them again.
CREATE FUNCTION erp.payment_method_banks_rename() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE erp.payment_method_banks SET bank_name = NEW.name
  WHERE tenant_id = NEW.tenant_id AND bank_account_id = NEW.id AND bank_name IS DISTINCT FROM NEW.name;
  RETURN NULL;
END $$;
CREATE TRIGGER payment_method_banks_rename AFTER UPDATE OF name ON erp.bank_accounts
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name) EXECUTE FUNCTION erp.payment_method_banks_rename();

-- The bank a payment went into (sales_payments: negative = refunded from it). Null: cash, on account, or a desk
-- collection by a method with no bank.
ALTER TABLE erp.sales_payments ADD COLUMN bank_account_id uuid;
ALTER TABLE erp.sales_payments
  ADD FOREIGN KEY (tenant_id, bank_account_id) REFERENCES erp.bank_accounts (tenant_id, id);
ALTER TABLE erp.payments ADD COLUMN bank_account_id uuid;
ALTER TABLE erp.payments ADD FOREIGN KEY (tenant_id, bank_account_id) REFERENCES erp.bank_accounts (tenant_id, id);

-- A payment that names no bank by a method with several (a counter from before W2-23), and a bank the method doesn't
-- take. Recorded by the server only: an old counter can't read these kinds, so they never reach its push response.
ALTER TABLE erp.exceptions DROP CONSTRAINT exceptions_kind_check;
ALTER TABLE erp.exceptions ADD CONSTRAINT exceptions_kind_check CHECK (kind IN ('below_floor_no_override',
  'discount_over_limit', 'document_inconsistent', 'credit_limit_exceeded', 'offline_cap_exceeded', 'negative_stock',
  'missing_handover', 'handover_amount_mismatch', 'cash_received_for_void', 'seq_gap', 'clock_skew',
  'revoked_device_doc', 'bad_signature', 'no_cost', 'posting_failed', 'posted_after_lock', 'duplicate_handover',
  'handover_not_permitted', 'cash_not_permitted', 'float_mismatch', 'void_not_permitted', 'duplicate_void',
  'return_over_quantity', 'return_original_invalid', 'return_price_mismatch', 'return_not_permitted',
  'refund_before_payment', 'void_cash_duplicate', 'void_cash_not_voided', 'void_cash_without_handover',
  'void_cash_amount_mismatch', 'bank_missing', 'bank_not_linked'));

-- BEGIN payment-banks
-- Every tenant, each in its own context (the migration role is under the forced RLS; the changes are audited per
-- tenant): each method with a bank takes that bank, first; each stored non-cash payment gets the bank it was posted
-- to (its posting's context), else its method's bank of today. Runs again harmlessly.
DO $$
DECLARE
  t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM erp.tenant_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    INSERT INTO erp.payment_method_banks (tenant_id, payment_method_id, bank_account_id, sort)
      SELECT m.tenant_id, m.id, m.bank_account_id, 1 FROM erp.payment_methods m WHERE m.bank_account_id IS NOT NULL
      ON CONFLICT (tenant_id, payment_method_id, bank_account_id) DO NOTHING;
    UPDATE erp.sales_payments p SET bank_account_id = coalesce(
        (SELECT b.id FROM erp.postings g JOIN erp.bank_accounts b
           ON b.gl_account_id::text = g.context -> 'accounts' -> 'methods' ->> m.code
         WHERE g.source_type = 'sale' AND g.source_id = p.document_id),
        m.bank_account_id)
      FROM erp.payment_methods m
      WHERE m.id = p.method_id AND p.bank_account_id IS NULL AND m.code NOT IN ('cash', 'on_account');
    UPDATE erp.payments p SET bank_account_id = coalesce(
        (SELECT b.id FROM erp.postings g JOIN erp.bank_accounts b
           ON b.gl_account_id::text = g.context -> 'accounts' -> 'methods' ->> m.code
         WHERE g.source_type = 'payment' AND g.source_id = p.id),
        m.bank_account_id)
      FROM erp.payment_methods m
      WHERE m.id = p.method_id AND p.bank_account_id IS NULL AND m.code NOT IN ('cash', 'on_account');
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
-- END payment-banks
