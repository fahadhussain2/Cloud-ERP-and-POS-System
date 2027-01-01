import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FindBillAsk, FindBillRow } from '../db/find-bill';
import { useFoundBills } from './use-found-bills';

afterEach(cleanup);

const IDS = Array.from({ length: 250 }, (_, i) => `bill-${i}`);
const rowsOf = (ids: readonly string[]) => ids.map((id) => ({ id }) as FindBillRow);
const ASK = {} as FindBillAsk;
const on = { onFound: () => {}, onLeave: () => {} };

async function list(findBillRows: (ids: readonly string[]) => Promise<FindBillRow[]>) {
  const counter = {
    findBillList: () => Promise.resolve({ today: '2026-12-15', ids: IDS, rows: rowsOf(IDS.slice(0, 100)) }),
    findBillRows,
  };
  const { result } = renderHook(() => useFoundBills(counter, ASK, 'split', on));
  await waitFor(() => expect(result.current.found?.read).toBe(100));
  return result;
}

describe('Find bill: the next page (W2-76, D-185)', () => {
  it('is read once, also when it is asked for again before the page just read is drawn', async () => {
    const read = vi.fn((ids: readonly string[]) => Promise.resolve(rowsOf(ids)));
    const result = await list(read);
    // What an effect or a scroll of the last drawing still holds.
    const { more } = result.current;
    await act(async () => {
      more();
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.found?.read).toBe(200));
    act(() => more());
    expect(read).toHaveBeenCalledTimes(1);
    act(() => result.current.more());
    await waitFor(() => expect(result.current.found?.rows.map((r) => r.id)).toEqual(IDS));
    expect(read).toHaveBeenCalledTimes(2);
  });
});
