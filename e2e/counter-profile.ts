import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The browser profile of the run's one counter. Playwright starts a new worker after every failed flow, so a profile
// kept by the worker went with it: the later flows met a counter that was not set up, and one failure showed as ten
// (29 Dec). It is made before the first flow, opened by each worker in turn, and deleted after the last flow.

const PLACE = 'E2E_COUNTER_PROFILE';

/** Where the run's counter is. The workers get it from the main process's environment. */
export const counterProfile = () => {
  const dir = process.env[PLACE];
  if (dir === undefined) throw new Error(`${PLACE} is not set: the global setup did not run`);
  return dir;
};

/** Playwright's global setup, new for each run; what it returns runs after the last flow. */
export default async function makeCounterProfile() {
  const dir = await mkdtemp(join(tmpdir(), 'erp-e2e-'));
  process.env[PLACE] = dir;
  // Windows lets go of a closed browser's files a moment later.
  return () => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
