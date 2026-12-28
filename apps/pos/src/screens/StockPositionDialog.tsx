import { cn, formatMoney, moveSelection, OptionList, type MoneyFormat } from '@erp/ui';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { formatQty } from '../bill/bill-state';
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
import type { SearchOptions, SearchResult, Vehicle } from '../search/search-index';

// Stock position (`Alt+I`, W2-48, D-157, POS spec §20; the look of W2-59 part F, D-169): the counter's search in a big
// table, as the legacy screen the salesmen used to bargain from. Item (code, part number) · Stock (the Shop only, owner
// answer 3) · Cost price (the last purchase price, answer 5), hidden until C in the table (answer 7) and again after 10
// seconds · Sale price (the default tier's, answer 4: the worker's search without a tier) · Rack · Brand (origin) ·
// Category (size, unit) · Fits. Every role may see the cost; a role the permission is taken from sees no column (answer
// 6). The order is the owner's of 29 Dec 2026: what is read most stands beside the item.
// Every vehicle of the selected item stands in one line under the table. Information only: nothing here changes a
// price, the floor or an approval.

/** How long the cost price stays shown after C. */
const SHOWN_MS = 10_000;
const COLUMNS = 'gap-3.5 grid-cols-[minmax(0,1fr)_56px_84px_88px_56px_126px_120px_232px]';
const COLUMNS_NO_COST = 'gap-3.5 grid-cols-[minmax(0,1fr)_56px_88px_56px_126px_120px_232px]';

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
  search,
  costPrices,
  initialText,
  initialItemId,
  mayViewCost,
  money,
  onAdd,
  onClose,
}: {
  search: (text: string, opts?: SearchOptions) => Promise<SearchResult[]>;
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
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [costs, setCosts] = useState<Record<string, CostPrice>>({});
  const [selected, setSelected] = useState(0);
  const [shown, setShown] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const latest = useRef(0);
  /** The counter's item is looked for in the first answer only; after that a new search starts at the top. */
  const first = useRef(initialItemId);

  useEffect(() => {
    const request = ++latest.current;
    const query = text.trim();
    void (async () => {
      // No tier: the default tier's price (owner answer 4: always Retail).
      const found = query === '' ? [] : await search(query);
      const prices = mayViewCost && found.length > 0 ? await costPrices(found.map((r) => r.id)) : {};
      if (request !== latest.current) return;
      setResults(found);
      setCosts(prices);
      const at = first.current === null ? -1 : found.findIndex((r) => r.id === first.current);
      first.current = null;
      setSelected(Math.max(at, 0));
    })();
  }, [text, search, costPrices, mayViewCost]);

  // Shown for 10 seconds at most; C again, or closing the screen, hides it sooner.
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(false), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  const list = results ?? [];
  const add = (i = selected) => {
    const r = list[i];
    if (r) onAdd(r.id);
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

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'F2') {
      e.preventDefault();
      return toSearch();
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      return add();
    }
    const inTable = e.target === table.current;
    if (inTable && (e.key === 'c' || e.key === 'C')) {
      e.preventDefault();
      if (mayViewCost) setShown((s) => !s);
      return;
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
          count={query !== '' && results !== null ? t('position.found', { count: list.length }) : null}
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
            onChange={(e) => setText(e.target.value)}
          />
        </FullSearch>
      }
      way={{ label: t('position.close'), run: onClose }}
      actions={
        <>
          {mayViewCost && (
            <FullButton keys="C" off={!current} onClick={() => current && toggleCost()}>
              {shown ? t('position.hideCost') : t('position.showCost')}
            </FullButton>
          )}
          <FullButton main keys="Enter" off={!current} onClick={() => add()}>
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
          aria-keyshortcuts={mayViewCost ? 'ArrowUp ArrowDown Enter C F2' : 'ArrowUp ArrowDown Enter F2'}
          className={scrollClass}
        >
          <div role="row" className={cn(headClass, columns)}>
            <span role="columnheader">{t('position.item')}</span>
            <span role="columnheader" className="text-end">
              {t('position.stock')}
            </span>
            {mayViewCost && (
              <span role="columnheader" className="text-end">
                {t('position.cost')}
              </span>
            )}
            <span role="columnheader" className="text-end">
              {t('position.sale')}
            </span>
            <span role="columnheader">{t('position.rack')}</span>
            <span role="columnheader">{t('position.brand')}</span>
            <span role="columnheader">{t('position.category')}</span>
            <span role="columnheader">{t('position.fits')}</span>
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
