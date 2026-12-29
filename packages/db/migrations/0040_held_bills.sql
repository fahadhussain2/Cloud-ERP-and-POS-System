-- 0040 Held bills on every counter and in the back office (W2-71, D-180; POS-08; data model §10; sync spec §3, §6.2).
-- What happens to a held bill arrives as steps (family P), and `held_bills` is what the steps say now: it is always
-- written from all of them (`heldState` in packages/domain), so it can be rebuilt, and it is what every counter pulls.
-- A held bill moves no stock and no money: nothing here posts.

-- One step: a counter's own signed document, or one the server made itself, with no number and no payload: the opening
-- it agreed to (`recalled`), and a delete in the back office (no device either). Never changed, never removed.
CREATE TABLE erp.held_bill_steps (
  id uuid PRIMARY KEY,
  -- The order they arrived in: it decides only between two sales of one bill, or two holds made from the same one.
  arrival bigint GENERATED ALWAYS AS IDENTITY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  held_bill_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('held', 'recalled', 'put_back', 'pick_list', 'billed', 'deleted')),
  device_id uuid,
  number text,
  seq integer CHECK (seq > 0),
  user_id uuid NOT NULL,
  -- Whose PIN it was: a delete's owner, or the owner who let a bill be taken over.
  approved_by_user_id uuid,
  -- One recall: named by the step that opened the bill and by the one that ended it.
  opening_id uuid,
  -- The `held` step it was opened from.
  base_id uuid,
  takes_over_id uuid,
  -- False: a delete by someone who may not. Kept, and it changes nothing.
  allowed boolean NOT NULL DEFAULT true,
  reason_code text CHECK (reason_code IN ('customer_did_not_return', 'parts_did_not_fit', 'held_by_mistake', 'other')),
  note text,
  -- The sale, by id and number and no foreign key: it may arrive after the step that names it.
  sale_document_id uuid,
  sale_number text,
  at_device timestamptz NOT NULL,
  business_date date NOT NULL,
  received_at timestamptz NOT NULL,
  payload jsonb,
  payload_hash bytea,
  signature bytea,
  client_version text,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES erp.branches (tenant_id, id),
  FOREIGN KEY (tenant_id, device_id) REFERENCES erp.devices (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES erp.users (tenant_id, id),
  FOREIGN KEY (tenant_id, approved_by_user_id) REFERENCES erp.users (tenant_id, id),
  UNIQUE (tenant_id, device_id, seq),
  CHECK (num_nonnulls(number, seq, payload, payload_hash, signature, client_version) IN (0, 6)),
  CHECK (number IS NOT NULL OR kind IN ('recalled', 'deleted')),
  CHECK (device_id IS NOT NULL OR kind = 'deleted'),
  CHECK (kind <> 'deleted' OR (reason_code IS NOT NULL AND approved_by_user_id IS NOT NULL)),
  CHECK (kind <> 'billed' OR (sale_document_id IS NOT NULL AND sale_number IS NOT NULL))
);
CREATE INDEX held_bill_steps_bill_idx ON erp.held_bill_steps (tenant_id, held_bill_id, arrival);
SELECT erp.enable_tenant_rls('erp.held_bill_steps');
REVOKE UPDATE, DELETE ON erp.held_bill_steps FROM erp_app;

