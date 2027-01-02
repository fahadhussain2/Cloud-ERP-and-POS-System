import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';

import type { Counter } from '../counter';
import type { FindBillAsk, FoundBills } from '../db/find-bill';
import { FIND_BILL_PAGE } from '../search/bill-query';

/** What the counter found last: every bill by its id, and the rows read so far. */
export interface BillsFound extends FoundBills {
  /** What they were found for. */
  ask: FindBillAsk;
  /** How many of `ids` were read. */
  read: number;
}

/**
 * Find bill's list (W2-76, D-185): asked for anew whenever `ask` is another one, and read on by `more`, a page at a time.
 * `onFound` hears each answer that is still wanted, with the items that came with it (W2-77); `onLeave` that what was
 * asked for is not, or that the screen closes.
 */
export function useFoundBills(
  counter: Pick<Counter, 'findBillList' | 'findBillRows'>,
  ask: FindBillAsk,
  split: string,
  { onFound, onLeave }: { onFound: (found: BillsFound) => void; onLeave: () => void },
): { found: BillsFound | null; more: () => void } {
  const [found, setFound] = useState<BillsFound | null>(null);
  const latest = useRef<FindBillAsk | null>(null);
  const answered = useEffectEvent(onFound);
  const left = useEffectEvent(onLeave);

  useEffect(() => {
    latest.current = ask;
    void counter.findBillList(ask, split).then((answer) => {
      if (latest.current !== ask) return;
      const now = { ...answer, ask, read: Math.min(answer.ids.length, FIND_BILL_PAGE) };
      setFound(now);
      answered(now);
    });
    return () => left();
  }, [counter, ask, split]);

  /**
   * The list a page is being read for, or was: the longer list is drawn later, and until then the old one could ask for
   * the same page again. Only a page that could not be read is asked for again.
   */
  const reading = useRef<BillsFound | null>(null);
  const more = useCallback(() => {
    if (found === null || found.read >= found.ids.length || reading.current === found) return;
    reading.current = found;
    const ids = found.ids.slice(found.read, found.read + FIND_BILL_PAGE);
    void counter.findBillRows(ids, found.ask.item).then(
      (rows) => {
        // Only onto the list they were read for: another one may have taken its place.
        setFound((now) =>
          now === found ? { ...now, rows: [...now.rows, ...rows], read: now.read + ids.length } : now,
        );
      },
      (error: unknown) => {
        if (reading.current === found) reading.current = null;
        throw error;
      },
    );
  }, [counter, found]);

  return { found, more };
}
