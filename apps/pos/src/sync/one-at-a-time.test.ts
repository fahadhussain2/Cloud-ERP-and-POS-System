import { describe, expect, it } from 'vitest';

import { oneAtATime } from './one-at-a-time';

// Push and pull take turns (bug, 2026-12-17). The server's nudge came while a push was still being answered, so its
// pull began before the push was acknowledged: it brought the balances with the push in them while the documents
// still counted as unsynced, and the desk took a fitter's payment off twice for a moment ("Owes the shop" flashed).
// A pull that runs either wholly before a push or wholly after its acknowledgement can't do that.

const tick = () => new Promise((r) => setTimeout(r, 0));

function step(name: string, log: string[]) {
  let finish: () => void = () => undefined;
  const run = () =>
    new Promise<string>((resolve) => {
      log.push(`${name} start`);
      finish = () => {
        log.push(`${name} end`);
        resolve(name);
      };
    });
  return { run, finish: () => finish() };
}

describe('oneAtATime', () => {
  it('starts a second run only once the first has ended, in the order asked', async () => {
    const log: string[] = [];
    const turn = oneAtATime();
    const push = step('push', log);
    const pull = step('pull', log);
    const pushed = turn(push.run);
    const pulled = turn(pull.run);
    await tick();
    expect(log).toEqual(['push start']);
    push.finish();
    expect(await pushed).toBe('push');
    await tick();
    expect(log).toEqual(['push start', 'push end', 'pull start']);
    pull.finish();
    expect(await pulled).toBe('pull');
  });

  it('lets the next run go after one fails, and the failure reaches its caller', async () => {
    const turn = oneAtATime();
    const failed = turn(() => Promise.reject(new Error('offline')));
    const next = turn(() => Promise.resolve('pulled'));
    await expect(failed).rejects.toThrow('offline');
    expect(await next).toBe('pulled');
  });

  it('runs at once when nothing else is running', async () => {
    const log: string[] = [];
    const turn = oneAtATime();
    const pull = step('pull', log);
    const pulled = turn(pull.run);
    await tick();
    expect(log).toEqual(['pull start']);
    pull.finish();
    expect(await pulled).toBe('pull');
  });
});
