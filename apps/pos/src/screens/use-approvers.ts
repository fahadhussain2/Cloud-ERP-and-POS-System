import { useEffect, useRef, useState } from 'react';

import type { StaffUser } from '../unlock/unlock';

// The people an approval offers (W2-22): only those its PIN check would let approve (`approversAmong` with the
// approval's rule), found once when it opens.

/** The approvers `find` gives, once; null while their grants load. */
export function useApprovers<P extends StaffUser>(find: () => Promise<P[]>): P[] | null {
  const [approvers, setApprovers] = useState<P[] | null>(null);
  const first = useRef(find);
  useEffect(() => {
    let live = true;
    void first.current().then((list) => {
      if (live) setApprovers(list);
    });
    return () => {
      live = false;
    };
  }, []);
  return approvers;
}
