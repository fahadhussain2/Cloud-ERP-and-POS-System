import { withTenant } from '@erp/db';
import { setContext } from '@erp/observability';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';

import { issuePrincipal, PRINCIPAL_HEADER } from '../auth/principal';
import { originOf } from '../oauth/routes';
import { connectedBy, type Connected } from '../oauth/tokens';
import { listed, toolRegistry, type ShopFacts, type ToolDef } from './tools';

// The AI connector's MCP endpoint (AIC-1 plan §4; AIC-01, AIC-03, AIC-06, AIC-09; D-134, D-135): Streamable HTTP with
// JSON responses and no sessions, at /mcp on the back-office origin. Each tool call runs its GET routes in-process as
// the signed-in person (auth/principal.ts) and is journaled. Answers are cut to about 60,000 characters (ChatGPT and
// Claude both limit what a tool may return).

export interface McpDeps {
  pool: pg.Pool;
  now: () => Date;
  version: string;
}

const PROTOCOLS = ['2025-03-26', '2025-06-18', '2025-11-25'];
const LATEST = PROTOCOLS[PROTOCOLS.length - 1]!;
const MAX_TEXT = 60_000;
const PER_MINUTE = 60;

const INSTRUCTIONS =
  'Read-only access to one shop in Zorbix ERP, as the person who connected. Call get_shop_context first: it gives ' +
  'the currency, today’s business date and what this person may read. Money is in integer minor units (divide by ' +
  '10^minorUnits), quantities in thousandths. Filters take ids: use get_report_choices, search_items, ' +
  'search_customers or search_suppliers to find them. Nothing can be changed through these tools.';

interface Rpc {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

const rpcError = (id: unknown, code: number, message: string) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  error: { code, message },
});
const rpcResult = (id: unknown, result: unknown) => ({ jsonrpc: '2.0', id, result });

function challenge(req: FastifyRequest, reply: FastifyReply, error?: string) {
  const origin = originOf(req);
  return reply
    .code(401)
    .header(
      'www-authenticate',
      `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="erp.read"` +
        (error ? `, error="${error}"` : ''),
    )
    .send(rpcError(null, -32001, 'Sign-in needed: connect this AI app to the shop again.'));
}

