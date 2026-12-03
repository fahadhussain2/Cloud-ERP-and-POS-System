import { createHash, randomBytes } from 'node:crypto';

import { TenantSpec } from '@erp/contracts';
import { setupTenant, withTenant } from '@erp/db';
import { createTestDatabase, seedCatalog, type TestDatabase } from '@erp/db/testing';
import { ROLE_TEMPLATES, type RoleTemplateKey } from '@erp/domain';
import type { InjectOptions } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import deluxSpec from '../../../infra/db/tenants/delux.json';
import { buildApp } from './app';
import { hashPassword } from './auth/password';
import { TOOLS } from './mcp/tools';

// The AI connector end to end (AIC-1 plan; AIC-01…AIC-09; D-133, D-134, D-135): an AI app's sign-in through our OAuth
// server (client metadata documents, PKCE, the connect page's sign-in and consent), its tokens, and the read tools on
// /mcp, run in-process as the signed-in person. Two shops: nothing crosses. Every way a connection ends is checked.

const SHOP = 'aic-shop';
const OTHER = 'aic-other';
const HOST = 'app.example.test';
const ORIGIN = `https://${HOST}`;
const RESOURCE = `${ORIGIN}/mcp`;
const PASSWORD = 'correct horse battery';
const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const CLAUDE_REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const EVIL = 'https://evil.example/client.json';
const DOCUMENTS: Record<string, unknown> = {
  [CLAUDE]: {
    client_id: CLAUDE,
    client_name: 'Claude',
    redirect_uris: [CLAUDE_REDIRECT],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  },
  'https://claude.ai/code-client.json': {
    client_id: 'https://claude.ai/code-client.json',
    client_name: 'Claude Code',
    redirect_uris: ['http://localhost/callback'],
    token_endpoint_auth_method: 'none',
  },
};

let db: TestDatabase;
let pool: pg.Pool;
let admin: pg.Client;
let tenant: string;
let other: string;
let t = new Date('2026-12-03T06:00:00.000Z');
const fetched: string[] = [];
const app = buildAppForTest();
const cookies: Record<string, string> = {};

function buildAppForTest() {
  return {
    instance: null as ReturnType<typeof buildApp> | null,
    get() {
      this.instance ??= buildApp({
        pool,
        now: () => t,
        ai: {
          clientHosts: ['claude.ai', 'chatgpt.com'],
          fetchDocument: (url: string) => {
            fetched.push(url);
            return Promise.resolve(DOCUMENTS[url] ?? null);
          },
        },
      });
      return this.instance;
    },
  };
}

const inject = (opts: InjectOptions) => app.get().inject(opts);
const q = async <T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) =>
  (await admin.query<T>(sql, params)).rows;
const b64url = (b: Buffer) => b.toString('base64url');
const pkce = () => {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
};

async function addUser(username: string, template: RoleTemplateKey, tenantId: string) {
  const hash = await hashPassword(PASSWORD);
  await withTenant(pool, { tenantId }, async (_db, c) => {
    const role = await c.query<{ id: string }>(
      `INSERT INTO erp.roles (tenant_id, name, template_key, permissions, limits) VALUES ($1, $2, NULL, $3, $4)
       RETURNING id`,
      [tenantId, `${username} role`, ROLE_TEMPLATES[template].permissions, ROLE_TEMPLATES[template].limits],
    );
    const user = await c.query<{ id: string }>(
      `INSERT INTO erp.users (tenant_id, username, full_name, password_hash) VALUES ($1, $2, initcap($2), $3)
       RETURNING id`,
      [tenantId, username, hash],
    );
    await c.query('INSERT INTO erp.user_roles (tenant_id, user_id, role_id) VALUES ($1, $2, $3)', [
      tenantId,
      user.rows[0]!.id,
      role.rows[0]!.id,
    ]);
  });
}

