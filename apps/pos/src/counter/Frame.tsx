import type { ReactNode } from 'react';

/**
 * The whole window (W2-59 part A): the top bar edge to edge, and the screen under it. The window itself never scrolls;
 * a screen taller than it (a long staff list) scrolls under the bar.
 */
export function Frame({ top, children }: { top: ReactNode; children: ReactNode }) {
  return (
    <div className="frame grid h-full grid-rows-[auto_minmax(0,1fr)] overflow-hidden">
      {top}
      <div className="frame-work flex min-h-0 flex-col overflow-y-auto px-4 py-2">{children}</div>
    </div>
  );
}