CREATE TABLE erp.held_bills (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('held', 'open', 'billed', 'deleted')),
  -- The first hold. The sale counts for this person in the reports.
  held_at timestamptz NOT NULL,
  held_by_user_id uuid NOT NULL,
  held_device_id uuid NOT NULL,
  held_device_code text NOT NULL,
  held_total bigint NOT NULL,
  -- The hold whose content it has now: the only counter that may open it without the internet.
  content_step_id uuid NOT NULL,
  content_device_id uuid NOT NULL,
  content_device_code text NOT NULL,
  label text,
  customer_party_id uuid,
  walkin_phone text,
  line_count integer NOT NULL,
  total bigint NOT NULL,
  -- The open bill as its counter saved it, for the counter that opens it next; null once it is over.
  bill jsonb,
  pick_list_at timestamptz,
  opening_id uuid,
  open_device_id uuid,
  open_device_code text,
  open_by_user_id uuid,
  opened_at timestamptz,
  -- What came off between a recall and the next hold or the sale.
  taken_off_count integer NOT NULL,
  taken_off_value bigint NOT NULL,
  sale_document_id uuid,
  sale_number text,
  billed_at timestamptz,
  billed_by_user_id uuid,
  billed_device_code text,
  billed_total bigint,
  delete_at timestamptz,
  delete_by_user_id uuid,
  -- Null: in the back office.
  delete_device_code text,
  delete_reason text,
  delete_note text,
  row_version bigint NOT NULL,
  txid xid8 NOT NULL,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL,
  created_by_user_id uuid,
  updated_at timestamptz NOT NULL,
  updated_by_user_id uuid,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES erp.branches (tenant_id, id),
  FOREIGN KEY (tenant_id, held_by_user_id) REFERENCES erp.users (tenant_id, id),
  UNIQUE (tenant_id, id),
  CHECK ((status IN ('held', 'open')) = (bill IS NOT NULL)),
  CHECK ((status = 'open') = (opening_id IS NOT NULL)),
  CHECK ((status = 'billed') = (sale_number IS NOT NULL)),
  CHECK ((status = 'deleted') = (delete_at IS NOT NULL))
);
CREATE INDEX held_bills_list_idx ON erp.held_bills (tenant_id, branch_id, status, held_at);
CREATE INDEX held_bills_sale_idx ON erp.held_bills (tenant_id, sale_number) WHERE sale_number IS NOT NULL;
SELECT erp.enable_tenant_rls('erp.held_bills');
SELECT erp.enable_sync('erp.held_bills');
SELECT erp.enable_audit('erp.held_bills');
SELECT erp.enable_sync_notify('erp.held_bills');
REVOKE DELETE ON erp.held_bills FROM erp_app;

-- Family P in the push bookkeeping, like every family.
ALTER TABLE erp.sync_inbox DROP CONSTRAINT sync_inbox_family_check;
ALTER TABLE erp.sync_inbox ADD CONSTRAINT sync_inbox_family_check
  CHECK (family IN ('S', 'H', 'R', 'M', 'Z', 'V', 'P'));
ALTER TABLE erp.device_series DROP CONSTRAINT device_series_family_check;
ALTER TABLE erp.device_series ADD CONSTRAINT device_series_family_check
  CHECK (family IN ('S', 'H', 'R', 'M', 'Z', 'V', 'P'));
ALTER TABLE erp.sequence_gaps DROP CONSTRAINT sequence_gaps_family_check;
ALTER TABLE erp.sequence_gaps ADD CONSTRAINT sequence_gaps_family_check
  CHECK (family IN ('S', 'H', 'R', 'M', 'Z', 'V', 'P'));

ALTER TABLE erp.exceptions DROP CONSTRAINT exceptions_kind_check;
ALTER TABLE erp.exceptions ADD CONSTRAINT exceptions_kind_check CHECK (kind IN ('below_floor_no_override',
  'discount_over_limit', 'document_inconsistent', 'credit_limit_exceeded', 'offline_cap_exceeded', 'negative_stock',
  'missing_handover', 'handover_amount_mismatch', 'cash_received_for_void', 'seq_gap', 'clock_skew',
  'revoked_device_doc', 'bad_signature', 'no_cost', 'posting_failed', 'posted_after_lock', 'duplicate_handover',
  'handover_not_permitted', 'cash_not_permitted', 'float_mismatch', 'void_not_permitted', 'duplicate_void',
  'return_over_quantity', 'return_original_invalid', 'return_price_mismatch', 'return_not_permitted',
  'refund_before_payment', 'void_cash_duplicate', 'void_cash_not_voided', 'void_cash_without_handover',
  'void_cash_amount_mismatch', 'bank_missing', 'bank_not_linked', 'unknown_fitter', 'labour_over_limit',
  'fitter_overpaid', 'void_of_corrected_bill', 'return_of_corrected_bill', 'refund_paid_for_void',
  'held_delete_not_permitted', 'held_billed_twice'));
