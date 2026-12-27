import { cn } from '@erp/ui';
import type { ReactNode } from 'react';

import { Opening, type OpeningStage } from '../lock/Opening';

/**
 * The whole window (W2-59 part A): the top bar edge to edge, and the screen under it. The window itself never scrolls;
 * a screen taller than it scrolls under the bar. `opening`: the counter comes forward out of the lock screen (W2-67).
 */
export function Frame({
  top,
  opening = null,
  children,
}: {
  top: ReactNode;
  opening?: OpeningStage;
  children: ReactNode;
}) {
  return (
    <div className="frame grid h-full grid-rows-[auto_minmax(0,1fr)] overflow-hidden">
      {top}
      <div
        className={cn(
          'frame-work flex min-h-0 flex-col overflow-y-auto px-4 py-2',
          opening === 'clearing' && 'comes-forward',
        )}
      >
        {children}
      </div>
      {opening && <Opening stage={opening} />}
    </div>
  );
}
