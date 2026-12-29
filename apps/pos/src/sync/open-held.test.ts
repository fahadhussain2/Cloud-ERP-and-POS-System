import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TokenSource } from '../device/session';
import { OfflineError, type Api } from '../net/api';
import { askToOpen } from './open-held';

// Asking the server for a held bill (W2-71, D-180, sync spec §6.2): its answer within 5 seconds, else nothing, and the
// counter goes on as without the internet.

const tokens = () => {
  const t = { invalidated: 0, get: () => Promise.resolve('tok'), invalidate: () => void t.invalidated++ };
  return t satisfies TokenSource;
};
const BODY = { userId: 'u1', openingId: 'o1', approvedBy: null, warned: false };
const YES = { ok: true, takesOver: null, held: { id: 'h1' } };
const NO = { ok: false, problem: 'open_elsewhere', held: { id: 'h1' } };

afterEach(() => vi.useRealTimers());

describe('asking the server for a held bill', () => {
  it('sends who opens it with the device token, and gives the yes or the no', async () => {
    const api = vi.fn<Api>(() => Promise.resolve({ status: 200, body: YES }));
    expect(await askToOpen({ api, tokens: tokens() }, 'h1', BODY)).toEqual(YES);
    expect(api).toHaveBeenCalledWith('POST', '/api/sync/held/h1/open', { token: 'tok', body: BODY });
    expect(
      await askToOpen(
        { api: () => Promise.resolve({ status: 200, body: NO }), tokens: tokens() },
        'h1',
        BODY,
      ),
    ).toEqual(NO);
  });

  it('is nothing offline, for a bill the server has not got yet, a refusal or a bad answer', async () => {
    const ask = (api: Api) => askToOpen({ api, tokens: tokens() }, 'h1', BODY);
    expect(await ask(() => Promise.reject(new OfflineError()))).toBeNull();
    for (const res of [
      { status: 404, body: { error: 'not_found' } },
      { status: 409, body: null },
      { status: 200, body: { ok: true } },
      { status: 200, body: { ok: false, held: {} } },
      { status: 200, body: null },
    ])
      expect(await ask(() => Promise.resolve(res)), JSON.stringify(res)).toBeNull();
  });

  it('asks once more with a new token when the old one has expired', async () => {
    const t = tokens();
    const api = vi
      .fn<Api>()
      .mockResolvedValueOnce({ status: 401, body: null })
      .mockResolvedValue({ status: 200, body: YES });
    expect(await askToOpen({ api, tokens: t }, 'h1', BODY)).toEqual(YES);
    expect([api.mock.calls.length, t.invalidated]).toEqual([2, 1]);
  });

  it('is nothing when the server does not answer in 5 seconds', async () => {
    vi.useFakeTimers();
    const pending = askToOpen({ api: () => new Promise(() => undefined), tokens: tokens() }, 'h1', BODY);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await pending).toBeNull();
  });
});