async function login(username: string, shop = SHOP) {
  const res = await inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { origin: ORIGIN, host: HOST },
    payload: { tenantCode: shop, username, password: PASSWORD },
  });
  const c = res.cookies.find((x) => x.name === 'erp_session')?.value;
  if (!c) throw new Error(`login failed for ${username}: ${res.body}`);
  cookies[username] = c;
}

const api = (method: 'GET' | 'PUT' | 'DELETE' | 'POST', url: string, who: string, payload?: unknown) =>
  inject({
    method,
    url,
    headers: { origin: ORIGIN, host: HOST, 'x-forwarded-proto': 'https' },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    cookies: { erp_session: cookies[who]! },
  });

const authorizeQuery = (over: Record<string, string> = {}) =>
  new URLSearchParams({
    response_type: 'code',
    client_id: CLAUDE,
    redirect_uri: CLAUDE_REDIRECT,
    state: 'st-1',
    code_challenge: pkce().challenge,
    code_challenge_method: 'S256',
    resource: RESOURCE,
    scope: 'erp.read',
    ...over,
  });

const authorize = (params: URLSearchParams) =>
  inject({
    method: 'GET',
    url: `/oauth/authorize?${params.toString()}`,
    headers: { host: HOST, 'x-forwarded-proto': 'https' },
  });

const connectBody = (
  params: URLSearchParams,
  who: { shop?: string; username: string; password?: string },
) => ({
  clientId: params.get('client_id'),
  redirectUri: params.get('redirect_uri'),
  state: params.get('state'),
  codeChallenge: params.get('code_challenge'),
  codeChallengeMethod: params.get('code_challenge_method'),
  resource: params.get('resource'),
  scope: params.get('scope'),
  tenantCode: who.shop ?? SHOP,
  username: who.username,
  password: who.password ?? PASSWORD,
  decision: 'allow',
});

const connect = (body: Record<string, unknown>) =>
  inject({
    method: 'POST',
    url: '/api/ai/connect',
    headers: { origin: ORIGIN, host: HOST, 'x-forwarded-proto': 'https' },
    payload: body,
  });

const token = (form: Record<string, string>) =>
  inject({
    method: 'POST',
    url: '/oauth/token',
    headers: {
      host: HOST,
      'x-forwarded-proto': 'https',
      'content-type': 'application/x-www-form-urlencoded',
    },
    payload: new URLSearchParams(form).toString(),
  });

interface Tokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: string;
  scope: string;
}

/** The whole sign-in, as an AI app does it; returns the tokens. */
async function signIn(username: string, shop = SHOP): Promise<Tokens> {
  const { verifier, challenge } = pkce();
  const params = authorizeQuery({ code_challenge: challenge });
  const res = await connect(connectBody(params, { username, shop }));
  expect(res.statusCode, res.body).toBe(200);
  const redirect = new URL(res.json<{ redirect: string }>().redirect);
  const code = redirect.searchParams.get('code')!;
  const tok = await token({
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    client_id: CLAUDE,
    redirect_uri: CLAUDE_REDIRECT,
    resource: RESOURCE,
  });
  expect(tok.statusCode, tok.body).toBe(200);
  return tok.json<Tokens>();
}

let rpcId = 0;
const mcp = (
  accessToken: string | null,
  method: string,
  params?: unknown,
  headers: Record<string, string> = {},
) =>
  inject({
    method: 'POST',
    url: '/mcp',
    headers: {
      host: HOST,
      'x-forwarded-proto': 'https',
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      ...headers,
    },
    payload: { jsonrpc: '2.0', id: ++rpcId, method, ...(params === undefined ? {} : { params }) },
  });

