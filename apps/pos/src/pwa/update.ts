// App updates (POS spec §8, D-089, D-173): the service worker downloads a new version in the background. The browser
// looks for one only as a page loads, and a counter's page stays open for days, so the counter looks by itself. The new
// version loads only when nobody is unlocked: a sale, a return or a drawer count is never interrupted.

const LOOK_EVERY_MS = 60 * 60_000;
/** The connection may come and go, and people lock often: these ask at most this often. */
const LOOK_AGAIN_AFTER_MS = 5 * 60_000;
const CHECK_EVERY_MS = 5_000;
/** Somebody at the staff list, about to type their PIN, isn't interrupted either. */
const LEFT_ALONE_MS = 30_000;

export function keepUpdated(opts: {
  registration: ServiceWorkerRegistration;
  /** Nobody can be in the middle of something (unattended.ts). */
  unattended: () => boolean;
  /** Loads the page again, now from the new version. */
  reload: () => void;
}): () => void {
  const { registration } = opts;
  // Times by the page's own clock: a PC whose date is set back would otherwise stop looking.
  let lookedAt = -Infinity;
  // A page nobody has touched yet has no one to wait for.
  let touchedAt = -Infinity;
  /** The new version has taken over; this page still runs the old one. */
  let takenOver = false;
  // The staff list coming up at the start is no lock: the browser has just looked, as the page loaded.
  let wasUnattended = true;

  const look = () => {
    if (performance.now() - lookedAt < LOOK_AGAIN_AFTER_MS) return;
    lookedAt = performance.now();
    // Offline, or the server restarting: the next look finds it.
    registration.update().catch(() => undefined);
  };

  const watch = (next: ServiceWorker | null) =>
    next?.addEventListener('statechange', () => {
      if (next.state === 'activated') takenOver = true;
    });
  // The first version a new PC downloads replaces nothing. On that page, the next one takes over without waiting.
  const found = () => {
    if (registration.active) watch(registration.installing);
  };
  found();
  watch(registration.waiting);

  const check = () => {
    const unattended = opts.unattended();
    if (unattended && !wasUnattended) look();
    wasUnattended = unattended;
    if (!unattended || performance.now() - touchedAt < LEFT_ALONE_MS) return;
    if (takenOver) {
      stop();
      opts.reload();
    } else registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
  };

  const touched = () => (touchedAt = performance.now());
  const timers = [setInterval(look, LOOK_EVERY_MS), setInterval(check, CHECK_EVERY_MS)];
  registration.addEventListener('updatefound', found);
  window.addEventListener('online', look);
  window.addEventListener('keydown', touched);
  window.addEventListener('pointerdown', touched);
  const stop = () => {
    timers.forEach(clearInterval);
    registration.removeEventListener('updatefound', found);
    window.removeEventListener('online', look);
    window.removeEventListener('keydown', touched);
    window.removeEventListener('pointerdown', touched);
  };
  return stop;
}
