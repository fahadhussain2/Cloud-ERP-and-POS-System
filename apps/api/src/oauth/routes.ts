import { withTenant } from '@erp/db';
import { can } from '@erp/domain';
import { setContext } from '@erp/observability';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';

import { checkPassword, loadGrants, requirePermission, type Audit } from '../auth/routes';
import { verifyPassword } from '../auth/password';
import {
  clientDirectory,
  isChallenge,
  pkceMatches,
  SCOPE,
  redirectAllowed,
  type ClientDocument,
  type FetchDocument,
} from './clients';
import { CODE_MS, CONNECTION_MS, endConnection, issueTokens, opaque, parseOpaque } from './tokens';

// The AI connector's OAuth 2.1 authorization server (AIC-1 plan §1–§3, D-133, D-135). The issuer and the resource
// share the back-office origin: issuer `https://<host>`, resource `https://<host>/mcp`. Nothing is pending on the
// server between /oauth/authorize and the connect page: the page posts the request back to /api/ai/connect, which
// checks it all again before the sign-in. Every refusal is logged with its reason, so one try shows what to fix.

export interface OAuthDeps {
  pool: pg.Pool;
  now: () => Date;
  clientHosts: readonly string[];
  fetchDocument: FetchDocument;
}

/** This origin, as the client reached it (Caddy sets X-Forwarded-Proto; trustProxy reads it). */
export const originOf = (req: FastifyRequest) => `${req.protocol}://${req.host}`;
export const resourceOf = (req: FastifyRequest) => `${originOf(req)}/mcp`;
/** RFC 8707 resources compared without a trailing slash. */
const sameResource = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [SCOPE],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

export const protectedResourceMetadata = (origin: string) => ({
  resource: `${origin}/mcp`,
  authorization_servers: [origin],
  scopes_supported: [SCOPE],
  bearer_methods_supported: ['header'],
  resource_name: 'Zorbix ERP',
});

/** An authorization request, from the query (/oauth/authorize) or the connect page's body. */
export interface AuthRequest {
  responseType?: string | undefined;
  clientId?: string | undefined;
  redirectUri?: string | undefined;
  state?: string | undefined;
  codeChallenge?: string | undefined;
  codeChallengeMethod?: string | undefined;
  resource?: string | undefined;
  scope?: string | undefined;
}

type Checked =
  /** Can't be sent back to the client: no trusted redirect. */
  | { kind: 'fatal'; reason: string }
  /** Sent back to the client's redirect. */
  | { kind: 'redirect_error'; error: string; reason: string; redirectUri: string; state: string | undefined }
  | {
      kind: 'ok';
      client: ClientDocument;
      redirectUri: string;
      state: string | undefined;
      challenge: string;
      resource: string;
      scope: string;
    };

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

export function fromQuery(q: Record<string, unknown>): AuthRequest {
  return {
    responseType: str(q['response_type']),
    clientId: str(q['client_id']),
    redirectUri: str(q['redirect_uri']),
    state: str(q['state']),
    codeChallenge: str(q['code_challenge']),
    codeChallengeMethod: str(q['code_challenge_method']),
    resource: str(q['resource']),
    scope: str(q['scope']),
  };
}

/** The redirect back to the client: the code or the error, with the state and the issuer (RFC 9207). */
function back(redirectUri: string, params: Record<string, string | undefined>, issuer: string): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
  url.searchParams.set('iss', issuer);
  return url.toString();
}