interface ToolResult {
  content: { type: string; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

const callTool = async (accessToken: string, name: string, args: Record<string, unknown> = {}) => {
  const res = await mcp(accessToken, 'tools/call', { name, arguments: args });
  expect(res.statusCode, res.body).toBe(200);
  const body = res.json<{ result?: ToolResult; error?: { code: number; message: string } }>();
  if (body.error) throw new Error(`rpc error ${body.error.code}: ${body.error.message}`);
  return body.result!;
};

const setSwitch = async (who: string, enabled: boolean) => {
  const res = await api('PUT', '/api/ai/settings', who, { enabled });
  expect(res.statusCode, res.body).toBe(200);
};

beforeAll(async () => {
  db = await createTestDatabase();
  pool = new pg.Pool({ connectionString: db.appUrl, max: 4 });
  admin = new pg.Client({ connectionString: db.adminUrl });
  await admin.connect();
  ({ tenantId: tenant } = await setupTenant(db.ownerUrl, TenantSpec.parse({ ...deluxSpec, code: SHOP }), {
    ownerPasswordHash: 'x',
    mustChangePassword: false,
  }));
  ({ tenantId: other } = await setupTenant(
    db.ownerUrl,
    TenantSpec.parse({ ...deluxSpec, code: OTHER, name: 'Other Shop' }),
    { ownerPasswordHash: 'x', mustChangePassword: false },
  ));
  await withTenant(pool, { tenantId: tenant }, async (_db, c) => {
    const ids = await seedCatalog(c, tenant, [
      {
        code: 'DNS123',
        name: 'DENSO SPARK PLUG',
        category: 'PLUG',
        brand: 'DENSO',
        prices: { RETAIL: 45000, MECHANIC: 40000 },
      },
      { code: 'FLT001', name: 'OIL FILTER CIVIC', category: 'FILT', prices: { RETAIL: 85000 } },
    ]);
    const shop = await c.query<{ id: string }>("SELECT id FROM erp.locations WHERE kind = 'shop' LIMIT 1");
    await c.query(
      'INSERT INTO erp.stock_balances (tenant_id, item_id, location_id, qty) VALUES ($1, $2, $3, 12)',
      [tenant, ids['DNS123'], shop.rows[0]!.id],
    );
  });
  await withTenant(pool, { tenantId: other }, async (_db, c) => {
    await seedCatalog(c, other, [
      { code: 'ZZZ001', name: 'OTHER SHOP ITEM', category: 'ZZZ', prices: { RETAIL: 100 } },
    ]);
  });
  await addUser('owner', 'owner', tenant);
  await addUser('maria', 'manager', tenant);
  await addUser('cash', 'cashier', tenant);
  await addUser('otto', 'owner', other);
  for (const u of ['owner', 'maria', 'cash']) await login(u);
  await login('otto', OTHER);
});

afterAll(async () => {
  await app.instance?.close();
  await pool?.end();
  await admin?.end();
  await db?.drop();
});

describe('metadata (RFC 9728, RFC 8414)', () => {
  it('describes the resource and the authorization server on this origin', async () => {
    const pr = await inject({
      method: 'GET',
      url: '/.well-known/oauth-protected-resource/mcp',
      headers: { host: HOST, 'x-forwarded-proto': 'https' },
    });
    expect(pr.statusCode).toBe(200);
    expect(pr.json()).toMatchObject({
      resource: RESOURCE,
      authorization_servers: [ORIGIN],
      scopes_supported: ['erp.read'],
      bearer_methods_supported: ['header'],
    });
    const as = await inject({
      method: 'GET',
      url: '/.well-known/oauth-authorization-server',
      headers: { host: HOST, 'x-forwarded-proto': 'https' },
    });
    expect(as.json()).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/oauth/token`,
      revocation_endpoint: `${ORIGIN}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      scopes_supported: ['erp.read'],
    });
    // Probes for OpenID metadata get JSON, not the back office's page.
    const oidc = await inject({
      method: 'GET',
      url: '/.well-known/openid-configuration',
      headers: { host: HOST, 'x-forwarded-proto': 'https' },
    });
    expect(oidc.headers['content-type']).toMatch(/json/);
  });
});

