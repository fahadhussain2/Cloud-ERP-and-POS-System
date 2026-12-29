import type { RoleGrant, RoleLimits } from '@erp/domain';
import type pg from 'pg';

/** The roles the server holds now for each of these people, for a rule in `@erp/domain` to judge. */
export async function grantsOf(c: pg.ClientBase, userIds: string[]): Promise<Record<string, RoleGrant[]>> {
  const { rows } = await c.query<{
    user_id: string;
    permissions: string[];
    limits: RoleLimits;
    branch_id: string | null;
  }>(
    `SELECT ur.user_id, r.permissions, r.limits, ur.branch_id
     FROM erp.user_roles ur JOIN erp.roles r ON r.tenant_id = ur.tenant_id AND r.id = ur.role_id
     WHERE ur.user_id = ANY($1) AND ur.deleted_at IS NULL AND r.deleted_at IS NULL`,
    [userIds],
  );
  const out: Record<string, RoleGrant[]> = {};
  for (const r of rows)
    (out[r.user_id] ??= []).push({ permissions: r.permissions, limits: r.limits, branchId: r.branch_id });
  return out;
}