export function registerOAuthChecks({ pool, now, clientHosts, fetchDocument }: OAuthDeps) {
  const findClient = clientDirectory(clientHosts, fetchDocument, () => now().getTime());

  /** Every check of an authorization request, in the order the errors must be reported (RFC 6749 §4.1.2.1). */
  async function check(req: FastifyRequest, r: AuthRequest): Promise<Checked> {
    if (!r.clientId) return { kind: 'fatal', reason: 'client_id missing' };
    const client = await findClient(r.clientId);
    if (!client) return { kind: 'fatal', reason: 'client not allowed or its document unusable' };
    if (!r.redirectUri || !redirectAllowed(client, r.redirectUri))
      return { kind: 'fatal', reason: 'redirect_uri not in the client document' };
    const fail = (error: string, reason: string): Checked => ({
      kind: 'redirect_error',
      error,
      reason,
      redirectUri: r.redirectUri!,
      state: r.state,
    });
    if (r.responseType !== undefined && r.responseType !== 'code')
      return fail('unsupported_response_type', 'response_type must be code');
    if (r.codeChallengeMethod !== 'S256' || !r.codeChallenge || !isChallenge(r.codeChallenge))
      return fail('invalid_request', 'PKCE S256 code_challenge required');
    const scopes = (r.scope ?? SCOPE).split(' ').filter(Boolean);
    if (scopes.some((s) => s !== SCOPE)) return fail('invalid_scope', `only ${SCOPE} is offered`);
    const resource = resourceOf(req);
    if (r.resource !== undefined && !sameResource(r.resource, resource))
      return fail('invalid_target', `resource must be ${resource}`);
    return {
      kind: 'ok',
      client,
      redirectUri: r.redirectUri,
      state: r.state,
      challenge: r.codeChallenge,
      resource,
      scope: SCOPE,
    };
  }

  const refused = (req: FastifyRequest, r: AuthRequest, reason: string) =>
    req.log.warn(
      { clientId: r.clientId, redirectUri: r.redirectUri, reason },
      'ai connector: authorization refused',
    );

  return { check, refused, pool, now };
}

type Checks = ReturnType<typeof registerOAuthChecks>;