describe('authorize and connect', () => {
  it('sends a valid request to the connect page, with its parameters', async () => {
    const params = authorizeQuery();
    const res = await authorize(params);
    expect(res.statusCode).toBe(302);
    const to = new URL(res.headers.location as string, ORIGIN);
    expect(to.pathname).toBe('/');
    expect(to.hash.startsWith('#/connect?')).toBe(true);
    const sent = new URLSearchParams(to.hash.slice('#/connect?'.length));
    expect(sent.get('client_id')).toBe(CLAUDE);
    expect(sent.get('code_challenge')).toBe(params.get('code_challenge'));
  });

  it('refuses an unknown client host, a redirect its document lacks, plain PKCE and another resource', async () => {
    const host = await authorize(authorizeQuery({ client_id: EVIL }));
    expect(host.statusCode).toBe(400);
    expect(fetched).not.toContain(EVIL);
    const redirect = await authorize(authorizeQuery({ redirect_uri: 'https://claude.ai/elsewhere' }));
    expect(redirect.statusCode).toBe(400);
    // With a trusted redirect, the error goes back to the client.
    const plain = await authorize(authorizeQuery({ code_challenge_method: 'plain' }));
    expect(plain.statusCode).toBe(302);
    expect(new URL(plain.headers.location as string).searchParams.get('error')).toBe('invalid_request');
    const resource = await authorize(authorizeQuery({ resource: 'https://other.example/mcp' }));
    expect(new URL(resource.headers.location as string).searchParams.get('error')).toBe('invalid_target');
  });

  it("names the client for the connect page, from the client's own document", async () => {
    const params = authorizeQuery();
    const res = await inject({
      method: 'GET',
      url: `/api/ai/authorize-check?${params.toString()}`,
      headers: { host: HOST, 'x-forwarded-proto': 'https' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ clientName: 'Claude', clientHost: 'claude.ai' });
  });

  it('refuses while the shop has not turned the connector on', async () => {
    const res = await connect(connectBody(authorizeQuery(), { username: 'owner' }));
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'ai_off' });
  });

  it('lets only the owner turn it on', async () => {
    expect((await api('PUT', '/api/ai/settings', 'maria', { enabled: true })).statusCode).toBe(403);
    await setSwitch('owner', true);
    expect((await api('GET', '/api/ai/settings', 'owner')).json()).toMatchObject({ enabled: true });
    expect(
      (
        await q('SELECT action FROM erp.audit_log WHERE tenant_id = $1 AND action = $2', [
          tenant,
          'ai.enabled',
        ])
      ).length,
    ).toBe(1);
  });

  it('refuses a wrong password (counted towards the lock) and a person without ai.connect', async () => {
    const wrong = await connect(
      connectBody(authorizeQuery(), { username: 'maria', password: 'nope nope nope' }),
    );
    expect(wrong.statusCode).toBe(401);
    const [state] = await q<{ failed_logins: number }>(
      `SELECT s.failed_logins FROM erp.user_login_state s JOIN erp.users u ON u.id = s.user_id
       WHERE u.username = 'maria'`,
    );
    expect(state!.failed_logins).toBe(1);
    const cashier = await connect(connectBody(authorizeQuery(), { username: 'cash' }));
    expect(cashier.statusCode).toBe(403);
    expect(cashier.json()).toEqual({ error: 'forbidden', permission: 'ai.connect' });
  });

  it('a cancelled consent goes back to the client as access_denied, after no sign-in', async () => {
    const params = authorizeQuery();
    const res = await connect({ ...connectBody(params, { username: 'owner' }), decision: 'deny' });
    expect(res.statusCode).toBe(200);
    const back = new URL(res.json<{ redirect: string }>().redirect);
    expect(back.origin + back.pathname).toBe(CLAUDE_REDIRECT);
    expect(back.searchParams.get('error')).toBe('access_denied');
    expect(back.searchParams.get('state')).toBe('st-1');
    expect(back.searchParams.get('iss')).toBe(ORIGIN);
  });

  it('allows a loopback redirect on any port, for a client that names one', async () => {
    const params = authorizeQuery({
      client_id: 'https://claude.ai/code-client.json',
      redirect_uri: 'http://localhost:53127/callback',
    });
    expect((await authorize(params)).statusCode).toBe(302);
    const bad = authorizeQuery({
      client_id: 'https://claude.ai/code-client.json',
      redirect_uri: 'http://localhost:53127/other',
    });
    expect((await authorize(bad)).statusCode).toBe(400);
  });
});

