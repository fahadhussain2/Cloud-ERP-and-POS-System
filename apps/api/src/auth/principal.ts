import { randomBytes } from 'node:crypto';

import type { AuthContext } from './routes';

// The AI connector's in-process seam (AIC-1 plan §4, D-134): a tool runs a back-office GET route through app.inject
// as the signed-in person. It can't use a cookie (the person has no session), so it carries a single-use random key in
// this header, kept here in memory for that one request only. requireSession takes the key (removing it) and accepts
// it only for a GET of one of the tool's declared routes. A key from the network is unknown, so it is a 401, like any
// bad session; a key can't be used twice.

export const PRINCIPAL_HEADER = 'x-erp-ai-principal';

interface Entry {
  auth: AuthContext;
  /** Route patterns as Fastify registers them, e.g. `/api/catalog/items/:id`. */
  routes: ReadonlySet<string>;
  expires: number;
}

const live = new Map<string, Entry>();
/** A key lives until its request starts; an in-process inject starts at once. */
const LIFE_MS = 30_000;

/** A key for one in-process GET of one of `routes` as `auth`. */
export function issuePrincipal(auth: AuthContext, routes: ReadonlySet<string>): string {
  const key = randomBytes(32).toString('base64url');
  const now = Date.now();
  for (const [k, e] of live) if (e.expires < now) live.delete(k);
  live.set(key, { auth, routes, expires: now + LIFE_MS });
  return key;
}

/** The person for this request, once; null unless the key is live, the method GET and the route one declared. */
export function takePrincipal(key: string, method: string, route: string | undefined): AuthContext | null {
  const entry = live.get(key);
  live.delete(key);
  if (!entry || entry.expires < Date.now()) return null;
  if (method !== 'GET' || route === undefined || !entry.routes.has(route)) return null;
  return entry.auth;
}