/** The public OAuth endpoints and metadata, outside /api: no cookies, no same-origin check (D-135). */
export async function registerOAuth(scope: FastifyInstance, checks: Checks) {
  const { check, refused, pool, now } = checks;
  await scope.register(rateLimit, { global: false });
  // Token and revocation requests are form-encoded (RFC 6749 §4.1.3).
  scope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) =>
    done(null, Object.fromEntries(new URLSearchParams(body as string))),
  );

  const json = (reply: FastifyReply) => reply.header('cache-control', 'no-store');

  scope.get('/.well-known/oauth-protected-resource', (req) => protectedResourceMetadata(originOf(req)));
  scope.get('/.well-known/oauth-protected-resource/mcp', (req) => protectedResourceMetadata(originOf(req)));
  scope.get('/.well-known/oauth-authorization-server', (req) => authorizationServerMetadata(originOf(req)));
  // Some clients look for OpenID metadata first; the same document answers (no OpenID Connect features).
  scope.get('/.well-known/openid-configuration', (req) => authorizationServerMetadata(originOf(req)));
  // Anything else under .well-known: JSON 404, never the back office's page.
  scope.get('/.well-known/*', (_req, reply) => reply.code(404).send({ error: 'not_found' }));

  scope.get(
    '/oauth/authorize',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const r = fromQuery(req.query as Record<string, unknown>);
      const c = await check(req, r);
      if (c.kind === 'fatal') {
        refused(req, r, c.reason);
        return reply
          .code(400)
          .type('text/plain; charset=utf-8')
          .send(`This AI app's sign-in request can't be accepted: ${c.reason}.`);
      }
      if (c.kind === 'redirect_error') {
        refused(req, r, c.reason);
        return reply.redirect(
          back(c.redirectUri, { error: c.error, error_description: c.reason, state: c.state }, originOf(req)),
        );
      }
      // The connect page (a back-office screen) signs the person in and asks them; it posts this request back.
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(req.query as Record<string, unknown>))
        if (typeof v === 'string') params.set(k, v);
      return reply.redirect(`/#/connect?${params.toString()}`);
    },
  );

  const tokenError = (reply: FastifyReply, error: string, description: string, status = 400) =>
    json(reply).code(status).send({ error, error_description: description });

  scope.post(
    '/oauth/token',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<
        string,
        unknown
      >;
      const grant = str(body['grant_type']);
      const clientId = str(body['client_id']);
      const t = now();
      const log = (reason: string) =>
        req.log.warn({ clientId, grant, reason }, 'ai connector: token refused');

      if (grant === 'authorization_code') {
        const code = parseOpaque(str(body['code']));
        const verifier = str(body['code_verifier']) ?? '';
        const redirectUri = str(body['redirect_uri']);
        const resource = str(body['resource']);
        if (!code) return (log('bad code'), tokenError(reply, 'invalid_grant', 'unknown code'));
        setContext({ tenantId: code.tenantId });
        const result = await withTenant(
          pool,
          { tenantId: code.tenantId, requestId: req.id },
          async (_db, c) => {
            const { rows } = await c.query<{
              id: string;
              user_id: string;
              client_id: string;
              client_name: string;
              redirect_uri: string;
              code_challenge: string;
              resource: string;
              scope: string;
              expires_at: Date;
              used_at: Date | null;
              connection_id: string | null;
            }>('SELECT * FROM erp.ai_auth_codes WHERE code_hash = $1 FOR UPDATE', [code.hash]);
            const row = rows[0];
            if (!row) return 'unknown code';
            if (row.used_at) {
              // A code used twice: whoever has it isn't to be trusted with what it made (RFC 6749 §4.1.2).
              if (row.connection_id) await endConnection(c, row.connection_id, t, 'code_reused', null);
              return 'code already used';
            }
            if (row.expires_at <= t) return 'code expired';
            if (clientId !== undefined && clientId !== row.client_id) return 'client_id differs';
            if (redirectUri !== row.redirect_uri) return 'redirect_uri differs';
            if (resource !== undefined && !sameResource(resource, row.resource)) return 'resource differs';
            if (!pkceMatches(verifier, row.code_challenge)) return 'code_verifier does not match';
            const enabled = await c.query('SELECT 1 FROM erp.ai_settings WHERE enabled');
            if (enabled.rowCount === 0) return 'the shop has turned the connector off';
            const made = await c.query<{ id: string }>(
              `INSERT INTO erp.ai_connections (tenant_id, user_id, client_id, client_name, scope, resource, created_at,
             last_used_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8) RETURNING id`,
              [
                code.tenantId,
                row.user_id,
                row.client_id,
                row.client_name,
                row.scope,
                row.resource,
                t,
                new Date(t.getTime() + CONNECTION_MS),
              ],
            );
            const connectionId = made.rows[0]!.id;
            await c.query('UPDATE erp.ai_auth_codes SET used_at = $2, connection_id = $3 WHERE id = $1', [
              row.id,
              t,
              connectionId,
            ]);
            await c.query(
              `INSERT INTO erp.audit_log (tenant_id, user_id, request_id, action, entity, entity_id, after, ip)
           VALUES ($1, $2, $3, 'ai.connected', 'ai_connection', $4, $5, $6)`,
              [
                code.tenantId,
                row.user_id,
                req.id,
                connectionId,
                { client: row.client_name, clientId: row.client_id },
                req.ip,
              ],
            );
            return { tokens: await issueTokens(c, code.tenantId, connectionId, t), scope: row.scope };
          },
        );
        if (typeof result === 'string') return (log(result), tokenError(reply, 'invalid_grant', result));
        return json(reply).send({
          access_token: result.tokens.access,
          token_type: 'Bearer',
          expires_in: result.tokens.expiresIn,
          refresh_token: result.tokens.refresh,
          scope: result.scope,
        });
      }

      if (grant === 'refresh_token') {
        const presented = parseOpaque(str(body['refresh_token']));
        if (!presented)
          return (log('bad refresh token'), tokenError(reply, 'invalid_grant', 'unknown refresh token'));
        setContext({ tenantId: presented.tenantId });
        const result = await withTenant(
          pool,
          { tenantId: presented.tenantId, requestId: req.id },
          async (_db, c) => {
            const { rows } = await c.query<{
              id: string;
              connection_id: string;
              expires_at: Date;
              used_at: Date | null;
              client_id: string;
              scope: string;
              ended_at: Date | null;
              user_id: string;
            }>(
              `SELECT t.id, t.connection_id, t.expires_at, t.used_at, k.client_id, k.scope, k.ended_at, k.user_id
           FROM erp.ai_tokens t JOIN erp.ai_connections k ON k.id = t.connection_id
           WHERE t.token_hash = $1 AND t.kind = 'refresh' FOR UPDATE OF t, k`,
              [presented.hash],
            );
            const row = rows[0];
            if (!row) return 'unknown refresh token';
            if (row.used_at) {
              // A spent refresh token back again: someone else holds a copy, so the connection ends.
              await endConnection(c, row.connection_id, t, 'refresh_reused', null);
              return 'refresh token already used';
            }
            if (row.ended_at) return 'connection ended';
            if (row.expires_at <= t) return 'refresh token expired';
            if (clientId !== undefined && clientId !== row.client_id) return 'client_id differs';
            const user = await c.query(
              "SELECT 1 FROM erp.users WHERE id = $1 AND status = 'active' AND deleted_at IS NULL",
              [row.user_id],
            );
            if (user.rowCount === 0) return 'person not active';
            await c.query('UPDATE erp.ai_tokens SET used_at = $2 WHERE id = $1', [row.id, t]);
            await c.query('UPDATE erp.ai_connections SET last_used_at = $2 WHERE id = $1', [
              row.connection_id,
              t,
            ]);
            return {
              tokens: await issueTokens(c, presented.tenantId, row.connection_id, t),
              scope: row.scope,
            };
          },
        );
        if (typeof result === 'string') return (log(result), tokenError(reply, 'invalid_grant', result));
        return json(reply).send({
          access_token: result.tokens.access,
          token_type: 'Bearer',
          expires_in: result.tokens.expiresIn,
          refresh_token: result.tokens.refresh,
          scope: result.scope,
        });
      }

      log('unsupported grant_type');
      return tokenError(reply, 'unsupported_grant_type', 'authorization_code or refresh_token');
    },
  );

  // RFC 7009: either token ends the whole connection. Always 200, so it tells a caller nothing.
  scope.post(
    '/oauth/revoke',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<
        string,
        unknown
      >;
      const presented = parseOpaque(str(body['token']));
      if (presented) {
        setContext({ tenantId: presented.tenantId });
        await withTenant(pool, { tenantId: presented.tenantId, requestId: req.id }, async (_db, c) => {
          const { rows } = await c.query<{ connection_id: string; client_id: string; user_id: string }>(
            `SELECT t.connection_id, k.client_id, k.user_id FROM erp.ai_tokens t
           JOIN erp.ai_connections k ON k.id = t.connection_id WHERE t.token_hash = $1`,
            [presented.hash],
          );
          const row = rows[0];
          const clientId = str(body['client_id']);
          if (!row || (clientId !== undefined && clientId !== row.client_id)) return;
          await endConnection(c, row.connection_id, now(), 'disconnected', row.user_id);
        });
      }
      return json(reply).code(200).send();
    },
  );
}

