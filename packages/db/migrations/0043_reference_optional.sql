-- 0043 A payment's reference is optional (W2-78, D-187; owner, 2 Jan 2027), for money in and money out. Posting never
-- reads it, and the method, the bank, the amount, the time and who took it stay required.

-- The counters, the cash desk and the server ask for it where payment_methods.requires_reference is on, so it goes off
-- for every shop; the sync trigger gives each row it changes a new version and the counters pull it (rule 8). Methods
-- taken away too: bills made with one while a counter was offline still come in. As 0027: erp.tenant_directory has no
-- row-level security (it only maps shop codes), and each shop is changed in its own context.
-- BEGIN reference-optional
DO $$
DECLARE
  t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM erp.tenant_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    UPDATE erp.payment_methods SET requires_reference = false WHERE requires_reference;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
-- END reference-optional

-- Money a correction gives back by transfer may have no reference; only a transfer has one (0035 asked for it).
ALTER TABLE erp.sales_correction_payments DROP CONSTRAINT sales_correction_payments_check1;
ALTER TABLE erp.sales_correction_payments ADD CONSTRAINT sales_correction_payments_reference_of_transfer
  CHECK (reference IS NULL OR give_back IS NOT DISTINCT FROM 'transfer');