export function registerMcp(scope: FastifyInstance, { pool, now, version }: McpDeps) {
  const tools = toolRegistry();
  const toolList = listed(tools.values());
  const calls = new Map<string, number[]>();

  /** At most PER_MINUTE calls a minute per connection, in memory. */
  const allowCall = (connectionId: string) => {
    const t = Date.now();
    const recent = (calls.get(connectionId) ?? []).filter((x) => t - x < 60_000);
    if (recent.length >= PER_MINUTE) return false;
    recent.push(t);
    calls.set(connectionId, recent);
    if (calls.size > 10_000) calls.delete(calls.keys().next().value!);
    return true;
  };

  async function shopFacts(who: Connected, requestId: string): Promise<ShopFacts> {
    return withTenant(pool, { tenantId: who.auth.tenantId, requestId }, async (_db, c) => {
      const { rows } = await c.query<{
        name: string;
        base_currency: string;
        currency_minor_units: number;
        locale: string;
        timezone: string;
      }>('SELECT name, base_currency, currency_minor_units, locale, timezone FROM erp.tenants');
      const r = rows[0]!;
      return {
        shopName: r.name,
        currency: r.base_currency,
        minorUnits: r.currency_minor_units,
        locale: r.locale,
        timezone: r.timezone,
      };
    });
  }

  async function callTool(req: FastifyRequest, who: Connected, tool: ToolDef, rawArgs: unknown) {
    const started = Date.now();
    const routes = new Set(tool.routes);
    let lastStatus: number | null = null;
    const journal = (outcome: 'ok' | 'refused' | 'invalid' | 'error', args: unknown) =>
      withTenant(
        pool,
        { tenantId: who.auth.tenantId, userId: who.auth.userId, requestId: req.id },
        (_db, c) =>
          c.query(
            `INSERT INTO erp.ai_tool_calls (tenant_id, connection_id, user_id, at, tool, arguments, status, outcome,
             duration_ms, request_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              who.auth.tenantId,
              who.connectionId,
              who.auth.userId,
              now(),
              tool.name,
              JSON.stringify(args ?? {}),
              lastStatus,
              outcome,
              Date.now() - started,
              req.id,
            ],
          ),
      );

    const parsed = tool.input.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      await journal('invalid', rawArgs);
      return toolError(
        `The arguments don't fit ${tool.name}: ${parsed.error.issues
          .map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`)
          .join('; ')}`,
      );
    }
    const args = parsed.data;
    let shop: ShopFacts | null = null;
    try {
      const answer = await tool.run(args, {
        shop: async () => (shop ??= await shopFacts(who, req.id)),
        get: async (path, query = {}) => {
          const qs = new URLSearchParams();
          for (const [k, v] of Object.entries(query))
            if ((typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') && k !== 'format')
              qs.set(k, String(v));
          const res = await scope.inject({
            method: 'GET',
            url: qs.size > 0 ? `${path}?${qs.toString()}` : path,
            headers: {
              host: req.headers.host ?? '',
              'x-forwarded-proto': req.protocol,
              'x-request-id': req.id,
              [PRINCIPAL_HEADER]: issuePrincipal(who.auth, routes),
            },
          });
          lastStatus = res.statusCode;
          let body: unknown;
          try {
            body = res.body ? JSON.parse(res.body) : null;
          } catch {
            body = res.body;
          }
          return { status: res.statusCode, body };
        },
      });
      if (answer.status >= 400) {
        await journal(answer.status === 403 || answer.status === 401 ? 'refused' : 'invalid', args);
        return toolError(refusalText(answer.status, answer.body));
      }
      await journal('ok', args);
      let text = JSON.stringify(answer.body);
      let structured = answer.body;
      if (text.length > MAX_TEXT) {
        text = `${text.slice(0, MAX_TEXT)}… [cut: the answer was ${text.length} characters; narrow the period or filters]`;
        structured = undefined;
      }
      return {
        content: [{ type: 'text', text }],
        ...(structured !== null && typeof structured === 'object' && !Array.isArray(structured)
          ? { structuredContent: structured }
          : {}),
      };
    } catch (err) {
      req.log.error({ err, tool: tool.name }, 'ai connector: tool failed');
      await journal('error', args).catch(() => undefined);
      return toolError(
        `${tool.name} failed on the server (reference ${req.id}). Try again, or narrow the request.`,
      );
    }
  }

  scope.post('/mcp', async (req, reply) => {
    // DNS rebinding defence (MCP transport §Security): a browser's Origin must be ours or an AI app's.
    const origin = req.headers.origin;
    if (
      origin !== undefined &&
      origin !== originOf(req) &&
      !/^https:\/\/([a-z0-9-]+\.)*(claude\.ai|chatgpt\.com|claude\.com|openai\.com)$/.test(origin)
    )
      return reply.code(403).send(rpcError(null, -32600, 'Origin not allowed'));

    const auth = req.headers.authorization;
    const token = typeof auth === 'string' && /^Bearer /i.test(auth) ? auth.slice(7).trim() : null;
    if (!token) return challenge(req, reply);
    const who = await connectedBy(pool, token, now(), req.id);
    if (!who) return challenge(req, reply, 'invalid_token');
    setContext({ tenantId: who.auth.tenantId, userId: who.auth.userId });

    const msg = req.body as Rpc | Rpc[] | null;
    if (Array.isArray(msg)) return reply.code(400).send(rpcError(null, -32600, 'Batches are not supported'));
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string')
      return reply.code(400).send(rpcError(null, -32600, 'Invalid JSON-RPC request'));
    const { id, method } = msg;
    const params = (msg.params ?? {}) as Record<string, unknown>;
    // A notification or a response from the client: accepted, nothing to answer.
    if (id === undefined) return reply.code(202).send();

    switch (method) {
      case 'initialize':
      case 'server/discover': {
        const asked = typeof params['protocolVersion'] === 'string' ? params['protocolVersion'] : LATEST;
        return rpcResult(id, {
          protocolVersion: PROTOCOLS.includes(asked) ? asked : LATEST,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'zorbix-erp', title: 'Zorbix ERP', version },
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping':
        return rpcResult(id, {});
      case 'tools/list':
        return rpcResult(id, { tools: toolList });
      case 'tools/call': {
        const name = params['name'];
        const tool = typeof name === 'string' ? tools.get(name) : undefined;
        if (!tool) return rpcError(id, -32602, `Unknown tool: ${String(name)}`);
        if (!allowCall(who.connectionId))
          return rpcResult(id, toolError('Too many calls this minute: wait a little and try again.'));
        return rpcResult(id, await callTool(req, who, tool, params['arguments']));
      }
      case 'resources/list':
        return rpcResult(id, { resources: [] });
      case 'prompts/list':
        return rpcResult(id, { prompts: [] });
      default:
        return rpcError(id, -32601, `Method not found: ${method}`);
    }
  });

  // Streamable HTTP's GET (server-sent events) and DELETE (end a session): neither is offered.
  scope.get('/mcp', (_req, reply) => reply.code(405).header('allow', 'POST').send());
  scope.delete('/mcp', (_req, reply) => reply.code(405).header('allow', 'POST').send());
}

const toolError = (text: string) => ({ content: [{ type: 'text', text }], isError: true });

/** A route's refusal, in words an AI app can act on. */
function refusalText(status: number, body: unknown): string {
  const b = (body ?? {}) as Record<string, unknown>;
  if (status === 403 && b['permission'] !== undefined)
    return `Not allowed: this needs the permission ${JSON.stringify(b['permission'])}, which the signed-in person doesn't have. Ask the shop owner, or use another tool.`;
  if (status === 403) return 'Not allowed for the signed-in person.';
  if (status === 404) return 'Not found. Check the id or number (search tools give ids).';
  if (b['error'] === 'range_too_long') return 'The period is too long for this report: shorten it.';
  return `The request was refused (${status}): ${JSON.stringify(body)}`;
}
