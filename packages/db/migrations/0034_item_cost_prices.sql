-- The cost price on the counter (W2-48, D-157): each item's last purchase price and when it was bought, for the
-- counter's Stock position, where every role sees it behind C (owner answer 6). Kept by the posting layer in the same
-- step as item_costs.last_cost (receipts, their amendments and cancellations, the opening), written again by the
-- rebuild, marked deleted by the pilot wipe. Pulled by the counters as `item_cost_prices`. The average, on-hand and
-- supplier in item_costs never leave the server.
CREATE TABLE erp.item_cost_prices (
  tenant_id uuid NOT NULL,
  item_id uuid NOT NULL,
  cost_price bigint NOT NULL CHECK (cost_price >= 0),
  bought_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  row_version bigint NOT NULL,
  txid xid8 NOT NULL,
  deleted_at timestamptz,
  PRIMARY KEY (tenant_id, item_id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES erp.items (tenant_id, id)
);
SELECT erp.enable_tenant_rls('erp.item_cost_prices');
SELECT erp.enable_sync('erp.item_cost_prices');

-- BEGIN cost-prices
-- Every existing shop, each in its own context (the migration role is under the forced RLS too, and role changes are
-- audited per shop): `pos.cost.view` on every role that hasn't it, the shop's own roles too (answer 6; the Owner's
-- `*` covers it), and the cost prices of the items already bought. RLS is lifted only to read which shops there are.
ALTER TABLE erp.roles NO FORCE ROW LEVEL SECURITY;
ALTER TABLE erp.roles DISABLE ROW LEVEL SECURITY;
CREATE TEMPORARY TABLE cost_price_tenants ON COMMIT DROP AS SELECT DISTINCT tenant_id FROM erp.roles;
ALTER TABLE erp.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE erp.roles FORCE ROW LEVEL SECURITY;
DO $$
DECLARE
  t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM cost_price_tenants LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    UPDATE erp.roles SET permissions = array_append(permissions, 'pos.cost.view')
    WHERE NOT 'pos.cost.view' = ANY (permissions) AND NOT '*' = ANY (permissions);
    INSERT INTO erp.item_cost_prices (tenant_id, item_id, cost_price, bought_at)
    SELECT t, k.item_id, k.last_cost, k.last_receipt_at FROM erp.item_costs k WHERE k.last_cost IS NOT NULL
    ON CONFLICT (tenant_id, item_id) DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
-- END cost-prices
