import type { OpenHeldRequest, OpenHeldResponse } from '@erp/contracts';

import type { TokenSource } from '../device/session';
import type { Api } from '../net/api';

// Asks the server for a held bill (W2-71, D-180, sync spec §6.2): it lets one counter have it at a time. At most 5
// seconds; no answer (offline, too late, a refusal), or a bill the server doesn't have yet, is null, and the counter
// goes on as without the internet: it opens only what it held itself.

const TIMEOUT_MS = 5000;

/** The answer looks like one: the rest is the server's own contract. */
const isAnswer = (body: unknown): body is OpenHeldResponse => {
  const b = body as { ok?: unknown; problem?: unknown; held?: unknown } | null;
  return (
    typeof b === 'object' &&
    b !== null &&
    typeof b.held === 'object' &&
    b.held !== null &&
    (b.ok === true || (b.ok === false && typeof b.problem === 'string'))
  );
};

export async function askToOpen(
  deps: { api: Api; tokens: TokenSource },
  heldBillId: string,
  body: OpenHeldRequest,
  timeoutMs = TIMEOUT_MS,
): Promise<OpenHeldResponse | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  const once = async () =>
    deps.api('POST', `/api/sync/held/${encodeURIComponent(heldBillId)}/open`, {
      token: await deps.tokens.get(),
      body,
    });
  const ask = (async (): Promise<OpenHeldResponse | null> => {
    try {
      let res = await once();
      if (res.status === 401) {
        // The token expired, or the server started again: one new token, then give up.
        deps.tokens.invalidate();
        res = await once();
      }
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
