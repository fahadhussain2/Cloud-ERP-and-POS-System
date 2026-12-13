import {
  Dialog,
  DialogContent,
  DialogTitle,
  formatMoney,
  Input,
  KeyBar,
  moveSelection,
  OptionList,
  type KeyHint,
  type MoneyFormat,
} from '@erp/ui';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { formatQty } from '../bill/bill-state';
import type { CostPrice } from '../db/cost-prices';
import type { SearchOptions, SearchResult, Vehicle } from '../search/search-index';

// Stock position (`Alt+I`, W2-48, D-157, POS spec §20): the counter's search in a big table, as the legacy screen the
// salesmen used to bargain from. Code · Item · Part number · Brand · Category · Size · Unit · Origin · Vehicle fitment ·
// Rack · Stock in hand (the Shop only, owner answer 3) · Sale price (the default tier's, answer 4: the worker's search
// without a tier) · Cost price (the last purchase price, answer 5), hidden until C in the table (answer 7) and again
// after 10 seconds. Every role may see it (answer 6); a role the permission is taken from sees no column. The owner's
// layout of 13 Dec: the window less a margin, a fixed size, the counter's key bar and no buttons, the count beside the
// search box, the first vehicle and +N. Information only: nothing here changes a price, the floor or an approval.

/** How long the cost price stays shown after C. */
const SHOWN_MS = 10_000;
const COLUMNS = 'grid-cols-[74px_minmax(0,1fr)_112px_84px_92px_58px_40px_66px_156px_44px_64px_72px_84px]';
const COLUMNS_NO_COST = 'grid-cols-[74px_minmax(0,1fr)_112px_84px_92px_58px_40px_66px_156px_44px_64px_72px]';
/** One line, cut with … (every row the same height but the selected one's vehicles). */
const CUT = 'truncate';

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
  /** Where the focus goes back to on close: the counter's search box or bill line. */
  const opener = useRef<HTMLElement | null>(null);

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

  const hints: KeyHint[] = [
    { keys: 'F2', label: t('position.keys.search'), run: toSearch },
    { keys: '↑ ↓', label: t('position.keys.select'), run: toTable },
    { keys: 'Enter', label: t('position.keys.add'), run: () => add(), main: true },
    ...(mayViewCost
      ? [
          {
            keys: 'C',
            label: shown ? t('position.keys.hide') : t('position.keys.show'),
            run: () => setShown((s) => !s),
          },
        ]
      : []),
    { keys: 'Esc', label: t('position.keys.close'), run: onClose },
  ];
  const query = text.trim();

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        // The window less a 16 px margin, and never another size: only the table scrolls (owner, 13 Dec).
        className="flex h-[calc(100dvh-32px)] w-[calc(100vw-32px)] max-w-none flex-col gap-3 bg-surface px-5 pt-[18px] pb-4 sm:max-w-none"
        onOpenAutoFocus={() => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(e) => {
          if (!opener.current?.isConnected) return;
          e.preventDefault();
          opener.current.focus();
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-3" onKeyDown={onKeyDown}>
          <DialogTitle className="font-display text-[28px] font-semibold">{t('position.title')}</DialogTitle>
          <div className="flex items-center gap-3.5">
            <Input
              ref={box}
              aria-label={t('position.search')}
              placeholder={t('search.placeholder')}
              role="combobox"
              aria-expanded={list.length > 0}
              aria-controls="position-results"
              aria-activedescendant={list.length > 0 ? `position-results-${selected}` : undefined}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              className="h-11 flex-1 bg-surface-2 font-mono text-base focus-visible:bg-surface"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            {query !== '' && results !== null && (
              <span className="text-sm whitespace-nowrap text-muted-foreground" aria-live="polite">
                {t('position.found', { count: list.length })}
              </span>
            )}
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-line">
            <div
              role="row"
              className={`grid ${columns} items-end gap-2 border-b border-line bg-surface-2 px-3 py-2 text-[10.5px] leading-tight font-semibold tracking-[.07em] text-muted-foreground uppercase`}
            >
              <span role="columnheader">{t('position.code')}</span>
              <span role="columnheader">{t('position.item')}</span>
              <span role="columnheader">{t('position.part')}</span>
              <span role="columnheader">{t('position.brand')}</span>
              <span role="columnheader">{t('position.category')}</span>
              <span role="columnheader">{t('position.size')}</span>
              <span role="columnheader">{t('position.unit')}</span>
              <span role="columnheader">{t('position.origin')}</span>
              <span role="columnheader">{t('position.fitment')}</span>
              <span role="columnheader">{t('position.rack')}</span>
              <span role="columnheader" className="text-end">
                {t('position.inHand')}
              </span>
              <span role="columnheader" className="text-end">
                {t('position.sale')}
              </span>
              {mayViewCost && (
                <span role="columnheader" className="text-end">
                  {t('position.cost')}
                </span>
              )}
            </div>
            <div
              ref={table}
              tabIndex={-1}
              aria-keyshortcuts={mayViewCost ? 'ArrowUp ArrowDown Enter C F2' : 'ArrowUp ArrowDown Enter F2'}
              className="flex min-h-0 flex-1 flex-col outline-none"
            >
              {query === '' ? (
                <p className="m-0 px-3 py-4 text-muted-foreground">{t('search.hint')}</p>
              ) : results !== null && list.length === 0 ? (
                <p className="m-0 px-3 py-4 text-muted-foreground">{t('search.none', { text: query })}</p>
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
                  className="flex-1"
                >
                  {(r, isSelected) => {
                    const shop = r.stock.find((s) => s.kind === 'shop');
                    const cost = costs[r.id];
                    const vehicles = r.vehicles.map(vehicle).filter((v): v is string => Boolean(v));
                    return (
                      <div
                        className={`grid ${columns} items-start gap-2 border-b border-line px-3 py-[9px] text-[13px]`}
                      >
                        <span data-testid="code" className="font-mono text-[12.5px] font-semibold">
                          {r.code}
                        </span>
                        <span data-testid="item" className={`font-semibold ${CUT}`}>
                          {r.name}
                        </span>
                        <span data-testid="part" className={`font-mono text-xs ${CUT}`}>
                          {r.oem ?? ''}
                        </span>
                        <span data-testid="brand" className={CUT}>
                          {r.brand ?? ''}
                        </span>
                        <span data-testid="category" className={CUT}>
                          {r.category ?? ''}
                        </span>
                        <span data-testid="size" className={CUT}>
                          {r.variant ?? ''}
                        </span>
                        <span data-testid="unit" className={CUT}>
                          {r.unit ?? ''}
                        </span>
                        <span data-testid="origin" className={CUT}>
                          {r.origin ?? ''}
                        </span>
                        <span data-testid="fitment" className="flex min-w-0 flex-col gap-0.5">
                          {isSelected || vehicles.length < 2 ? (
                            vehicles.map((v, i) => (
                              <span key={i} className={CUT}>
                                {v}
                              </span>
                            ))
                          ) : (
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span className={CUT}>{vehicles[0]}</span>
                              <span
                                aria-label={t('position.more', { count: vehicles.length - 1 })}
                                className="flex-none rounded-full bg-select px-[7px] text-[11.5px] font-semibold text-primary"
                              >
                                +{vehicles.length - 1}
                              </span>
                            </span>
                          )}
                        </span>
                        <span data-testid="rack" className={`font-mono text-[12.5px] ${CUT}`}>
                          {r.bin ?? ''}
                        </span>
                        <span
                          data-testid="in-hand"
                          className={`text-end text-base font-semibold whitespace-nowrap tabular-nums ${
                            !shop || shop.qty === 0
                              ? 'text-muted-foreground'
                              : shop.qty < 0
                                ? 'text-destructive'
                                : ''
                          }`}
                        >
                          {shop ? formatQty(shop.qty, money.locale) : '—'}
                        </span>
                        <span
                          data-testid="sale"
                          className="text-end font-bold whitespace-nowrap tabular-nums"
                        >
                          {r.price === null ? (
                            <span className="font-normal text-muted-foreground">{t('search.noPrice')}</span>
                          ) : (
                            formatMoney(r.price, money)
                          )}
                        </span>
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
                            className={`text-end whitespace-nowrap tabular-nums ${
                              !cost || !shown ? 'text-muted-foreground' : 'font-bold'
                            }`}
                          >
                            {!cost ? '—' : shown ? formatMoney(cost.cost, money) : '•••'}
                          </span>
                        )}
                      </div>
                    );
                  }}
                </OptionList>
              )}
            </div>
          </div>
          <KeyBar title={t('position.title')} hints={hints} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
