import type { CounterBillView } from '@erp/contracts';
import { describe, expect, it, vi } from 'vitest';

import type { TokenSource } from '../device/session';
import { OfflineError, type Api } from '../net/api';
import { fetchBill } from './find-bill';

// Find bill's read of another counter's whole bill (W2-49 part B, D-158, sync spec §6.3): the server's answer within
// 5 seconds, else nothing, and the counter shows the summary it keeps.

const tokens = () => {
  const t = { invalidated: 0, get: () => Promise.resolve('tok'), invalidate: () => void t.invalidated++ };
  return t satisfies TokenSource;
};
const VIEW = {
  bill: { id: 'b1', number: 'C02-S000412' },
  lines: [],
  payments: [],
  copies: 2,
} as unknown as CounterBillView;

describe("reading another counter's bill from the server", () => {
  it('asks for the bill by number with the device token, and gives the answer', async () => {
    const api = vi.fn<Api>(() => Promise.resolve({ status: 200, body: VIEW }));
    expect(await fetchBill({ api, tokens: tokens() }, 'C02-S000412')).toEqual(VIEW);
    expect(api).toHaveBeenCalledWith('GET', '/api/sync/bills/C02-S000412', { token: 'tok' });
  });

  it('is nothing offline, for a bill the server has not, a refusal or a bad answer', async () => {
    const t = tokens();
    const ask = (api: Api) => fetchBill({ api, tokens: t }, 'C02-S000412');
    expect(await ask(() => Promise.reject(new OfflineError()))).toBeNull();
    expect(await ask(() => Promise.resolve({ status: 404, body: { error: 'not_found' } }))).toBeNull();
    expect(await ask(() => Promise.resolve({ status: 200, body: { nothing: true } }))).toBeNull();
    expect(await ask(() => Promise.resolve({ status: 401, body: null }))).toBeNull();
    expect(t.invalidated).toBe(1);
  });

  it('is nothing when the server does not answer in 5 seconds', async () => {
    vi.useFakeTimers();
    try {
      const pending = fetchBill({ api: () => new Promise(() => undefined), tokens: tokens() }, 'C02-S000412');
      await vi.advanceTimersByTimeAsync(5000);
      expect(await pending).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
