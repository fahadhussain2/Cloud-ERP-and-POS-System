import { useEffect, useId, useState } from 'react';

import type { Note } from '../popup/parts';
import { goTo } from '../screens/paying';

/**
 * The fields of a pop-up that is one screen, in their order (W2-66 part D). Enter goes on to the first one still open
 * without a word; on that field itself, or on the main button, it says what is missing beside the field's label.
 */
export function useFields<F extends string>(order: readonly F[]) {
  const uid = useId();
  const [wrong, setWrong] = useState<{ field: F; text: string } | null>(null);
  /** A field the next render brings: it gets the keys once it is there. A new object each time, so each asks once. */
  const [next, setNext] = useState<{ field: F } | null>(null);
  const id = (field: F) => `${uid}-${field}`;
  useEffect(() => {
    if (next !== null) goTo(`${uid}-${next.field}`);
  }, [next, uid]);
  /** Where the keys are, or null outside the fields. */
  const at = () => order.find((f) => id(f) === document.activeElement?.id) ?? null;
  const say = (field: F, text: string): boolean => {
    if (document.getElementById(id(field)) === null) return false;
    setWrong({ field, text });
    goTo(id(field));
    return true;
  };
  return {
    id,
    at,
    go: (field: F) => goTo(id(field)),
    goAfterRender: (field: F) => setNext({ field }),
    noteOf: (field: F): Note | null => (wrong?.field === field ? { text: wrong.text } : null),
    clear: () => setWrong(null),
    /** What is wrong with a field; false when the field isn't on the screen. */
    say,
    /** On to a field that is still open. */
    goOn: (field: F, missing: string) => {
      const here = at();
      if (here === null || order.indexOf(here) >= order.indexOf(field)) return void say(field, missing);
      setWrong(null);
      goTo(id(field));
    },
  };
}