describe('tokens', () => {
  it('exchanges a code once, with the right verifier, and returns the issuer with the code', async () => {
    const { verifier, challenge } = pkce();
    const params = authorizeQuery({ code_challenge: challenge });
    const res = await connect(connectBody(params, { username: 'owner' }));
    expect(res.statusCode, res.body).toBe(200);
    const back = new URL(res.json<{ redirect: string }>().redirect);
    expect(back.searchParams.get('iss')).toBe(ORIGIN);
    expect(back.searchParams.get('state')).toBe('st-1');
    const code = back.searchParams.get('code')!;
    expect(code.startsWith(`${tenant}.`)).toBe(true);
    const form = {
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: CLAUDE,
      redirect_uri: CLAUDE_REDIRECT,
      resource: RESOURCE,
    };
    expect((await token({ ...form, code_verifier: pkce().verifier })).json()).toMatchObject({
      error: 'invalid_grant',
    });
    expect((await token({ ...form, redirect_uri: 'https://claude.ai/x' })).json()).toMatchObject({
      error: 'invalid_grant',
    });
    const ok = await token(form);
    expect(ok.statusCode, ok.body).toBe(200);
    const tokens = ok.json<Tokens>();
    expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'erp.read' });
    expect(ok.headers['cache-control']).toBe('no-store');
    // The code again: refused, and the connection it made ends (RFC 6749 §4.1.2).
    expect((await token(form)).json()).toMatchObject({ error: 'invalid_grant' });
    expect((await mcp(tokens.access_token, 'tools/list')).statusCode).toBe(401);
  });

  it('rotates the refresh token, and ends the connection when a spent one comes back', async () => {
    const first = await signIn('owner');
    const refresh = (rt: string) =>
      token({ grant_type: 'refresh_token', refresh_token: rt, client_id: CLAUDE, resource: RESOURCE });
    const second = await refresh(first.refresh_token);
    expect(second.statusCode, second.body).toBe(200);
    const next = second.json<Tokens>();
    expect(next.refresh_token).not.toBe(first.refresh_token);
    expect((await mcp(next.access_token, 'tools/list')).statusCode).toBe(200);
    expect((await refresh(first.refresh_token)).json()).toMatchObject({ error: 'invalid_grant' });
    expect((await mcp(next.access_token, 'tools/list')).statusCode).toBe(401);
    expect((await refresh(next.refresh_token)).json()).toMatchObject({ error: 'invalid_grant' });
  });

  it('ends an access token after an hour', async () => {
    const tokens = await signIn('owner');
    const before = t;
    t = new Date(t.getTime() + 3600_000 + 1);
    try {
      expect((await mcp(tokens.access_token, 'tools/list')).statusCode).toBe(401);
    } finally {
      t = before;
    }
  });
});

