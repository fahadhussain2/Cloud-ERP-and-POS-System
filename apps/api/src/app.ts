import { createChangeFeed } from '@erp/db';
import { enterContext, isRequestId, newRequestId } from '@erp/observability';
import Fastify, { type FastifyError, type FastifyServerOptions } from 'fastify';
import type pg from 'pg';

import { registerAdmin } from './admin/routes';
import { registerShopSettings } from './admin/shop-settings';
import { registerMcp } from './mcp/server';
import { DEFAULT_CLIENT_HOSTS, fetchDocumentOverHttp, type FetchDocument } from './oauth/clients';
import { registerAiConnect, registerOAuth, registerOAuthChecks } from './oauth/routes';
import { registerUsers } from './admin/users';
import { registerAuth } from './auth/routes';
import { registerLabels } from './catalog/labels';
import { registerCatalog } from './catalog/routes';
import { registerAccounting } from './accounting/routes';
import { registerInventory } from './inventory/routes';
import { registerCustomers } from './customers/routes';
import { registerFitters } from './fitters/routes';
import { registerPurchasing } from './purchasing/routes';
import { registerSales } from './sales/routes';
import { registerDevices } from './devices/routes';
import { registerFindBill } from './sync/find-bill';
import { registerEvents } from './sync/events';
import { registerFinancialReports } from './reports/financial';
import { registerReports } from './reports/routes';
import { registerDashboard } from './reports/dashboard';
import { registerPartnerReports } from './reports/partners';
import { registerBill } from './reports/bill';
import { registerHeldBills } from './reports/held';
import { registerSalesReports } from './reports/sales';
import { registerStockReports } from './reports/stock';
import { registerReportViews } from './reports/views';
import { registerHeld } from './sync/held';
import { registerPush } from './sync/push';
import { registerSync } from './sync/routes';
import { registerSupport } from './support/routes';

export interface AppOptions extends FastifyServerOptions {
  // The image tag of this release (D-075); the deploy checks it after starting.
  version?: string;
  /** The app-role database pool (erp_app, D-078). Without it, only the health check is served. */
  pool?: pg.Pool;
  /** Injected clock, so session and lockout times can be tested. */
  now?: () => Date;
  /** Adds POST /api/_test/error, for checking error reporting end to end (staging only, W0-06). */
  testErrors?: boolean;
  /** Called with every unexpected error and its request ID (Sentry, D-086). */
  reportError?: (err: unknown, requestId: string) => void;
  /** The AI connector (D-133): the hosts whose client documents are trusted, and how they're fetched (tests). */
  ai?: { clientHosts?: readonly string[]; fetchDocument?: FetchDocument };
}

export function buildApp({
  version = 'dev',
  pool,
  now = () => new Date(),
  testErrors = false,
  reportError,
  ai = {},
  ...options
}: AppOptions = {}) {
  // Behind Caddy (the only way in), so the client IP comes from X-Forwarded-For.
  const app = Fastify({
    trustProxy: true,
    // Request IDs are UUIDv7; a caller's is kept only if it is a UUID (architecture §11.2).
    genReqId: (req) => {
      const given = req.headers['x-request-id'];
      return isRequestId(given) ? given : newRequestId();
    },
    // The request ID comes from the context (one field, request_id), not Fastify's own reqId binding.
    childLoggerFactory: (logger, _bindings, opts) => logger.child({}, opts),
    ...options,
  });

  // Every log line and error of this request carries its ID; every response returns it (D-086).
  app.addHook('onRequest', (req, reply, done) => {
    enterContext({ requestId: req.id });
    void reply.header('x-request-id', req.id);
    done();
  });

  // Unexpected errors: logged and reported with the request ID; the caller gets only a reference.
  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (err.statusCode !== undefined && err.statusCode < 500) return reply.send(err);
    req.log.error({ err }, 'unexpected error');
    reportError?.(err, req.id);
    return reply.code(500).send({ error: 'internal', reference: req.id });
  });

  if (testErrors) {
    app.post('/api/_test/error', () => {
      throw new Error('test error (W0-06)');
    });
  }

  // Used by the deploy health check (D-063).
  app.get('/api/health', () => ({ status: 'ok', version }));

  if (pool) {
    const oauth = registerOAuthChecks({
      pool,
      now,
      clientHosts: ai.clientHosts ?? DEFAULT_CLIENT_HOSTS,
      fetchDocument: ai.fetchDocument ?? fetchDocumentOverHttp,
    });
    // The AI connector's public side (D-135): /mcp, /oauth/* and the OAuth metadata, outside /api (no cookies, no
    // same-origin check: ChatGPT's and Claude's servers call these).
    void app.register(async (open) => {
      await registerOAuth(open, oauth);
      registerMcp(open, { pool, now, version });
    });
    // Every /api route lives in this scope: cookies, the origin check and rate limits apply to all of them.
    void app.register(
      async (api) => {
        const requireAuth = await registerAuth(api, { pool, now });
        const requireDevice = registerDevices(api, { pool, now, requireAuth });
        registerSync(api, { pool, now, requireAuth, requireDevice });
        registerPush(api, { pool, now, requireDevice });
        registerHeld(api, { pool, now, requireDevice });
        registerFindBill(api, { pool, requireDevice });
        // One LISTEN connection for every counter's SSE stream, opened by the first one (SYN-04).
        const feed = createChangeFeed(pool, { onError: (err) => api.log.warn({ err }, 'sync change feed') });
        api.addHook('onClose', () => feed.close());
        registerEvents(api, { feed, requireDevice });
        registerAdmin(api, { pool, now, requireAuth });
        registerUsers(api, { pool, now, requireAuth });
        registerReports(api, { pool, now, requireAuth });
        registerReportViews(api, { pool, now, requireAuth });
        registerFinancialReports(api, { pool, now, requireAuth });
        registerStockReports(api, { pool, now, requireAuth });
        registerSalesReports(api, { pool, now, requireAuth });
        registerBill(api, { pool, now, requireAuth });
        registerHeldBills(api, { pool, now, requireAuth });
        registerPartnerReports(api, { pool, now, requireAuth });
        registerDashboard(api, { pool, now, requireAuth });
        registerSupport(api, { pool, now, requireAuth, requireDevice });
        registerCatalog(api, { pool, now, requireAuth });
        registerLabels(api, { pool, requireAuth });
        registerShopSettings(api, { pool, requireAuth });
        registerPurchasing(api, { pool, now, requireAuth });
        registerFitters(api, { pool, now, requireAuth });
        // Correcting a bill (W2-50, D-159).
        registerSales(api, { pool, now, requireAuth });
        registerCustomers(api, { pool, requireAuth });
        registerInventory(api, { pool, now, requireAuth });
        registerAccounting(api, { pool, now, requireAuth });
        registerAiConnect(api, oauth, requireAuth);
      },
      { prefix: '/api' },
    );
  }

  return app;
}
