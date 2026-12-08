-- 0031 Deleting a shop that never went live (W2-36, D-147): erp-tenant delete-shop removes the shop's login-directory
-- entry too, as erp_owner, so its code is free again. Forced RLS applies to the owner, and the directory had policies
-- only to read and to register. This one deletes a shop's own entry; erp_app still has no DELETE on the table (0003).
CREATE POLICY directory_remove ON erp.tenant_directory FOR DELETE USING (tenant_id = erp.current_tenant_id());
