import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Api, ApiResponse } from '../api';
import { LOAD_MIN_MS, LOAD_WAIT_MS, useLoad, useShown, type Load } from './load';

// Loading (W2-44 plan, D-153): one hook for every load. Nothing grey for the first 250 ms, so a quick answer just
// appears; once shown, the grey stays at least 300 ms, so it never blinks; loading again keeps the last answer; the
// newest request wins; a failure, a dropped connection included, ends in a failure the screen can retry.

/** An API whose answers the test gives, one call at a time. */
function deferredApi() {
  const calls: { path: string; answer: (r: ApiResponse) => void; drop: () => void }[] = [];
  const api: Api = (_method, path) =>
    new Promise<ApiResponse>((resolve, reject) => {
      calls.push({ path, answer: resolve, drop: () => reject(new TypeError('Failed to fetch')) });
    });
  return { api, calls };
}

/** Moves the clock on, letting any answer given meanwhile settle. */
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const settle = (f: () => void) =>
  act(async () => {
    f();
    await Promise.resolve();
  });

function loader(api: Api, first: string | null, version = 0) {
  const seen: boolean[] = [];
  const hook = renderHook(
    ({ url, v }: { url: string | null; v: number }) => {
      const load = useLoad<string>(api, url, v);
      seen.push(load.shown);
      return load;
    },
    { initialProps: { url: first, v: version } },
  );
  return { ...hook, seen, now: (): Load<string> => hook.result.current };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the timing', () => {
  it('waits 250 ms and keeps the grey at least 300 ms', () => {
    expect(LOAD_WAIT_MS).toBe(250);
    expect(LOAD_MIN_MS).toBe(300);
  });

  it('a quick answer (100 ms) never shows the grey', async () => {
    const { api, calls } = deferredApi();
    const l = loader(api, '/a');
    expect(l.now()).toMatchObject({ data: null, loading: true, shown: false, stale: false, failure: null });
    await wait(100);
    await settle(() => calls[0]!.answer({ status: 200, body: 'A' }));
    expect(l.now()).toMatchObject({ data: 'A', loading: false, shown: false });
    await wait(1000);
    expect(l.seen).not.toContain(true);
  });

  it('an answer at 300 ms: grey from 250 ms, the answer held until 550 ms', async () => {
    const { api, calls } = deferredApi();
    const l = loader(api, '/a');
    await wait(249);
    expect(l.now().shown).toBe(false);
    await wait(1);
    expect(l.now().shown).toBe(true);
    await wait(50);
    await settle(() => calls[0]!.answer({ status: 200, body: 'A' }));
    expect(l.now()).toMatchObject({ data: null, shown: true, loading: true });
    await wait(249);
    expect(l.now()).toMatchObject({ data: null, shown: true });
    await wait(1);
    expect(l.now()).toMatchObject({ data: 'A', shown: false, loading: false });
  });

  it('a slow answer (1.5 s): grey from 250 ms until the answer', async () => {
    const { api, calls } = deferredApi();
    const l = loader(api, '/a');
    await wait(1500);
    expect(l.now().shown).toBe(true);
    await settle(() => calls[0]!.answer({ status: 200, body: 'A' }));
    expect(l.now()).toMatchObject({ data: 'A', shown: false });
  });

  it('useShown: true once the flag has held 250 ms, false as soon as it drops', async () => {
    const hook = renderHook(({ on }: { on: boolean }) => useShown(on), { initialProps: { on: true } });
    await wait(249);
    expect(hook.result.current).toBe(false);
    await wait(1);
    expect(hook.result.current).toBe(true);
    hook.rerender({ on: false });
    expect(hook.result.current).toBe(false);
  });
});

describe('loading again', () => {
  it('keeps the last answer, marked stale, and dims only after 250 ms', async () => {
    const { api, calls } = deferredApi();
    const l = loader(api, '/a');
    await settle(() => calls[0]!.answer({ status: 200, body: 'A' }));
    l.rerender({ url: '/b', v: 0 });
    expect(calls[1]!.path).toBe('/b');
    expect(l.now()).toMatchObject({ data: 'A', stale: true, loading: true, shown: false });
    await wait(250);
    expect(l.now()).toMatchObject({ data: 'A', stale: true, shown: true });
    await wait(150);
    await settle(() => calls[1]!.answer({ status: 200, body: 'B' }));
    expect(l.now()).toMatchObject({ data: 'A', shown: true });
    await wait(150);
    expect(l.now()).toMatchObject({ data: 'B', stale: false, shown: false, loading: false });
  });

  it('asks again when the version changes, for the same address', async () => {
    const { api, calls } = deferredApi();
    const l = loader(api, '/a');
    await settle(() => calls[0]!.answer({ status: 200, body: 'A' }));
    l.rerender({ url: '/a', v: 1 });
    expect(calls.map((c) => c.path)).toEqual(['/a', '/a']);
    expect(l.now()).toMatchObject({ data: 'A', stale: true });
  });

  it('the newest request wins: a late answer to an older one is dropped', async () => {
    const { api, calls } = deferredApi();
    const l = loader(api, '/a');
    l.rerender({ url: '/b', v: 0 });
    await settle(() => calls[1]!.answer({ status: 200, body: 'B' }));
    await settle(() => calls[0]!.answer({ status: 200, body: 'A' }));
    expect(l.now().data).toBe('B');
  });

  it('no address: nothing asked, nothing loading, no data', async () => {
    const { api, calls } = deferredApi();
    const l = loader(api, '/a');
    await settle(() => calls[0]!.answer({ status: 200, body: 'A' }));
    l.rerender({ url: null, v: 0 });
    expect(l.now()).toMatchObject({ data: null, loading: false, shown: false, stale: false, failure: null });
    expect(calls).toHaveLength(1);
  });
});

describe('a failed load', () => {
  it('a server error ends in a failure with its status and words, and no data', async () => {
    const { api, calls } = deferredApi();
    const l = loader(api, '/a');
    await settle(() => calls[0]!.answer({ status: 500, body: { error: 'internal' } }));
    expect(l.now()).toMatchObject({
      data: null,
      loading: false,
      failure: { status: 500, error: 'internal' },
    });
  });

  it('a dropped connection is a failure too (status 0), not endless loading', async () => {
    const { api, calls } = deferredApi();
    const l = loader(api, '/a');
    await settle(() => calls[0]!.drop());
    expect(l.now()).toMatchObject({ data: null, loading: false, failure: { status: 0, error: null } });
  });

  it('loading again that fails drops the old rows: they no longer match the filters', async () => {
    const { api, calls } = deferredApi();
    const l = loader(api, '/a');
    await settle(() => calls[0]!.answer({ status: 200, body: 'A' }));
    l.rerender({ url: '/b', v: 0 });
    await settle(() => calls[1]!.answer({ status: 503, body: null }));
    expect(l.now()).toMatchObject({ data: null, stale: false, failure: { status: 503, error: null } });
  });

  it('retry asks again for the same address, clearing the failure while it waits', async () => {
    const { api, calls } = deferredApi();
    const l = loader(api, '/a');
    await settle(() => calls[0]!.drop());
    act(() => l.now().retry());
    expect(calls.map((c) => c.path)).toEqual(['/a', '/a']);
    expect(l.now()).toMatchObject({ failure: null, loading: true });
    await settle(() => calls[1]!.answer({ status: 200, body: 'A' }));
    expect(l.now()).toMatchObject({ data: 'A', failure: null, loading: false });
  });
});
