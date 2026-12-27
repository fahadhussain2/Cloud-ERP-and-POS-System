// What may be tried as a PIN on the lock screen (W2-67). Typing works anywhere there, so a barcode scanned by mistake can
// pick a person by its first digits, and the rest of it must not use up one of their 5 tries.

export const isPinText = (text: string): boolean => /^\d{4,6}$/.test(text);

/** Keys closer together than a person types (ms), as in the bill's boxes. */
const SCAN_MS = 50;

/** Keys that came one right after another. */
export interface Run {
  keys: number;
  at: number;
}

export const nextRun = (run: Run | null, at: number): Run => ({
  keys: run !== null && at - run.at < SCAN_MS ? run.keys + 1 : 1,
  at,
});

/** Whether the Enter at `at` ends a scan: at least four keys in one run, and Enter in the same. */
export const wasScanned = (run: Run | null, at: number): boolean =>
  run !== null && run.keys >= 4 && at - run.at < SCAN_MS;
