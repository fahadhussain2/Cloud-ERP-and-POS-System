import { withTenant } from '@erp/db';
import { can } from '@erp/domain';
import type pg from 'pg';

import { loadGrants, type AuthContext } from '../auth/routes';
import { hashToken, newToken, parseSessionCookie } from '../auth/session';

// The AI connector's codes, connections and tokens (AIC-1 plan §2, D-133): opaque `<tenant id>.<random>` values, only
// their SHA-256 stored and looked up under RLS (as sessions, D-081). Access lasts an hour; a refresh token is spent on
// use and replaced, and a spent one coming back ends the connection; a connection ends after 30 days unused or 90 in
// all, and with the person's sessions.

export const CODE_MS = 10 * 60_000;
export const ACCESS_MS = 3600_000;
export const IDLE_MS = 30 * 86_400_000;
export const CONNECTION_MS = 90 * 86_400_000;
/** last_used_at is written at most this often. */
const TOUCH_MS = 5 * 60_000;

export type EndReason = 'disconnected' | 'sessions_ended' | 'refresh_reused' | 'code_reused';

export const opaque = (tenantId: string) => {
  const secret = newToken();
  return { value: `${tenantId}.${secret}`, hash: hashToken(secret) };
};

/** The tenant and the hash of a code or token; null if it isn't one of ours. */
export function parseOpaque(value: string | undefined): { tenantId: string; hash: Buffer } | null {
  const parsed = parseSessionCookie(value);
  return parsed ? { tenantId: parsed.tenantId, hash: hashToken(parsed.token) } : null;
}

export async function endConnection(
  c: pg.ClientBase,
  connectionId: string,
  at: Date,
  reason: EndReason,
  byUserId: string | null,
): Promise<boolean> {
  const { rowCount } = await c.query(
    `UPDATE erp.ai_connections SET ended_at = $2, end_reason = $3, ended_by_user_id = $4
     WHERE id = $1 AND ended_at IS NULL`,
    [connectionId, at, reason, byUserId],
  );
  return (rowCount ?? 0) > 0;
}

/** Called wherever all of a person's back-office sessions end (password change, temporary password, disabled). */
export const endAiConnections = (c: pg.ClientBase, userId: string, at: Date) =>
  c.query(
    `UPDATE erp.ai_connections SET ended_at = $2, end_reason = 'sessions_ended'
     WHERE user_id = $1 AND ended_at IS NULL`,
    [userId, at],
  );

/** A new access and refresh token for a live connection. */
export async function issueTokens(c: pg.ClientBase, tenantId: string, connectionId: string, at: Date) {
  const access = opaque(tenantId);
  const refresh = opaque(tenantId);
  const { rows } = await c.query<{ expires_at: Date }>(
    'SELECT expires_at FROM erp.ai_connections WHERE id = $1',
    [connectionId],
  );
  const ends = rows[0]!.expires_at.getTime();
  await c.query(
    `INSERT INTO erp.ai_tokens (tenant_id, connection_id, kind, token_hash, created_at, expires_at)
     VALUES ($1, $2, 'access', $3, $5, $6), ($1, $2, 'refresh', $4, $5, $7)`,
    [
      tenantId,
      connectionId,
      access.hash,
      refresh.hash,
      at,
      new Date(Math.min(ends, at.getTime() + ACCESS_MS)),
      new Date(Math.min(ends, at.getTime() + IDLE_MS)),
    ],
  );
  return { access: access.value, refresh: refresh.value, expiresIn: ACCESS_MS / 1000 };
}

export interface Connected {
  auth: AuthContext;
  connectionId: string;
  clientName: string;
}

/**
 * The person an access token reads as, now (D-134): a live token of a live connection, the person active with no
 * password change due, the shop's switch on, and ai.connect in their roles today. Null otherwise.
 */
export async function connectedBy(
  pool: pg.Pool,
  token: string,
  at: Date,
  requestId: string,
): Promise<Connected | null> {
  const parsed = parseOpaque(token);
  if (!parsed) return null;
  return withTenant(pool, { tenantId: parsed.tenantId, requestId }, async (_db, c) => {
    const { rows } = await c.query<{
      connection_id: string;
      client_name: string;
      last_used_at: Date;
      user_id: string;
      username: string;
      full_name: string;
    }>(
      `SELECT k.id AS connection_id, k.client_name, k.last_used_at, u.id AS user_id, u.username, u.full_name
       FROM erp.ai_tokens t
       JOIN erp.ai_connections k ON k.id = t.connection_id
       JOIN erp.users u ON u.tenant_id = k.tenant_id AND u.id = k.user_id
       JOIN erp.ai_settings s ON s.tenant_id = k.tenant_id AND s.enabled
       WHERE t.token_hash = $1 AND t.kind = 'access' AND t.expires_at > $2
         AND k.ended_at IS NULL AND k.expires_at > $2 AND k.last_used_at > $3
         AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.must_change_password`,
      [parsed.hash, at, new Date(at.getTime() - IDLE_MS)],
    );
    const r = rows[0];
    if (!r) return null;
    const grants = await loadGrants(c, r.user_id);
    if (!can(grants, 'ai.connect', null)) return null;
    if (at.getTime() - r.last_used_at.getTime() > TOUCH_MS)
      await c.query('UPDATE erp.ai_connections SET last_used_at = $2 WHERE id = $1', [r.connection_id, at]);
    return {
      connectionId: r.connection_id,
      clientName: r.client_name,
      auth: {
        tenantId: parsed.tenantId,
        userId: r.user_id,
        sessionId: r.connection_id,
        username: r.username,
        fullName: r.full_name,
        grants,
        mustChangePassword: false,
      },
    };
  });
}
