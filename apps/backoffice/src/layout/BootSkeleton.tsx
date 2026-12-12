import { cn } from '@erp/ui';

import { LoadingNote, Skeleton, TableSkeleton } from '../ui';
import { readMenuState } from './menu';

// Opening the back office (W2-44 plan, D-153): while it asks who is signed in, its own frame in grey (the side menu,
// the top bar, a page with a title and rows) in this browser's theme, not "Loading…" on a blank page. The real frame
// then takes its place, the same size: the menu is folded if it was left folded here, and a rail on a narrow window.

export function BootSkeleton() {
  const folded = readMenuState().collapsed;
  return (
    <div data-skeleton="boot" aria-busy="true" className="flex min-h-svh bg-surface">
      <LoadingNote />
      <aside
        aria-hidden="true"
        className={cn(
          'sticky top-0 flex h-svh shrink-0 flex-col gap-4 self-start border-e border-line bg-surface px-3 py-4',
          folded ? 'w-16' : 'w-16 md:w-62',
        )}
      >
        <Skeleton className={cn('h-7 w-10 rounded-lg', !folded && 'md:w-28')} />
        {Array.from({ length: 8 }, (_, i) => (
          <span key={i} className="flex items-center gap-3">
            <Skeleton className="size-[18px] shrink-0 rounded-[5px]" />
            <Skeleton soft className={cn('hidden', !folded && 'md:block', i % 2 ? 'w-24' : 'w-32')} />
          </span>
        ))}
      </aside>
      <div aria-hidden="true" className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-h-14 items-center gap-4 border-b border-line bg-surface px-4 md:px-7">
          <Skeleton soft className="w-40" />
          <Skeleton className="ms-auto h-8 w-56 rounded-lg" />
        </div>
        <div className="flex flex-col gap-2.5 p-4 md:px-7 md:py-5">
          <Skeleton className="h-7 w-56 rounded-lg" />
          <Skeleton soft className="mb-2 w-80 max-w-full" />
          <TableSkeleton />
        </div>
      </div>
    </div>
  );
}
