import { cn } from '@erp/ui';
import { ChevronLeft, ChevronRight, Ellipsis } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { buttonClass } from './Button';

// Page numbers under a long list (W2-46, the owner's picture): ‹ Previous, the first page, the pages either side of
// this one, the last page, "…" for the gaps, Next ›. This page has a border, the others are plain. The list's own
// paging is unchanged (the items list: 50 a page from the server).
// At the end of their line, under the list's end (W2-47, the owner).

export type PageItem = number | 'gap';

/** The pages to show: the first, the last, this one and either side of it; a gap of one page shows that page. */
export function pageList(page: number, pages: number): PageItem[] {
  const shown = [...new Set([1, page - 1, page, page + 1, pages])]
    .filter((n) => n >= 1 && n <= pages)
    .sort((a, b) => a - b);
  const out: PageItem[] = [];
  let before = 0;
  for (const n of shown) {
    if (n - before === 2) out.push(before + 1);
    else if (n - before > 2) out.push('gap');
    out.push(n);
    before = n;
  }
  return out;
}

const STEP = cn(buttonClass('ghost'), 'gap-1 px-2.5 disabled:pointer-events-none disabled:opacity-50');
const NUMBER = 'h-9 min-w-9 justify-center rounded-lg px-2 text-sm';

export function Pagination({
  page,
  pages,
  onPage,
  className,
}: {
  page: number;
  pages: number;
  onPage: (page: number) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('app.pages.label')} className={cn('flex justify-end', className)}>
      <ul className="m-0 flex list-none flex-wrap items-center gap-1 p-0">
        <li>
          <button type="button" className={STEP} disabled={page <= 1} onClick={() => onPage(page - 1)}>
            <ChevronLeft aria-hidden="true" className="size-4 rtl:-scale-x-100" />
            {t('app.pages.previous')}
          </button>
        </li>
        {pageList(page, pages).map((p, i) =>
          p === 'gap' ? (
            <li
              key={`gap${i}`}
              aria-hidden="true"
              className="grid h-9 w-9 place-items-center text-muted-foreground"
            >
              <Ellipsis className="size-4" />
            </li>
          ) : (
            <li key={p}>
              <button
                type="button"
                aria-label={t('app.pages.page', { page: p })}
                aria-current={p === page ? 'page' : undefined}
                className={cn(
                  buttonClass('ghost'),
                  NUMBER,
                  'tabular-nums',
                  p === page && 'border border-line bg-surface shadow-xs hover:bg-surface',
                )}
                onClick={() => onPage(p)}
              >
                {p}
              </button>
            </li>
          ),
        )}
        <li>
          <button type="button" className={STEP} disabled={page >= pages} onClick={() => onPage(page + 1)}>
            {t('app.pages.next')}
            <ChevronRight aria-hidden="true" className="size-4 rtl:-scale-x-100" />
          </button>
        </li>
      </ul>
    </nav>
  );
}
