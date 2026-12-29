import { cn, formatMoney, moveSelection, OptionList, type MoneyFormat } from '@erp/ui';
import { ArrowDown, ArrowUp, ChevronsUpDown, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { formatQty } from '../bill/bill-state';
import { Key } from '../counter/Key';
import type { CostPrice } from '../db/cost-prices';
import {
  Blank,
  FullButton,
  FullPopup,
  FullSearch,
  headClass,
  listClass,
  rowClass,
  scrollClass,
  tableClass,
} from '../popup/FullPopup';
import { SearchBox } from '../popup/parts';
import type { Position, SearchResult, Vehicle } from '../search/search-index';
import { SORT_COLUMNS, type Sort, type SortBy } from '../search/sort';

// Stock position (`Alt+I`, W2-48, D-157, POS spec §20; the look of W2-59 part F, D-169): the counter's search in a big
// table, as the legacy screen the salesmen used to bargain from. Item (code, part number) · Stock (the Shop only, owner
// answer 3) · Cost price (the last purchase price, answer 5), hidden until C in the table (answer 7) and again after 10
// seconds · Sale price (the default tier's, answer 4: the worker's search without a tier) · Rack · Brand (origin) ·
// Category (size, unit) · Fits. Every role may see the cost; a role the permission is taken from sees no column (answer
// 6). The order is the owner's of 29 Dec 2026: what is read most stands beside the item.
// Every vehicle of the selected item stands in one line under the table. Information only: nothing here changes a
// price, the floor or an approval.
// A press on a heading sorts by it (D-179), over everything found; so do ← → and S in the table. A new text goes back
// to the best match, because Enter adds the first row.

/** How long the cost price stays shown after C. */
const SHOWN_MS = 10_000;
const COLUMNS = 'gap-3.5 grid-cols-[minmax(0,1fr)_56px_84px_88px_56px_126px_120px_232px]';
const COLUMNS_NO_COST = 'gap-3.5 grid-cols-[minmax(0,1fr)_56px_88px_56px_126px_120px_232px]';

/** One search. It is over (`live` false) when the text or the order changes, or the screen closes. */
interface Request {
  live: boolean;
  /** Enter was pressed before the answer. */
  entered: boolean;
  /** The row it selects; null when it finds nothing, or is over. */
  row: Promise<SearchResult | null>;
}

/** Which way a first press sorts: the most stock first, the lowest price, A to Z. */
const FIRST_UP = (by: SortBy) => by !== 'stock';
const NUMBERS: ReadonlySet<SortBy> = new Set(['stock', 'cost', 'sale']);

/** Two lines of one cell: what it is, and what belongs to it, each cut with … */
const Two = ({ testId, first, children }: { testId: string; first: string | null; children?: ReactNode }) => (
  <span className="min-w-0">
    <span data-testid={testId} title={first ?? undefined} className="block truncate">
      {first ?? ''}
    </span>
    {children && <small className="block truncate text-[12.5px] text-muted-foreground">{children}</small>}
  </span>
);

export function StockPositionDialog({
  position,
  costPrices,
  initialText,
  initialItemId,
  mayViewCost,
  money,
  onAdd,
  onClose,
}: {
  /** The counter's search at the default tier's price (owner answer 4: always Retail), sorted by a column. */
  position: (text: string, sort: Sort | null) => Promise<Position>;
  costPrices: (itemIds: string[]) => Promise<Record<string, CostPrice>>;
  /** The counter's search text (or a bill line's item code) the screen opens with. */
  initialText: string;
  /** The counter's selected item, highlighted when it is among the results. */
  initialItemId: string | null;
  /** `pos.cost.view` (D-157): without it, no Cost price column and C does nothing. */
  mayViewCost: boolean;
  money: MoneyFormat;
  /** Enter: the selected item goes on the bill at the bill's tier; the counter closes the screen. */
  onAdd: (itemId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(initialText);
  /** null: the best match first. */
  const [sort, setSort] = useState<Sort | null>(null);
  /** What was found last, and by which search. */
  const [results, setResults] = useState<(Position & { request: Request }) | null>(null);
  const [costs, setCosts] = useState<Record<string, CostPrice>>({});
  const [selected, setSelected] = useState(0);
  const [shown, setShown] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const latest = useRef<Request | null>(null);
  /** The counter's item is looked for in the first answer only; after that a new search starts at the top. */
  const first = useRef(initialItemId);

  useEffect(() => {
    const request: Request = { live: true, entered: false, row: Promise.resolve(null) };
    latest.current = request;
    const query = text.trim();
    request.row = (async () => {
      const sorted = query === '' ? { items: [], total: 0 } : await position(query, sort);
      const found = sorted.items;
      const prices = mayViewCost && found.length > 0 ? await costPrices(found.map((r) => r.id)) : {};
      if (!request.live) return null;
      setResults({ ...sorted, request });
      setCosts(prices);
      const at = first.current === null ? -1 : found.findIndex((r) => r.id === first.current);
      first.current = null;
      setSelected(Math.max(at, 0));
      return found[Math.max(at, 0)] ?? null;
    })();
    return () => {
      request.live = false;
    };
  }, [text, sort, position, costPrices, mayViewCost]);

  // Shown for 10 seconds at most; C again, or closing the screen, hides it sooner.
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(false), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  const list = results?.items ?? [];
  const add = (i: number) => {
    const r = list[i];
    if (r) onAdd(r.id);
  };
  /**
   * Enter and the main button: the selected row. A scanner types a code and Enter faster than the search answers; the
   * rows on screen are then the old text's, so it waits for the answer and adds what that selects, once.
   */
  const addSelected = async () => {
    const request = latest.current;
    if (!request || request.entered) return;
    if (results?.request === request) return add(selected);
    request.entered = true;
    const r = await request.row;
    if (r && request.live) onAdd(r.id);
  };
  const toSearch = () => {
    box.current?.focus();
    box.current?.select();
  };
  /** The table takes the keys once ↑ ↓ move into it, so C there is never a letter of the search. */
  const toTable = useCallback(() => table.current?.focus(), []);

  const toggleCost = () => {
    setShown((s) => !s);
    toTable();
  };

  /** The cost price can be sorted only while it is shown. */
  const canSort = (by: SortBy) => list.length > 0 && (by !== 'cost' || (mayViewCost && shown));
  /** A press on a heading: sorted, then reversed, then the best match again. */
  const afterPress = (by: SortBy): Sort | null =>
    sort?.by !== by ? { by, up: FIRST_UP(by) } : sort.up === FIRST_UP(by) ? { by, up: !FIRST_UP(by) } : null;
  const sortTo = (next: Sort | null) => {
    setSort(next);
    toTable();
  };
  /** ← →: round through the best match and the columns, from wherever the table is sorted now. */
  const sortBeside = (step: 1 | -1) => {
    const ways = [null, ...SORT_COLUMNS.filter((by) => canSort(by) || by === sort?.by)];
    const by = ways[(ways.indexOf(sort?.by ?? null) + step + ways.length) % ways.length] ?? null;
    setSort(by && { by, up: FIRST_UP(by) });
  };
  const say = ({ by, up }: Sort) => t(`position.sorts.${by}${up ? 'Up' : 'Down'}`);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'F2') {
      e.preventDefault();
      return toSearch();
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      return void addSelected();
    }
    const inTable = e.target === table.current;
    if (inTable && (e.key === 'c' || e.key === 'C')) {
      e.preventDefault();
      if (mayViewCost) setShown((s) => !s);
      return;
    }
    if (inTable && list.length > 0) {
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : null;
      if (step !== null) {
        e.preventDefault();
        return sortBeside(step);
      }
      if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        if (sort) setSort({ ...sort, up: !sort.up });
        return;
      }
    }
    const next = moveSelection(selected, e.key, list.length);
    if (next === null) return;
    e.preventDefault();
    setSelected(next);
    if (!inTable) toTable();
  };

  const vehicle = (v: Vehicle | null) => {
    if (!v) return null;
    const years =
      v.yearFrom !== null && v.yearTo !== null
        ? t('search.years', { from: v.yearFrom, to: v.yearTo })
        : v.yearFrom !== null
          ? t('search.yearsFrom', { from: v.yearFrom })
          : v.yearTo !== null
            ? t('search.yearsTo', { to: v.yearTo })
            : null;
    return [v.make, v.model, years].filter(Boolean).join(' ');
  };
  const columns = mayViewCost ? COLUMNS : COLUMNS_NO_COST;

  const query = text.trim();
  const vehiclesOf = (r: SearchResult) => r.vehicles.map(vehicle).filter((v): v is string => Boolean(v));
  const current = list[selected];
  const fits = current ? vehiclesOf(current).join(' · ') || t('position.noVehicle') : '';
  const numbers = 'text-end whitespace-nowrap tabular-nums';

  return (
    <FullPopup
      title={t('position.title')}
      head={
        <FullSearch
          sorted={
            sort && (
              <span className="flex h-9 items-center rounded-full border border-tag-line bg-tag ps-3.5 text-[13.5px] font-medium whitespace-nowrap text-tag-ink">
                <span data-testid="sorted-by">{say(sort)}</span>
                <button
                  type="button"
                  aria-label={t('position.bestMatch')}
                  title={t('position.bestMatch')}
                  onClick={() => sortTo(null)}
                  className="grid size-9 cursor-pointer place-items-center rounded-full"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              </span>
            )
          }
          count={
            query === '' || results === null
              ? null
              : results.total > list.length
                ? t('position.foundOf', { shown: list.length, count: results.total })
                : t('position.found', { count: list.length })
          }
        >
          <SearchBox
            ref={box}
            keys="F2"
            aria-label={t('position.search')}
            aria-keyshortcuts="F2"
            placeholder={t('search.placeholder')}
            aria-expanded={list.length > 0}
            aria-controls="position-results"
            aria-activedescendant={list.length > 0 ? `position-results-${selected}` : undefined}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setSort(null);
            }}
          />
        </FullSearch>
      }
      way={{ label: t('position.close'), run: onClose }}
      message={
        list.length > 0 && (
          <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
            <Key>←</Key>
            <Key>→</Key>
            <span className="me-3">{t('position.sortBy')}</span>
            <Key>S</Key>
            <span>{t('position.reverse')}</span>
          </span>
        )
      }
      actions={
        <>
          {mayViewCost && (
            <FullButton keys="C" off={!current} onClick={() => current && toggleCost()}>
              {shown ? t('position.hideCost') : t('position.showCost')}
            </FullButton>
          )}
          <FullButton main keys="Enter" off={!current} onClick={() => void addSelected()}>
            {t('position.add')}
          </FullButton>
        </>
      }
      onKeyDown={onKeyDown}
      onClose={onClose}
    >
      <div className={tableClass}>
        <div
          ref={table}
          tabIndex={-1}
          aria-keyshortcuts={`ArrowUp ArrowDown ArrowLeft ArrowRight S Enter${mayViewCost ? ' C' : ''} F2`}
          className={scrollClass}
        >
          <div role="row" className={cn(headClass, columns, 'text-muted-foreground')}>
            {SORT_COLUMNS.filter((by) => by !== 'cost' || mayViewCost).map((by) => {
              const on = sort?.by === by ? sort : null;
              const Mark = !on ? ChevronsUpDown : on.up ? ArrowUp : ArrowDown;
              const next = afterPress(by);
              const heading = (
                <>
                  {t(`position.${by}`)}
                  {(on || canSort(by)) && (
                    <Mark
                      aria-hidden
                      className={cn('size-3 flex-none', on ? 'text-focus' : 'text-faint')}
                      strokeWidth={on ? 3 : 2.5}
                    />
                  )}
                </>
              );
              // The mark of a number stands before its name, so the name ends where the numbers do.
              const look = cn(
                'flex items-center gap-1 uppercase',
                NUMBERS.has(by) && 'flex-row-reverse',
                on && 'text-ink',
              );
              return (
                <span
                  key={by}
                  role="columnheader"
                  aria-sort={!on ? 'none' : on.up ? 'ascending' : 'descending'}
                  className={cn('flex min-w-0', NUMBERS.has(by) && 'justify-end')}
                >
                  {canSort(by) ? (
                    <button
                      type="button"
                      // The keys for it are ← → and S, in the table.
                      tabIndex={-1}
                      title={next ? say(next) : t('position.bestMatch')}
                      onClick={() => sortTo(next)}
                      className={cn(
                        look,
                        '-mx-1.5 h-7 cursor-pointer rounded-md px-1.5 tracking-[inherit] hover:bg-key hover:text-ink',
                      )}
                    >
                      {heading}
                    </button>
                  ) : (
                    <span className={look}>{heading}</span>
                  )}
                </span>
              );
            })}
          </div>
          {query === '' ? (
            <Blank>{t('search.hint')}</Blank>
          ) : results !== null && list.length === 0 ? (
            <Blank>{t('search.none', { text: query })}</Blank>
          ) : (
            <OptionList
              id="position-results"
              label={t('position.results')}
              items={list}
              selected={selected}
              itemKey={(r) => r.id}
              onSelect={(i) => {
                setSelected(i);
                toTable();
              }}
              onChoose={(i) => add(i)}
              className={listClass}
            >
              {(r, isSelected) => {
                const shop = r.stock.find((s) => s.kind === 'shop');
                const cost = costs[r.id];
                const vehicles = vehiclesOf(r);
                const size = [r.variant, r.unit].filter(Boolean).join(' · ');
                return (
                  <div className={cn(rowClass, columns)}>
                    <span className="min-w-0">
                      <strong data-testid="name" title={r.name} className="block truncate font-semibold">
                        {r.name}
                      </strong>
                      <small className="block truncate font-mono text-[12.5px] text-muted-foreground">
                        <span data-testid="code">{r.code}</span>
                        {r.oem && (
                          <>
                            {' · '}
                            <span data-testid="part">{r.oem}</span>
                          </>
                        )}
                      </small>
                    </span>
                    <b
                      data-testid="in-hand"
                      className={cn(
                        numbers,
                        'text-[17px] font-semibold',
                        (!shop || shop.qty === 0) && 'text-muted-foreground',
                        shop && shop.qty < 0 && 'text-bad',
                      )}
                    >
                      {shop ? formatQty(shop.qty, money.locale) : '—'}
                    </b>
                    {mayViewCost && (
                      <span
                        data-testid="cost"
                        aria-label={
                          !cost
                            ? t('position.never')
                            : shown
                              ? formatMoney(cost.cost, money)
                              : t('position.hidden')
                        }
                        className={cn(numbers, cost && shown ? 'font-semibold' : 'text-muted-foreground')}
                      >
                        {!cost ? '—' : shown ? formatMoney(cost.cost, money) : '•••'}
                      </span>
                    )}
                    <b data-testid="sale" className={cn(numbers, 'font-semibold')}>
                      {r.price === null ? (
                        <span className="font-normal text-muted-foreground">{t('search.noPrice')}</span>
                      ) : (
                        formatMoney(r.price, money)
                      )}
                    </b>
                    <span data-testid="rack" className="truncate font-mono text-[13.5px] font-medium">
                      {r.bin ?? ''}
                    </span>
                    <Two testId="brand" first={r.brand}>
                      {r.origin && <span data-testid="origin">{r.origin}</span>}
                    </Two>
                    <Two testId="category" first={r.category}>
                      {size && <span data-testid="size">{size}</span>}
                    </Two>
                    <span data-testid="fits" className="flex min-w-0 items-center gap-2">
                      {vehicles.length > 0 && <span className="truncate">{vehicles[0]}</span>}
                      {vehicles.length > 1 && (
                        <b
                          aria-label={t('position.more', { count: vehicles.length - 1 })}
                          className={cn(
                            'flex-none rounded-full px-[7px] text-xs leading-5 font-semibold text-focus',
                            isSelected ? 'bg-surface' : 'bg-select',
                          )}
                        >
                          +{vehicles.length - 1}
                        </b>
                      )}
                    </span>
                  </div>
                );
              }}
            </OptionList>
          )}
        </div>
        <div className="flex h-12 flex-none items-center gap-3 border-t border-line bg-head px-4">
          <small className="flex-none text-[12.5px] text-muted-foreground">{t('position.fits')}</small>
          <span data-testid="vehicles" title={fits} className="line-clamp-2 text-sm leading-[19px]">
            {fits}
          </span>
        </div>
      </div>
    </FullPopup>
  );
}
