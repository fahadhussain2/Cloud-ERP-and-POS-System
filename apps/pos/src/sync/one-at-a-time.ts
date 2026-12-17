// Push and pull take turns (bug, 2026-12-17). A pull that overlaps a push can bring the server's balances with the
// push in them while its documents still count as unsynced here (they count until a complete pull that began after
// their acknowledgement, POS spec §15): the desk took a fitter's payment off twice for a moment. With turns, a pull
// runs wholly before a push (its documents still in the outbox, the balances without them) or wholly after its
// acknowledgement (synced, and in the balances once). Each request has a time limit (`httpApi`), so a hung one can't
// hold the other for long; selling never waits, as documents are saved before either runs (POS spec §12).

/** Runs one job at a time, in the order asked; a failed job lets the next go and fails for its own caller. */
export function oneAtATime(): <T>(job: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>) => {
    const run = last.then(job, job);
    last = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}