describe('/mcp', () => {
  it('challenges a call without a token, naming the metadata and the scope', async () => {
    const res = await mcp(null, 'tools/list');
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toBe(
      `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp", scope="erp.read"`,
    );
    expect((await mcp('nonsense', 'tools/list')).statusCode).toBe(401);
  });

  it('answers initialize and lists only read-only tools, titled and short-named', async () => {
    const tokens = await signIn('owner');
    const init = await mcp(tokens.access_token, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    expect(init.statusCode).toBe(200);
    expect(init.json()).toMatchObject({
      jsonrpc: '2.0',
      result: {
        protocolVersion: '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: expect.any(String) as string },
      },
    });
    const note = await inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        host: HOST,
        'x-forwarded-proto': 'https',
        'content-type': 'application/json',
        authorization: `Bearer ${tokens.access_token}`,
      },
      payload: { jsonrpc: '2.0', method: 'notifications/initialized' },
    });
    expect(note.statusCode).toBe(202);
    const list = (await mcp(tokens.access_token, 'tools/list')).json<{
      result: {
        tools: { name: string; title: string; annotations: Record<string, boolean>; inputSchema: unknown }[];
      };
    }>();
    const tools = list.result.tools;
    expect(tools.length).toBeGreaterThanOrEqual(25);
    for (const tool of tools) {
      expect(tool.name.length).toBeLessThanOrEqual(64);
      expect(tool.title).toBeTruthy();
      expect(tool.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      });
    }
    expect(tools.map((x) => x.name)).toEqual(
      expect.arrayContaining(['check_price_and_stock', 'get_sales_summary']),
    );
  });

  it('checks a price and the stock by code, with the money format', async () => {
    const tokens = await signIn('owner');
    const r = await callTool(tokens.access_token, 'check_price_and_stock', { query: 'DNS123' });
    expect(r.isError ?? false).toBe(false);
    const body = r.structuredContent as {
      money: { currency: string; minorUnits: number };
      items: { code: string; prices: Record<string, number>; onHand: number }[];
    };
    expect(body.money.currency).toBe('PKR');
    const item = body.items.find((i) => i.code === 'DNS123')!;
    expect(item.prices).toMatchObject({ RETAIL: 45000, MECHANIC: 40000 });
    expect(item.onHand).toBe(12000);
  });

  it('finds items in a Retail price range (AIC-08)', async () => {
    const tokens = await signIn('owner');
    const codes = async (args: Record<string, unknown>) =>
      (
        (await callTool(tokens.access_token, 'search_items', args)).structuredContent as {
          items: { code: string }[];
        }
      ).items.map((i) => i.code);
    expect(await codes({ priceMin: 50000 })).toEqual(['FLT001']);
    expect(await codes({ priceMax: 50000 })).toEqual(['DNS123']);
    expect(await codes({ priceMin: 40000, priceMax: 90000 })).toEqual(['DNS123', 'FLT001']);
  });

  it("reads only its own shop's data", async () => {
    await setSwitch('otto', true);
    const tokens = await signIn('otto', OTHER);
    const r = await callTool(tokens.access_token, 'search_items', { query: 'DNS123' });
    expect(JSON.stringify(r.structuredContent)).not.toContain('DNS123');
    const own = await callTool(tokens.access_token, 'search_items', { query: 'ZZZ001' });
    expect(JSON.stringify(own.structuredContent)).toContain('ZZZ001');
  });

  it("turns a route's refusal into a tool error the AI can read, and journals every call", async () => {
    const tokens = await signIn('maria');
    // The dashboard is the owner's (dashboard.view); the manager has reports.view but not reports.financial.
    const pl = await callTool(tokens.access_token, 'get_profit_and_loss', { preset: 'thisMonth' });
    expect(pl.isError).toBe(true);
    expect(pl.content[0]!.text).toContain('reports.financial');
    const ok = await callTool(tokens.access_token, 'get_sales_summary', { preset: 'thisMonth' });
    expect(ok.isError ?? false).toBe(false);
    const rows = await q<{ tool: string; outcome: string; status: number }>(
      `SELECT j.tool, j.outcome, j.status FROM erp.ai_tool_calls j JOIN erp.users u ON u.id = j.user_id
       WHERE u.username = 'maria' ORDER BY j.at, j.id`,
    );
    expect(rows).toEqual([
      { tool: 'get_profit_and_loss', outcome: 'refused', status: 403 },
      { tool: 'get_sales_summary', outcome: 'ok', status: 200 },
    ]);
  });

  it('refuses an unknown tool and bad arguments without reaching a route', async () => {
    const tokens = await signIn('owner');
    const unknown = (
      await mcp(tokens.access_token, 'tools/call', { name: 'delete_everything', arguments: {} })
    ).json<{
      error: { code: number };
    }>();
    expect(unknown.error.code).toBe(-32602);
    const bad = await callTool(tokens.access_token, 'get_sales_summary', { from: 'yesterday-ish' });
    expect(bad.isError).toBe(true);
  });
});

