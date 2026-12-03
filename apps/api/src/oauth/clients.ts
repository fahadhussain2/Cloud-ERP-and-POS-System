import { createHash, timingSafeEqual } from 'node:crypto';

// The AI connector's OAuth clients (AIC-1 plan §3, D-133): client ID metadata documents only, from allowed hosts; no
// Dynamic Client Registration. PKCE S256 only (RFC 7636).

/** The hosts whose client documents are trusted when `AI_CLIENT_HOSTS` doesn't say otherwise. */
export const DEFAULT_CLIENT_HOSTS = ['chatgpt.com', 'claude.ai', 'claude.com'];

export const SCOPE = 'erp.read';

export interface ClientDocument {
  clientId: string;
  clientName: string;
  redirectUris: string[];
}

/** Fetches a client document as JSON; null when it can't (not found, too big, not JSON, timed out). */
export type FetchDocument = (url: string) => Promise<unknown>;

const BASE64URL_43_128 = /^[A-Za-z0-9._~-]{43,128}$/;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

/** RFC 7636 §4.6: BASE64URL(SHA256(verifier)) equals the challenge. */
export function pkceMatches(verifier: string, challenge: string): boolean {
  if (!BASE64URL_43_128.test(verifier) || !CHALLENGE.test(challenge)) return false;
  const made = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const given = Buffer.from(challenge);
  return made.length === given.length && timingSafeEqual(made, given);
}

export const isChallenge = (s: string) => CHALLENGE.test(s);

/** The client ID's URL if it may name a client: https, an allowed host (or a subdomain of one), no fragment. */
export function clientUrl(clientId: string, hosts: readonly string[]): URL | null {
  let url: URL;
  try {
    url = new URL(clientId);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hash !== '' || url.username !== '' || url.password !== '') return null;
  if (url.pathname === '/' || url.port !== '') return null;
  const host = url.hostname.toLowerCase();
  return hosts.some((h) => host === h || host.endsWith(`.${h}`)) ? url : null;
}

/** A document's own fields, checked: its client_id must be the URL it came from. */
export function readDocument(clientId: string, body: unknown): ClientDocument | null {
  if (typeof body !== 'object' || body === null) return null;
  const d = body as Record<string, unknown>;
  if (d['client_id'] !== clientId) return null;
  const uris = d['redirect_uris'];
  if (!Array.isArray(uris) || uris.length === 0 || !uris.every((u) => typeof u === 'string')) return null;
  const method = d['token_endpoint_auth_method'];
  if (method !== undefined && method !== 'none') return null;
  const name =
    typeof d['client_name'] === 'string' && d['client_name'].trim() !== '' ? d['client_name'].trim() : null;
  return { clientId, clientName: (name ?? new URL(clientId).hostname).slice(0, 80), redirectUris: uris };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Whether `redirect` is one the document lists: exactly, or for a loopback http redirect on any port (RFC 8252 §7.3),
 * as native apps like Claude Code pick a free port.
 */
export function redirectAllowed(doc: ClientDocument, redirect: string): boolean {
  if (doc.redirectUris.includes(redirect)) return true;
  let given: URL;
  try {
    given = new URL(redirect);
  } catch {
    return false;
  }
  if (given.protocol !== 'http:' || !LOOPBACK.has(given.hostname) || given.hash !== '') return false;
  return doc.redirectUris.some((u) => {
    try {
      const listed = new URL(u);
      return (
        listed.protocol === 'http:' &&
        listed.hostname === given.hostname &&
        listed.pathname === given.pathname &&
        listed.search === given.search
      );
    } catch {
      return false;
    }
  });
}

/** Fetches with a 5-second timeout, no redirects, at most 64 kB of JSON. */
export const fetchDocumentOverHttp: FetchDocument = async (url) => {
  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: { accept: 'application/json' },
  });
  if (!res.ok) return null;
  const text = await res.text();
  if (text.length > 65_536) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
};

/** Client documents, cached for an hour (also a failure, for a minute, so a bad client can't make us fetch hard). */
export function clientDirectory(hosts: readonly string[], fetchDocument: FetchDocument, now: () => number) {
  const cache = new Map<string, { doc: ClientDocument | null; until: number }>();
  return async (clientId: string): Promise<ClientDocument | null> => {
    if (!clientUrl(clientId, hosts)) return null;
    const hit = cache.get(clientId);
    if (hit && hit.until > now()) return hit.doc;
    let doc: ClientDocument | null;
    try {
      doc = readDocument(clientId, await fetchDocument(clientId));
    } catch {
      doc = null;
    }
    cache.set(clientId, { doc, until: now() + (doc ? 3600_000 : 60_000) });
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
    return doc;
  };
}
