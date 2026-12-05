import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

// Where a box's pop-up hangs (a picker's list, a date's month; W2-29): never inside the box's container, which may cut
// it off (a dialog's scrolling middle, a table, a panel that hides what overflows). In a dialog it hangs from the dialog
// itself, over it, so it can still be clicked and scrolled (anything outside a modal dialog can't be); anywhere else
// from the page. Under the box, or above it when the window has no room under it (W2-16 point 3), and kept there while
// the page or the dialog scrolls, or the window resizes.

/** The gap from the box and from the window's edge, in px. */
export const GAP = 4;

export interface FloatingSize {
  /** Its full height, in px. */
  max: number;
  /** The room under the box below which it opens above instead, when there is more room there. */
  room: number;
  /** As wide as the box (a list); otherwise its own width (a month). */
  boxWidth: boolean;
}

export function useFloating(
  field: RefObject<HTMLElement | null>,
  open: boolean,
  size: FloatingSize,
): { host: HTMLElement | null; place: CSSProperties } {
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const { max, room, boxWidth } = size;

  useLayoutEffect(() => {
    if (!open) return;
    const dialog = field.current?.closest<HTMLElement>('[role="dialog"]') ?? null;
    const follow = () => {
      setHost(dialog ?? document.body);
      const r = field.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 2 * GAP;
      const above = r.top - 2 * GAP;
      const up = below < room && above > below;
      const maxHeight = Math.min(max, up ? above : below);
      if (dialog) {
        // The dialog is moved into place with a transform, so it is what `absolute` counts from: its padding edge.
        const d = dialog.getBoundingClientRect();
        const top = d.top + dialog.clientTop;
        const at: CSSProperties = {
          position: 'absolute',
          left: r.left - d.left - dialog.clientLeft,
          ...(boxWidth ? { width: r.width } : {}),
          maxHeight,
        };
        setPlace(
          up
            ? { ...at, bottom: top + dialog.clientHeight - r.top + GAP }
            : { ...at, top: r.bottom - top + GAP },
        );
        return;
      }
      const at: CSSProperties = {
        position: 'fixed',
        left: r.left,
        ...(boxWidth ? { width: Math.max(r.width, 280) } : {}),
        maxHeight,
      };
      setPlace(up ? { ...at, bottom: window.innerHeight - r.top + GAP } : { ...at, top: r.bottom + GAP });
    };
    follow();
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => {
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
    };
  }, [field, open, max, room, boxWidth]);

  return { host, place: place ?? { position: 'fixed', visibility: 'hidden' } };
}