describe('the in-process seam', () => {
  it('declares only GET routes that exist, so a tool can reach nothing else', async () => {
    const a = app.get();
    await a.ready();
    for (const tool of TOOLS)
      for (const url of tool.routes)
        expect(a.hasRoute({ method: 'GET', url }), `${tool.name} ${url}`).toBe(true);
  });

  it('never takes a principal header from the network', async () => {
    for (const method of ['GET', 'POST'] as const) {
      const res = await inject({
        method,
        url: '/api/catalog/items',
        headers: { host: HOST, origin: ORIGIN, 'x-erp-ai-principal': b64url(randomBytes(32)) },
      });
      expect(res.statusCode).toBe(401);
    }
  });
});

describe('connections end', () => {
  it('lists your connections and disconnects one, after which its token is refused', async () => {
    const tokens = await signIn('maria');
    const list = (await api('GET', '/api/ai/connections', 'maria')).json<{
      connections: { id: string; clientName: string; username: string; active: boolean }[];
    }>();
    const live = list.connections.filter((x) => x.active);
    expect(live.length).toBeGreaterThan(0);
    expect(live.every((x) => x.username === 'maria' && x.clientName === 'Claude')).toBe(true);
    // Someone else's: not found for the manager; the owner sees everyone's.
    const owners = (await api('GET', '/api/ai/connections', 'owner')).json<typeof list>();
    expect(owners.connections.some((x) => x.username === 'maria')).toBe(true);
    for (const c of live)
      expect((await api('DELETE', `/api/ai/connections/${c.id}`, 'maria')).statusCode).toBe(204);
    expect((await mcp(tokens.access_token, 'tools/list')).statusCode).toBe(401);
  });

  it('ends with the person’s sessions: a password change', async () => {
    const tokens = await signIn('maria');
    const res = await api('PUT', '/api/users/me/password', 'maria', {
      currentPassword: PASSWORD,
      newPassword: 'another long password 7',
    });
    expect(res.statusCode, res.body).toBe(204);
    expect((await mcp(tokens.access_token, 'tools/list')).statusCode).toBe(401);
    const [row] = await q<{ end_reason: string }>(
      `SELECT c.end_reason FROM erp.ai_connections c JOIN erp.users u ON u.id = c.user_id
       WHERE u.username = 'maria' ORDER BY c.created_at DESC, c.id DESC LIMIT 1`,
    );
    expect(row!.end_reason).toBe('sessions_ended');
  });

  it('stops every token while the switch is off, and again when on', async () => {
    const tokens = await signIn('owner');
    await setSwitch('owner', false);
    expect((await mcp(tokens.access_token, 'tools/list')).statusCode).toBe(401);
    await setSwitch('owner', true);
    expect((await mcp(tokens.access_token, 'tools/list')).statusCode).toBe(200);
  });

  it('revokes a refresh token (RFC 7009), ending the connection', async () => {
    const tokens = await signIn('owner');
    const res = await inject({
      method: 'POST',
      url: '/oauth/revoke',
      headers: {
        host: HOST,
        'x-forwarded-proto': 'https',
        'content-type': 'application/x-www-form-urlencoded',
      },
      payload: new URLSearchParams({ token: tokens.refresh_token, client_id: CLAUDE }).toString(),
    });
    expect(res.statusCode).toBe(200);
    expect((await mcp(tokens.access_token, 'tools/list')).statusCode).toBe(401);
  });
});
