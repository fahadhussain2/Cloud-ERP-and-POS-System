import { describe, expect, it } from 'vitest';

import { httpApi, OfflineError } from './api';

// The counter's HTTP client: the device token goes in the scheme the API reads (platform spec §2).

describe('httpApi', () => {
  it('sends the device token as "Authorization: Device <token>", and JSON bodies', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const api = httpApi((url, init) => {
      seen = { url: url as string, init: init! };
      return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
    });
    expect(await api('POST', '/api/sync/pin', { body: { a: 1 }, token: 'T.x' })).toEqual({
      status: 200,
      body: { ok: true },
    });
    expect(seen!.url).toBe('/api/sync/pin');
    expect(seen!.init.headers).toEqual({ authorization: 'Device T.x', 'content-type': 'application/json' });
    expect(seen!.init.body).toBe('{"a":1}');
  });

  it('turns a network failure into an OfflineError', async () => {
    const api = httpApi(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(api('GET', '/api/sync/pull')).rejects.toBeInstanceOf(OfflineError);
  });

  // A network that looks up but doesn't answer (weak Wi-Fi, the router up and the internet down) must not hold the
  // sync: with push and pull taking turns, a hung pull would keep bills from the server (2026-12-17).
  it('gives up as offline when no answer comes in time, and cancels the request', async () => {
    let signal: AbortSignal | undefined;
    const api = httpApi(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          signal = init?.signal ?? undefined;
          signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
      '',
      20,
    );
    await expect(api('GET', '/api/sync/pull')).rejects.toBeInstanceOf(OfflineError);
    expect(signal?.aborted).toBe(true);
  });

  it('has no time limit unless given one', async () => {
    let signal: AbortSignal | null | undefined = null;
    const api = httpApi((_url, init) => {
      signal = init?.signal;
      return Promise.resolve(new Response('{}', { status: 200 }));
    });
    await api('GET', '/api/sync/pull');
    expect(signal).toBeUndefined();
  });
});
