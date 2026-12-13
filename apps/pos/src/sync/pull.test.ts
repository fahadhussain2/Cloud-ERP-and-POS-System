import { PULL_DATASETS, type PullResponse } from '@erp/contracts';
import { describe, expect, it } from 'vitest';

import { DeviceRefusedError } from '../device/session';
import { OfflineError, type Api } from '../net/api';
import { datasetsFor, pullAll, type PullDeps } from './pull';

// The counter's pull loop (sync spec §2, §4): page by page from the stored cursor, each page applied with its cursor;
// the last page of a complete pull says so (the first catalog load, W1-03).

// Every dataset but the cash desk's queue, which only a cash desk may pull (W1-10).
// A counter leaves out what only a cash desk pulls: the queue (W1-10) and what cash-out names (W1-11).
const DESK_ONLY = ['cash_queue', 'suppliers', 'supplier_balances', 'expense_categories', 'bank_accounts'];
const DATASETS = encodeURIComponent(PULL_DATASETS.filter((d) => !DESK_ONLY.includes(d)).join(','));

const page = (n: number, hasMore: boolean): PullResponse => ({
  changes: { users: [{ id: `u${n}` }] },
  cursor: `c${n}`,
  hasMore,
});

const setup = (replies: (() => Promise<{ status: number; body: unknown }>)[]) => {
  const applied: [PullResponse['changes'], string, boolean][] = [];
  const paths: string[] = [];
  const tokensUsed: (string | undefined)[] = [];
  let invalidated = 0;
  let token = 'T1';
  const api: Api = (_m, path, opts) => {
    paths.push(path);
    tokensUsed.push(opts?.token);
    return replies.shift()!();
  };
  const deps: PullDeps = {
    api,
    tokens: {
      get: () => Promise.resolve(token),
      invalidate: () => {
        invalidated++;
        token = 'T2';
      },
    },
    cursor: () => Promise.resolve(applied.at(-1)?.[1] ?? 'c0'),
    apply: (changes, cursor, done) => {
      applied.push([changes, cursor, done]);
      return Promise.resolve();
    },
  };
  return { deps, applied, paths, tokensUsed, invalidated: () => invalidated };
};
const ok = (body: unknown) => () => Promise.resolve({ status: 200, body });

describe('what a device pulls', () => {
  it("a desk pulls everything, and the fitters' balances (W2-39 part C); a counter never asks for them", () => {
    expect(datasetsFor('cash_desk')).toEqual([...PULL_DATASETS, 'fitter_balances']);
    expect(datasetsFor('counter')).not.toContain('fitter_balances');
    expect(datasetsFor('counter')).toContain('bill_labour');
  });

  it('every counter and desk pulls the cost prices once it stores them (W2-48 part B)', () => {
    expect(datasetsFor('counter')).toContain('item_cost_prices');
    expect(datasetsFor('cash_desk')).toContain('item_cost_prices');
  });
});

describe('pull', () => {
  it("pulls every counter's dataset, a full page at a time, from the stored cursor and applies each page with its cursor", async () => {
    const s = setup([ok(page(1, true)), ok(page(2, false))]);
    expect(await pullAll(s.deps)).toEqual({ ok: true, rows: 2 });
    expect(PULL_DATASETS).toEqual(
      expect.arrayContaining(['users', 'items', 'item_identifiers', 'item_prices', 'cash_queue']),
    );
    expect(decodeURIComponent(DATASETS)).not.toContain('cash_queue');
    expect(s.paths).toEqual([
      `/api/sync/pull?datasets=${DATASETS}&limit=1000&cursor=c0`,
      `/api/sync/pull?datasets=${DATASETS}&limit=1000&cursor=c1`,
    ]);
    expect(s.applied.map(([, c, done]) => [c, done])).toEqual([
      ['c1', false],
      ['c2', true],
    ]);
  });

  it('tells the screens after each page, so the staff list shows before a long first load ends', async () => {
    const s = setup([ok(page(1, true)), ok(page(2, false))]);
    let pages = 0;
    await pullAll({ ...s.deps, onPage: () => pages++ });
    expect(pages).toBe(2);
  });

  it('gets a new device token once when the old one is refused', async () => {
    const s = setup([() => Promise.resolve({ status: 401, body: {} }), ok(page(1, false))]);
    expect(await pullAll(s.deps)).toEqual({ ok: true, rows: 1 });
    expect(s.tokensUsed).toEqual(['T1', 'T2']);
    expect(s.invalidated()).toBe(1);
  });

  it('stops, applying nothing more, when offline, refused twice or the server fails', async () => {
    const offline = setup([() => Promise.reject(new OfflineError())]);
    expect(await pullAll(offline.deps)).toEqual({ ok: false, reason: 'offline' });
    const refused = setup([
      () => Promise.resolve({ status: 401, body: {} }),
      () => Promise.resolve({ status: 401, body: {} }),
    ]);
    expect(await pullAll(refused.deps)).toEqual({ ok: false, reason: 'refused' });
    const revoked = setup([
      () => Promise.reject(Object.assign(new DeviceRefusedError('challenge refused'), { revoked: true })),
    ]);
    expect(await pullAll(revoked.deps)).toEqual({ ok: false, reason: 'revoked' });
    const failing = setup([ok(page(1, true)), () => Promise.resolve({ status: 500, body: {} })]);
    expect(await pullAll(failing.deps)).toEqual({ ok: false, reason: 'server' });
    expect(failing.applied).toHaveLength(1);
  });
});
