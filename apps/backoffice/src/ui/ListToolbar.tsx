import { cn, Input } from '@erp/ui';
import { Search } from 'lucide-react';
import type { ReactNode } from 'react';

import { FIELD_BOX } from './Field';

// A list's own toolbar (W2-12, the mockup): the search with its icon, then the filters. W2-46 (the owner, on staging):
// a row of its own above the table's box, as on Bills, with "Updating…" at its end; the count is the totals row at the
// bottom of the table (TableCount). Wraps on a narrow screen; on a phone the search takes the whole width.

export function ListToolbar({
  search,
  children,
  end,
  className,
}: {
  search?: { label: string; value: string; onChange: (value: string) => void; placeholder?: string };
  children?: ReactNode;
  /** At the row's end: "Updating…" while the list loads again. */
  end?: ReactNode;
  className?: string;
}) {
  return (
    <div data-slot="list-toolbar" className={cn('flex flex-wrap items-center gap-2', className)}>
      {search && (
        <div className="relative min-w-0 basis-full sm:basis-72">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            aria-label={search.label}
            placeholder={search.placeholder ?? search.label}
            value={search.value}
            onChange={(e) => search.onChange(e.target.value)}
            className={cn(FIELD_BOX, 'ps-8')}
          />
        </div>
      )}
      {children}
      {end ? (
        <span className="ms-auto text-[13px] whitespace-nowrap text-muted-foreground">{end}</span>
      ) : null}
    </div>
  );
}
