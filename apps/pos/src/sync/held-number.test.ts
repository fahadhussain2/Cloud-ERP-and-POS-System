import { afterEach, describe, expect, it, vi } from 'vitest';

import type { HeldAtNumber } from '../db/held';
import type { TokenSource } from '../device/session';
import { OfflineError, type Api } from '../net/api';
import { findHeldNumber } from './held-number';

// The number scanned from a pick list (W2-72, D-181, POS spec §17): this counter's own it finds itself, any other it asks
// the server for, at most 5 seconds.

const tokens = () => {
  const t = { invalidated: 0, get: () => Promise.resolve('tok'), invalidate: () => void t.invalidated++ };
  return t satisfies TokenSource;
};
const FOUND = { held: { id: 'h1', status: 'held' }, saleNumber: null };
const HELD = { status: 'held', held: { id: 'h1' } } as unknown as HeldAtNumber;

/** This counter is C03; `own` is what it knows about the number itself. */
const find = (
  number: string,
  api: Api,
  own: HeldAtNumber | null = null,
  { t = tokens(), stored = HELD }: { t?: TokenSource; stored?: HeldAtNumber | null } = {},
) => {
  const local = vi.fn((_: string, answer: unknown) => Promise.resolve(answer === null ? own : stored));
  return {
    local,
    found: findHeldNumber({ api, tokens: t, local, deviceCode: () => Promise.resolve('C03') }, number),
  };
};
const answers = (status: number, body: unknown) => vi.fn<Api>(() => Promise.resolve({ status, body }));
const offline: Api = () => Promise.reject(new OfflineError());

afterEach(() => vi.useRealTimers());

describe('the number scanned from a pick list', () => {
  it('that this counter knows is asked nobody', async () => {
    const api = answers(200, FOUND);
    expect(await find('C03-P000128', api, HELD).found).toEqual(HELD);
    const billed: HeldAtNumber = { status: 'billed', saleNumber: 'C03-S000412' };
    expect(await find('C03-P000128', api, billed).found).toEqual(billed);
    expect(await find('C03-P000128', api, { status: 'deleted' }).found).toEqual({ status: 'deleted' });
    expect(api).not.toHaveBeenCalled();
  });

  it('of another counter is asked for with the device token, and its bill is kept before it is told', async () => {
    const api = answers(200, FOUND);
    const { found, local } = find('C01-P000007', api);
    expect(await found).toEqual(HELD);
    expect(api).toHaveBeenCalledWith('GET', '/api/sync/held/by-number/C01-P000007', { token: 'tok' });
    expect(local).toHaveBeenLastCalledWith('C01-P000007', FOUND);
  });

  it('of its own bill that another counter billed asks for the bill’s number, and does without it offline', async () => {
    const billed: HeldAtNumber = { status: 'billed', saleNumber: null };
    const api = answers(200, { held: { id: 'h1', status: 'billed' }, saleNumber: 'C01-S000412' });
    const stored: HeldAtNumber = { status: 'billed', saleNumber: 'C01-S000412' };
    expect(await find('C03-P000128', api, billed, { stored }).found).toEqual(stored);
    expect(await find('C03-P000128', offline, billed).found).toEqual(billed);
  });

  it('that the server does not have is unknown', async () => {
    expect(await find('C01-P000007', answers(404, { error: 'not_found' })).found).toEqual({
      status: 'unknown',
    });
    // The server has it, and this version can't read the bill.
    expect(await find('C01-P000007', answers(200, FOUND), null, { stored: null }).found).toEqual({
      status: 'unknown',
    });
  });

  it('with no answer says which counter printed it; one of its own that it no longer has is unknown', async () => {
    const nothing = { status: 'no_answer', printedOn: 'C01' };
    expect(await find('C01-P000007', offline).found).toEqual(nothing);
    for (const [status, body] of [
      [200, null],
      [200, { held: null, saleNumber: null }],
      [200, { held: { id: 'h1' } }],
      [500, {}],
    ] as const)
      expect(await find('C01-P000007', answers(status, body)).found, JSON.stringify(body)).toEqual(nothing);
    expect(await find('C03-P000001', offline).found).toEqual({ status: 'unknown' });
  });

  it('asks once more with a new token when the old one has expired', async () => {
    const t = tokens();
    const api = vi
      .fn<Api>()
      .mockResolvedValueOnce({ status: 401, body: null })
      .mockResolvedValue({ status: 200, body: FOUND });
    expect(await find('C01-P000007', api, null, { t }).found).toEqual(HELD);
    expect([api.mock.calls.length, t.invalidated]).toEqual([2, 1]);
  });

  it('is told without an answer after 5 seconds', async () => {
    vi.useFakeTimers();
    const { found } = find('C01-P000007', () => new Promise(() => undefined));
    await vi.advanceTimersByTimeAsync(5000);
    expect(await found).toEqual({ status: 'no_answer', printedOn: 'C01' });
  });
});
