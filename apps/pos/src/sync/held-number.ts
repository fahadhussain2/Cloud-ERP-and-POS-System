import type { HeldByNumber } from '@erp/contracts';

import type { HeldAtNumber, ScannedHeld } from '../db/held';
import type { TokenSource } from '../device/session';
import type { Api } from '../net/api';

// The number scanned from a printed pick list (W2-72, D-181, POS spec §17, sync spec §6.2). This counter's own numbers it
// finds itself, with or without the internet; any other it asks the server for, at most 5 seconds. A counter may open
// another counter's bill only with the internet anyway.

const TIMEOUT_MS = 5000;

/** The answer looks like one: the rest is the server's own contract. */
const isAnswer = (body: unknown): body is HeldByNumber => {
  const b = body as { held?: unknown; saleNumber?: unknown } | null;
  return (
    typeof b === 'object' &&
    b !== null &&
    typeof b.held === 'object' &&
    b.held !== null &&
    (b.saleNumber === null || typeof b.saleNumber === 'string')
  );
};

/** What the server says: null when it gave no answer in time. */
async function askNumber(
  { api, tokens }: { api: Api; tokens: TokenSource },
  number: string,
  timeoutMs: number,
): Promise<HeldByNumber | 'not_found' | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  const once = async () =>
    api('GET', `/api/sync/held/by-number/${encodeURIComponent(number)}`, { token: await tokens.get() });
  const ask = (async () => {
    try {
      let res = await once();
      if (res.status === 401) {
        // The token expired, or the server started again: one new token, then give up.
        tokens.invalidate();
        res = await once();
      }
      if (res.status === 404) return 'not_found';
      return res.status === 200 && isAnswer(res.body) ? res.body : null;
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

export async function findHeldNumber(
  deps: {
    api: Api;
    tokens: TokenSource;
    /** What this counter's database says: by itself, or with the server's answer. */
    local: (number: string, answer: HeldByNumber | null) => Promise<HeldAtNumber | null>;
    deviceCode: () => Promise<string | null>;
  },
  number: string,
  timeoutMs = TIMEOUT_MS,
): Promise<ScannedHeld> {
  const own = await deps.local(number, null);
  // Billed on another counter: only the server knows the bill's number.
  if (own !== null && !(own.status === 'billed' && own.saleNumber === null)) return own;
  const answer = await askNumber(deps, number, timeoutMs);
  if (answer !== null && answer !== 'not_found')
    return (await deps.local(number, answer)) ?? own ?? { status: 'unknown' };
  if (own !== null) return own;
  const printedOn = number.split('-')[0]!;
  return answer === null && printedOn !== (await deps.deviceCode())
    ? { status: 'no_answer', printedOn }
    : { status: 'unknown' };
}
