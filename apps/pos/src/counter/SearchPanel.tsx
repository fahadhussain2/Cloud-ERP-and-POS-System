import { Badge, formatMoney, Input, OptionList, Panel, type MoneyFormat } from '@erp/ui';
import { Search } from 'lucide-react';
import type { KeyboardEvent, Ref } from 'react';
import { useTranslation } from 'react-i18next';

import { formatQty } from '../bill/bill-state';
import type { SearchResult, StockQty, Vehicle } from '../search/search-index';
import { Key } from './Key';

/** The search answers with at most this many, best first. */
const TOP = 50;
const columns =
  'grid grid-cols-[76px_minmax(0,1fr)_48px_minmax(80px,max-content)] items-center gap-2.5 px-3.5';
const head = 'text-end text-[11.5px] font-semibold tracking-[.06em] uppercase';

/**
 * The left half of the counter (POS spec §9, W2-59): the search with what it found. One click adds an item, as Enter adds
 * the selected one; the keys stay in the search box.
 */
export function SearchPanel({
  catalog,
  text,
  results,
  selected,
  money,
  inputRef,
  onText,
  onFocus,
  onKeyDown,
  onAdd,
}: {
  /** null, or not ready, until the first catalog load has finished. */
  catalog: { items: number; ready: boolean } | null;
  text: string;
  results: readonly SearchResult[];
  selected: number;
  money: MoneyFormat;
  inputRef: Ref<HTMLInputElement>;
  onText: (text: string) => void;
  onFocus: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  onAdd: (index: number) => void;
}) {
  const { t } = useTranslation();
  const count =
    text.trim() === ''
      ? t('search.items', { count: catalog?.items ?? 0 })
      : t(results.length >= TOP ? 'search.top' : 'search.found', { count: results.length });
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

  return (
    <Panel
      aria-label={t('search.panel')}
      className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[14px]"
    >
      {!catalog?.ready ? (
        <div className="flex flex-col gap-2 px-3.5 py-5" role="status">
          <p className="m-0 text-lg font-semibold">{t('catalog.loading', { count: catalog?.items ?? 0 })}</p>
          <p className="m-0 text-muted-foreground">{t('catalog.help')}</p>
        </div>
      ) : (
        <>
          <div className="relative px-3.5 py-3">
            <label htmlFor="search" className="sr-only">
              {t('search.label')}
            </label>
            <Search
              className="pointer-events-none absolute start-7 top-1/2 size-5 -translate-y-1/2 text-head-ink"
              aria-hidden
            />
            <Input
              id="search"
              ref={inputRef}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              className="h-12 rounded-[14px] bg-surface ps-11 pe-14 text-base shadow-none md:text-base"
              placeholder={t('search.placeholder')}
              role="combobox"
              aria-expanded={results.length > 0}
              aria-controls="results"
              aria-activedescendant={results.length > 0 ? `results-${selected}` : undefined}
              aria-keyshortcuts="F2"
              value={text}
              onFocus={onFocus}
              onChange={(e) => onText(e.target.value)}
              onKeyDown={onKeyDown}
            />
            <Key
              aria-hidden
              className="pointer-events-none absolute end-[26px] top-1/2 -translate-y-1/2 bg-key-strong font-semibold text-key-ink"
            >
              F2
            </Key>
          </div>
          <div className={`${columns} h-8 flex-none border-y border-line bg-head text-head-ink`}>
            <span className="col-span-2 text-[12.5px]">{count}</span>
            <span className={head}>{t('search.stockHead')}</span>
            <span className={head}>{t('search.priceHead')}</span>
          </div>
          {text.trim() === '' ? (
            <p className="m-0 px-3.5 py-4 text-muted-foreground">{t('search.hint')}</p>
          ) : results.length === 0 ? (
            <p className="m-0 px-3.5 py-4 text-muted-foreground">{t('search.none', { text: text.trim() })}</p>
          ) : (
            <OptionList
              id="results"
              label={t('search.results')}
              items={results}
              selected={selected}
              itemKey={(r) => r.id}
              onSelect={onAdd}
              className="flex-1 [&>*]:rounded-none [&>*]:border-b [&>*]:border-hair [&>[aria-selected=true]]:strip"
            >
              {(r) => (
                <div className={`${columns} min-h-[54px] py-[7px]`}>
                  <span className="font-mono text-[12.5px] font-semibold wrap-anywhere">{r.code}</span>
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium wrap-anywhere">
                      {r.name}{' '}
                      {r.status !== 'active' && (
                        <Badge variant="outline" className="border-transparent bg-warn-soft text-warn">
                          {t(`item.status.${r.status}`)}
                        </Badge>
                      )}
                    </span>
                    <span className="text-[12.5px] text-muted-foreground wrap-anywhere">
                      {[
                        [r.variant, r.spec].filter(Boolean).join(' '),
                        r.oem && t('search.oem', { oem: r.oem }),
                        vehicle(r.vehicle),
                        r.bin && t('search.bin', { bin: r.bin }),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <ShopStock stock={r.stock} locale={money.locale} />
                  <span className="text-end font-semibold whitespace-nowrap tabular-nums">
                    {r.price === null ? (
                      <span className="font-normal text-muted-foreground">{t('search.noPrice')}</span>
                    ) : (
                      formatMoney(r.price, money)
                    )}
                  </span>
                </div>
              )}
            </OptionList>
          )}
        </>
      )}
    </Panel>
  );
}

/**
 * The Shop's stock (W1-27, POS-02, W2-59), the other places on hover: amber when the Shop has none and another place has
 * some (send someone to the godown), below zero red, none anywhere grey. Information only (INV-03).
 */
function ShopStock({ stock, locale }: { stock: readonly StockQty[]; locale: string }) {
  const shop = stock.find((s) => s.kind === 'shop');
  // Before the first stock has come.
  if (!shop) return <span />;
  const places = stock.map((s) => `${s.name} ${formatQty(s.qty, locale)}`);
  const tone =
    shop.qty < 0
      ? 'font-semibold text-destructive'
      : shop.qty > 0
        ? ''
        : stock.some((s) => s.qty > 0)
          ? 'font-semibold text-warn'
          : 'text-muted-foreground';
  return (
    <span
      data-testid="stock"
      title={places.join(' · ')}
      aria-label={places.join(', ')}
      className={`text-end whitespace-nowrap tabular-nums ${tone}`}
    >
      {formatQty(shop.qty, locale)}
    </span>
  );
}
