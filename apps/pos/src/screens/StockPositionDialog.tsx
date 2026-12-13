import { formatMoney, Input, Kbd, moveSelection, OptionList, type MoneyFormat } from '@erp/ui';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { formatQty } from '../bill/bill-state';
import type { CostPrice } from '../db/cost-prices';
import type { SearchOptions, SearchResult, Vehicle } from '../search/search-index';
import { FormDialog } from './BillDialogs';

// Stock position (`Alt+I`, W2-48, D-157, POS spec §20): the counter's search in a big table, as the legacy screen the
// salesmen used to bargain from. Code · Item · Rack · Stock in hand (the Shop only, owner answer 3) · Sale price (the
// default tier's, answer 4: the worker's search without a tier) · Cost price (the last purchase price, answer 5),
// hidden until C in the table (answer 7) and again after 10 seconds. Every role may see it (answer 6); a role the
// permission is taken from sees no column. Information only: nothing here changes a price, the floor or an approval.

/** How long the cost price stays shown after C. */
const SHOWN_MS = 10_000;
const COLUMNS = 'grid-cols-[96px_minmax(0,1fr)_88px_112px_112px_112px]';
const COLUMNS_NO_COST = 'grid-cols-[96px_minmax(0,1fr)_88px_112px_112px]';

export function StockPositionDialog({
  search,
  costPrices,
  initialText,
  initialItemId,
  mayViewCost,
  money,
  timeZone,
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
  timeZone: string;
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
  const day = (iso: string) =>
    new Intl.DateTimeFormat(money.locale, { timeZone, dateStyle: 'medium' }).format(new Date(iso));

  const current = list[selected];
  const currentCost = current ? costs[current.id] : undefined;
  const columns = mayViewCost ? COLUMNS : COLUMNS_NO_COST;

  return (
    <FormDialog
      title={t('position.title')}
      description={t('position.help')}
      actionLabel={t('position.action')}
      busy={list.length === 0}
      full
      hints={
        <>
          <span>
            <Kbd>↑ ↓</Kbd> {t('position.keys.select')}
          </span>
          {mayViewCost && (
            <span>
              <Kbd>C</Kbd> {t('position.keys.cost')}
            </span>
          )}
          <span>
            <Kbd>F2</Kbd> {t('position.keys.search')}
          </span>
        </>
      }
      onClose={onClose}
      onSubmit={() => add()}
    >
      <div className="flex min-h-0 flex-col gap-2" onKeyDown={onKeyDown}>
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
          className="h-11 bg-surface-2 font-mono text-base focus-visible:bg-surface"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div
          className={`grid ${columns} gap-2.5 border-b px-3.5 pb-1.5 text-[11.5px] font-semibold text-muted-foreground`}
        >
          <span>{t('position.code')}</span>
          <span>{t('position.item')}</span>
          <span>{t('position.rack')}</span>
          <span className="text-end">{t('position.inHand')}</span>
          <span className="text-end">{t('position.sale')}</span>
          {mayViewCost && <span className="text-end">{t('position.cost')}</span>}
        </div>
        <div
          ref={table}
          tabIndex={-1}
          aria-keyshortcuts={mayViewCost ? 'ArrowUp ArrowDown Enter C F2' : 'ArrowUp ArrowDown Enter F2'}
          className="flex min-h-0 flex-col outline-none"
        >
          {text.trim() === '' ? (
            <p className="m-0 px-3.5 py-4 text-muted-foreground">{t('search.hint')}</p>
          ) : results !== null && list.length === 0 ? (
            <p className="m-0 px-3.5 py-4 text-muted-foreground">{t('search.none', { text: text.trim() })}</p>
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
              className="h-[min(56vh,560px)] px-1.5"
            >
              {(r) => {
                const shop = r.stock.find((s) => s.kind === 'shop');
                const cost = costs[r.id];
                return (
                  <div className={`grid ${columns} items-center gap-2.5 px-2 py-[7px]`}>
                    <span data-testid="code" className="font-mono text-[12.5px] font-semibold">
                      {r.code}
                    </span>
                    <span data-testid="item" className="flex min-w-0 flex-col">
                      <span className="font-medium wrap-anywhere">{r.name}</span>
                      <span className="text-xs text-muted-foreground wrap-anywhere">
                        {[
                          [r.variant, r.spec].filter(Boolean).join(' '),
                          r.oem && t('search.oem', { oem: r.oem }),
                          vehicle(r.vehicle),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    <span data-testid="rack" className="font-mono text-[12.5px] wrap-anywhere">
                      {r.bin ?? ''}
                    </span>
                    <span
                      data-testid="in-hand"
                      className={`text-end font-semibold whitespace-nowrap tabular-nums ${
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
                      className="text-end font-semibold whitespace-nowrap tabular-nums"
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
                          !cost || !shown ? 'text-muted-foreground' : 'font-semibold'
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
        {mayViewCost && current && (
          <p className="m-0 px-3.5 text-sm text-muted-foreground" aria-live="polite">
            {!currentCost
              ? t('position.neverBought')
              : currentCost.boughtAt
                ? t('position.lastBought', { date: day(currentCost.boughtAt) })
                : ''}
          </p>
        )}
      </div>
    </FormDialog>
  );
}
