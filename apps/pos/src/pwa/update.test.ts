import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { keepUpdated } from './update';

// W2-65 (D-173, POS spec §8): an open counter looks for a new version by itself, and loads it only when nobody is
// unlocked and nobody has touched the counter for half a minute.

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

class FakeWorker extends EventTarget {
  readonly postMessage = vi.fn();
  constructor(public state: ServiceWorkerState) {
    super();
  }
  becomes(state: ServiceWorkerState) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

class FakeRegistration extends EventTarget {
  active: FakeWorker | null = new FakeWorker('activated');
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  readonly update = vi.fn(() => Promise.resolve());
  /** The browser finds a new version: it downloads, then waits while a page still runs the old one. */
  finds(): FakeWorker {
    const next = new FakeWorker('installing');
    this.installing = next;
    this.dispatchEvent(new Event('updatefound'));
    return next;
  }
  downloaded(next: FakeWorker) {
    this.installing = null;
    this.waiting = next;
    next.becomes('installed');
  }
  takesOver(next: FakeWorker) {
    this.installing = null;
    this.waiting = null;
    this.active = next;
    next.becomes('activated');
  }
}

describe('a new version of the counter', () => {
  let registration: FakeRegistration;
  let unattended: boolean;
  let stop: () => void;
  const reload = vi.fn();
  const start = () => {
    stop = keepUpdated({
      registration: registration as unknown as ServiceWorkerRegistration,
      unattended: () => unattended,
      reload,
    });
  };
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const pressKey = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
  /** A new version downloaded and waiting. */
  const waiting = () => {
    const next = registration.finds();
    registration.downloaded(next);
    return next;
  };
  const told = (w: FakeWorker) => w.postMessage.mock.calls.length > 0;

  beforeEach(() => {
    vi.useFakeTimers();
    reload.mockClear();
    registration = new FakeRegistration();
    unattended = true;
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  describe('is looked for', () => {
    it('every hour', async () => {
      start();
      await pass(59 * MINUTE);
      expect(registration.update).not.toHaveBeenCalled();
      await pass(2 * MINUTE);
      expect(registration.update).toHaveBeenCalledTimes(1);
      await pass(3 * 60 * MINUTE);
      expect(registration.update).toHaveBeenCalledTimes(4);
    });

    it('when the connection comes back and when the counter locks, at most every 5 minutes', async () => {
      unattended = false;
      start();
      window.dispatchEvent(new Event('online'));
      expect(registration.update).toHaveBeenCalledTimes(1);
      window.dispatchEvent(new Event('online'));
      unattended = true;
      await pass(10 * SECOND);
      expect(registration.update).toHaveBeenCalledTimes(1);

      unattended = false;
      await pass(5 * MINUTE);
      expect(registration.update).toHaveBeenCalledTimes(1);
      unattended = true;
      await pass(10 * SECOND);
      expect(registration.update).toHaveBeenCalledTimes(2);
    });

    it('again after a look that failed, without an error', async () => {
      registration.update.mockRejectedValueOnce(new TypeError('Failed to update a ServiceWorker'));
      start();
      await pass(61 * MINUTE);
      await pass(60 * MINUTE);
      expect(registration.update).toHaveBeenCalledTimes(2);
      expect(reload).not.toHaveBeenCalled();
    });
  });

  describe('is loaded', () => {
    it('at once on a page nobody has touched', async () => {
      start();
      const next = waiting();
      await pass(6 * SECOND);
      expect(next.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
      expect(reload).not.toHaveBeenCalled();
      registration.takesOver(next);
      await pass(6 * SECOND);
      expect(reload).toHaveBeenCalledTimes(1);
      await pass(10 * MINUTE);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('when it was already waiting as the page opened', async () => {
      const next = new FakeWorker('installed');
      registration.waiting = next;
      start();
      await pass(6 * SECOND);
      expect(told(next)).toBe(true);
      registration.takesOver(next);
      await pass(6 * SECOND);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('not while someone is unlocked, and only half a minute after the last key', async () => {
      unattended = false;
      start();
      const next = waiting();
      await pass(30 * MINUTE);
      expect(told(next)).toBe(false);
      pressKey();
      unattended = true;
      await pass(25 * SECOND);
      expect(told(next)).toBe(false);
      // Somebody starts typing their PIN.
      pressKey();
      await pass(25 * SECOND);
      expect(told(next)).toBe(false);
      await pass(10 * SECOND);
      expect(told(next)).toBe(true);
    });

    it('on a counter that was just set up, where the browser lets it take over by itself', async () => {
      start();
      registration.takesOver(registration.finds());
      await pass(6 * SECOND);
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('by each window in its own time: another one’s turn never reloads a counter in use', async () => {
      unattended = false;
      start();
      registration.takesOver(waiting());
      await pass(10 * MINUTE);
      expect(reload).not.toHaveBeenCalled();
      unattended = true;
      await pass(6 * SECOND);
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });

  it('the first version a new PC downloads is no new version: nothing reloads', async () => {
    registration.active = null;
    start();
    registration.takesOver(registration.finds());
    await pass(10 * MINUTE);
    expect(reload).not.toHaveBeenCalled();
  });
});
