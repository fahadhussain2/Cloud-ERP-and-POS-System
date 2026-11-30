import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { StaffUser } from '../unlock/unlock';
import { StaffPicker } from './StaffPicker';

// The people an approval offers (W2-22): only those its PIN check would let approve (`approversAmong` with the
// approval's rule), found once when the dialog opens. Nobody: one line in place of the list.

/** The approvers `find` gives, once; null while their grants load. */
export function useApprovers(find: () => Promise<StaffUser[]>): StaffUser[] | null {
  const [approvers, setApprovers] = useState<StaffUser[] | null>(null);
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

export function ApproverPicker({
  approvers,
  nobody,
  onPick,
}: {
  /** From `useApprovers`; null while loading (nothing shows yet). */
  approvers: StaffUser[] | null;
  /** What shows when nobody may approve, already in words. */
  nobody: string;
  onPick: (u: StaffUser) => void;
}) {
  const { t } = useTranslation();
  if (approvers === null) return null;
  if (approvers.length === 0) return <p className="m-0 text-muted-foreground">{nobody}</p>;
  return <StaffPicker staff={approvers} onPick={onPick} shortCodeLabel={t('unlock.shortCode')} />;
}

/** `useApprovers` and `ApproverPicker` in one, for a screen that shows the list on a step of its own. */
export function FindApproverPicker({
  find,
  nobody,
  onPick,
}: {
  find: () => Promise<StaffUser[]>;
  nobody: string;
  onPick: (u: StaffUser) => void;
}) {
  return <ApproverPicker approvers={useApprovers(find)} nobody={nobody} onPick={onPick} />;
}
