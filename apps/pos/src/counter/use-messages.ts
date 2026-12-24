import { useCallback, useEffect, useState } from 'react';

// What the last key came to, in the bottom bar (W2-59, D-169): it covers nothing and moves nothing.

export interface CounterMessage {
  tone: 'ok' | 'bad';
  text: string;
}

/** A green message goes by itself. */
const OK_MS = 4000;
/** A red one waits for the next key or click, but not for the rest of a scan or a key held down. */
const READ_MS = 800;

export function useMessages() {
  const [shown, setShown] = useState<CounterMessage | null>(null);

  useEffect(() => {
    if (shown === null) return;
    const gone = () => setShown((now) => (now === shown ? null : now));
    if (shown.tone === 'ok') {
      const timer = setTimeout(gone, OK_MS);
      return () => clearTimeout(timer);
    }
    const since = Date.now();
    const seen = () => {
      if (Date.now() - since > READ_MS) gone();
    };
    // Before the key does its work, so a message that key brings stays.
    window.addEventListener('keydown', seen, true);
    window.addEventListener('pointerdown', seen, true);
    return () => {
      window.removeEventListener('keydown', seen, true);
      window.removeEventListener('pointerdown', seen, true);
    };
  }, [shown]);

  const ok = useCallback((text: string) => setShown({ tone: 'ok', text }), []);
  /** What a key could not do; null once it has worked. A green message stays its time. */
  const bad = useCallback(
    (text: string | null) =>
      setShown((now) => (text !== null ? { tone: 'bad', text } : now?.tone === 'bad' ? null : now)),
    [],
  );
  return { shown, ok, bad };
}
