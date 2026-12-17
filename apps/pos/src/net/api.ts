// The counter's calls to the API. A network failure is an OfflineError, so callers can tell "no internet" from a
// refusal; the status and JSON body of every answer go back as they are.

export class OfflineError extends Error {
  override name = 'OfflineError';
}

export interface ApiResponse {
  status: number;
  body: unknown;
}

export type Api = (
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  opts?: { body?: unknown; token?: string },
) => Promise<ApiResponse>;

/**
 * `timeoutMs`: with it, a call with no whole answer in time is cancelled and fails as offline. Push and pull take
 * turns, so a request hung on a network that looks up must not hold the other (2026-12-17); a push cancelled after the
 * server took it is safe to send again (sync spec, idempotent by document id).
 */
export const httpApi =
  (fetchFn: typeof fetch = fetch, base = '', timeoutMs?: number): Api =>
  async (method, path, opts = {}) => {
    const headers: Record<string, string> = {};
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    // The device token's scheme (platform spec §2).
    if (opts.token) headers['authorization'] = `Device ${opts.token}`;
    const abort = timeoutMs === undefined ? null : new AbortController();
    const timer = abort === null ? null : setTimeout(() => abort.abort(), timeoutMs);
    let res: Response;
    let text: string;
    try {
      res = await fetchFn(base + path, {
        method,
        headers,
        ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
        ...(abort === null ? {} : { signal: abort.signal }),
      });
      text = await res.text();
    } catch {
      throw new OfflineError('the API cannot be reached');
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { status: res.status, body };
  };
