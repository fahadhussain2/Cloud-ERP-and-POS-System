import type { CounterBillView } from '@erp/contracts';

import type { TokenSource } from '../device/session';
import type { Api } from '../net/api';

// Find bill's read of another counter's whole bill (W2-49 part B, D-158, sync spec §6.3): the server's Bill details
// without cost, for a bill of this counter's branch. Asked online for at most 5 seconds; anything else (offline, no
// answer in time, a refusal, a bill the server hasn't got) is null, and the counter shows the summary it keeps.

const TIMEOUT_MS = 5000;

/** The server's answer looks like a bill: the rest is the server's own contract. */
const isView = (body: unknown): body is CounterBillView => {
  const b = body as Partial<CounterBillView> | null;
  return (
    typeof b === 'object' &&
    b !== null &&
    typeof b.bill?.number === 'string' &&
    Array.isArray(b.lines) &&
    Array.isArray(b.payments) &&
    typeof b.copies === 'number'
  );
};

export async function fetchBill(
  deps: { api: Api; tokens: TokenSource },
  number: string,
  timeoutMs = TIMEOUT_MS,
): Promise<CounterBillView | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  const ask = (async (): Promise<CounterBillView | null> => {
    try {
      const res = await deps.api('GET', `/api/sync/bills/${encodeURIComponent(number)}`, {
        token: await deps.tokens.get(),
      });
      if (res.status === 401) deps.tokens.invalidate();
      return res.status === 200 && isView(res.body) ? res.body : null;
    } catch {
      return null;
    }
  })();
  try {
    return await Promise.race([ask, late]);
  } finally {
    clearTimeout(timer);
  }
}