const ConnectBody = z.object({
  clientId: z.string().max(2000),
  redirectUri: z.string().max(2000),
  state: z.string().max(2000).nullish(),
  codeChallenge: z.string().max(200),
  codeChallengeMethod: z.string().max(20),
  resource: z.string().max(2000).nullish(),
  scope: z.string().max(200).nullish(),
  tenantCode: z.string().max(64).optional(),
  username: z.string().max(64).optional(),
  password: z.string().max(256).optional(),
  decision: z.enum(['allow', 'deny']),
});

const SettingsBody = z.strictObject({ enabled: z.boolean() });

/** The connect page's sign-in and consent, the shop's switch and the connections: inside /api (same-origin check). */
export function registerAiConnect(
  scope: FastifyInstance,
  checks: Checks,
  requireAuth: preHandlerAsyncHookHandler,
) {
  const { check, refused, pool, now } = checks;
  const owner = requirePermission(requireAuth, 'admin.settings');

  // For the connect page's heading: the AI app's name, from its own document (never from the address).
  scope.get('/ai/authorize-check', async (req, reply) => {
    const r = fromQuery(req.query as Record<string, unknown>);
    const c = await check(req, r);
    if (c.kind !== 'ok') {
      refused(req, r, c.reason);
      return reply.code(400).send({ error: 'invalid_request', reason: c.reason });
    }
    return { clientName: c.client.clientName, clientHost: new URL(c.client.clientId).hostname };
  });

  scope.post(
    '/ai/connect',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = ConnectBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
      const b = parsed.data;
      const r: AuthRequest = {
        clientId: b.clientId,
        redirectUri: b.redirectUri,
        state: b.state ?? undefined,
        codeChallenge: b.codeChallenge,
        codeChallengeMethod: b.codeChallengeMethod,
        resource: b.resource ?? undefined,
        scope: b.scope ?? undefined,
      };
      const c = await check(req, r);
      if (c.kind === 'fatal') {
        refused(req, r, c.reason);
        return reply.code(400).send({ error: 'invalid_request', reason: c.reason });
      }
      const issuer = originOf(req);
      if (c.kind === 'redirect_error') {
        refused(req, r, c.reason);
        return {
          redirect: back(
            c.redirectUri,
            { error: c.error, error_description: c.reason, state: c.state },
            issuer,
          ),
        };
      }
      if (b.decision === 'deny')
        return { redirect: back(c.redirectUri, { error: 'access_denied', state: c.state }, issuer) };

      const { tenantCode = '', username = '', password = '' } = b;
      const dir = await pool.query<{ tenant_id: string }>(
        'SELECT tenant_id FROM erp.tenant_directory WHERE code = $1',
        [tenantCode.trim().toLowerCase()],
      );
      const tenantId = dir.rows[0]?.tenant_id;
      if (!tenantId) {
        await verifyPassword(null, password);
        return reply.code(401).send({ error: 'login_failed' });
      }
      setContext({ tenantId });
      const t = now();
      const outcome = await withTenant(pool, { tenantId, requestId: req.id }, async (_db, cl) => {
        const audit: Audit = (action, userId, detail) =>
          cl.query(
            `INSERT INTO erp.audit_log (tenant_id, user_id, request_id, action, entity, entity_id, after, ip)
           VALUES ($1, $2, $3, $4, 'session', $2, $5, $6)`,
            [
              tenantId,
              userId,
              req.id,
              action,
              { username, channel: 'ai', client: c.client.clientName, ...detail },
              req.ip,
            ],
          );
        const user = await checkPassword(cl, { tenantId, username, password, at: t, audit });
        if (!user) return { status: 401, body: { error: 'login_failed' } } as const;
        await audit('login.success', user.id);
        const on = await cl.query('SELECT 1 FROM erp.ai_settings WHERE enabled');
        if (on.rowCount === 0) return { status: 403, body: { error: 'ai_off' } } as const;
        if (user.must_change_password)
          return { status: 403, body: { error: 'password_change_required' } } as const;
        if (!can(await loadGrants(cl, user.id), 'ai.connect', null))
          return { status: 403, body: { error: 'forbidden', permission: 'ai.connect' } } as const;
        const code = opaque(tenantId);
        await cl.query(
          `INSERT INTO erp.ai_auth_codes (tenant_id, user_id, code_hash, client_id, client_name, redirect_uri,
           code_challenge, resource, scope, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            tenantId,
            user.id,
            code.hash,
            c.client.clientId,
            c.client.clientName,
            c.redirectUri,
            c.challenge,
            c.resource,
            c.scope,
            t,
            new Date(t.getTime() + CODE_MS),
          ],
        );
        return { status: 200, code: code.value } as const;
      });
      if (outcome.status !== 200) return reply.code(outcome.status).send(outcome.body);
      return { redirect: back(c.redirectUri, { code: outcome.code, state: c.state }, issuer) };
    },
  );

  scope.get('/ai/settings', { preHandler: owner }, async (req) => {
    const a = req.auth!;
    const enabled = await withTenant(
      pool,
      { tenantId: a.tenantId, userId: a.userId, requestId: req.id },
      async (_db, c) =>
        (await c.query<{ enabled: boolean }>('SELECT enabled FROM erp.ai_settings')).rows[0]?.enabled ??
        false,
    );
    return { enabled, mcpUrl: resourceOf(req) };
  });

  scope.put('/ai/settings', { preHandler: owner }, async (req, reply) => {
    const parsed = SettingsBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const a = req.auth!;
    const { enabled } = parsed.data;
    const t = now();
    await withTenant(pool, { tenantId: a.tenantId, userId: a.userId, requestId: req.id }, async (_db, c) => {
      const before = (await c.query<{ enabled: boolean }>('SELECT enabled FROM erp.ai_settings FOR UPDATE'))
        .rows[0];
      await c.query(
        `INSERT INTO erp.ai_settings (tenant_id, enabled, updated_at, updated_by_user_id) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = EXCLUDED.updated_at,
           updated_by_user_id = EXCLUDED.updated_by_user_id`,
        [a.tenantId, enabled, t, a.userId],
      );
      if ((before?.enabled ?? false) !== enabled)
        await c.query(
          `INSERT INTO erp.audit_log (tenant_id, at, user_id, request_id, action, entity, entity_id, ip)
           VALUES ($1, $2, $3, $4, $5, 'ai_settings', $1, $6)`,
          [a.tenantId, t, a.userId, req.id, enabled ? 'ai.enabled' : 'ai.disabled', req.ip],
        );
    });
    return { enabled, mcpUrl: resourceOf(req) };
  });

  // Your connections; the owner (admin.settings) sees and ends everyone's.
  scope.get('/ai/connections', { preHandler: requireAuth }, async (req) => {
    const a = req.auth!;
    const all = can(a.grants, 'admin.settings', null);
    const t = now();
    const rows = await withTenant(
      pool,
      { tenantId: a.tenantId, userId: a.userId, requestId: req.id },
      async (_db, c) =>
        (
          await c.query<{
            id: string;
            client_name: string;
            client_id: string;
            username: string;
            full_name: string;
            created_at: Date;
            last_used_at: Date;
            ended_at: Date | null;
            end_reason: string | null;
            active: boolean;
          }>(
            `SELECT k.id, k.client_name, k.client_id, u.username, u.full_name, k.created_at, k.last_used_at, k.ended_at,
             k.end_reason, (k.ended_at IS NULL AND k.expires_at > $2 AND k.last_used_at > $3) AS active
           FROM erp.ai_connections k JOIN erp.users u ON u.tenant_id = k.tenant_id AND u.id = k.user_id
           WHERE $1::uuid IS NULL OR k.user_id = $1
           ORDER BY k.created_at DESC, k.id DESC LIMIT 200`,
            [all ? null : a.userId, t, new Date(t.getTime() - 30 * 86_400_000)],
          )
        ).rows,
    );
    return {
      connections: rows.map((r) => ({
        id: r.id,
        clientName: r.client_name,
        clientHost: new URL(r.client_id).hostname,
        username: r.username,
        fullName: r.full_name,
        createdAt: r.created_at.toISOString(),
        lastUsedAt: r.last_used_at.toISOString(),
        endedAt: r.ended_at?.toISOString() ?? null,
        endReason: r.end_reason,
        active: r.active,
      })),
    };
  });

  scope.delete<{ Params: { id: string } }>(
    '/ai/connections/:id',
    { preHandler: requireAuth },
    async (req, reply) => {
      const a = req.auth!;
      if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return reply.code(404).send({ error: 'not_found' });
      const all = can(a.grants, 'admin.settings', null);
      const t = now();
      const found = await withTenant(
        pool,
        { tenantId: a.tenantId, userId: a.userId, requestId: req.id },
        async (_db, c) => {
          const { rows } = await c.query<{ id: string }>(
            'SELECT id FROM erp.ai_connections WHERE id = $1 AND ($2::uuid IS NULL OR user_id = $2)',
            [req.params.id, all ? null : a.userId],
          );
          if (!rows[0]) return false;
          if (await endConnection(c, rows[0].id, t, 'disconnected', a.userId))
            await c.query(
              `INSERT INTO erp.audit_log (tenant_id, at, user_id, request_id, action, entity, entity_id, ip)
           VALUES ($1, $2, $3, $4, 'ai.disconnected', 'ai_connection', $5, $6)`,
              [a.tenantId, t, a.userId, req.id, rows[0].id, req.ip],
            );
          return true;
        },
      );
      return found ? reply.code(204).send() : reply.code(404).send({ error: 'not_found' });
    },
  );
}
