import type { InventoryItem, InventoryLookups, StockCardView, TransferNeededRow } from '@erp/contracts';
import {
  formatMoney,
  PageHeader,
  Panel,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@erp/ui';
import { ArrowLeftRight, ChevronDown, NotebookTabs, Save } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { moneyText, moneyValue, qtyText } from '../catalog/data';
import { ItemPicker } from '../purchasing/ItemPicker';
import { href, navigate, withQuery } from '../router';
import {
  Button,
  buttonClass,
  Checkbox,
  FIELD_LABEL,
  FormWait,
  ListLoad,
  loadState,
  notify,
  Select,
  TextInput,
  UpdatingNote,
  useLoad,
} from '../ui';
import { inventoryRefusal, locationName, useInventoryLookups } from './data';

// Reading and setting up the stock (W1-18): an item's stock card (INV-07), Transfer needed (PRD W13) and the owner's
// stock settings (owner answers 3 and 4). W2-14 (D-127): the back office's own controls; results and refusals are
// toasts (owner answer 6).

/** "Everywhere", as an option (a dropdown's option can't be empty). */
const EVERYWHERE = 'all';

/** Where a movement's document opens, when it is one of the back office's. */
function documentHref(kind: string, id: string, number: string | null): string | null {
  if (kind === 'sale' && number) return href.bill(number);
  if (kind === 'stock_transfer' || kind === 'stock_transfer_receipt') return href.transfer(id);
  if (kind === 'stock_adjustment') return href.adjustment(id);
  if (kind === 'goods_receipt' || kind === 'receipt_amendment') return href.receipt(id);
  if (kind === 'purchase_return' || kind === 'return_amendment') return href.purchaseReturn(id);
  return null;
}

/** `itemId` null: pick an item first. */
export function StockCardScreen({ api, itemId }: { api: Api; itemId: string | null }) {
  const { t } = useTranslation();
  const lookupsLoad = useInventoryLookups(api);
  const lookups = lookupsLoad.data;
  const [location, setLocation] = useState('');
  // Loading (W2-44 part C, D-153): the page and the picker at once; the movements grey until the first page is in,
  // dimmed while another location loads, and a failure with Try again, never an empty card.
  const q = location ? `?location=${encodeURIComponent(location)}` : '';
  const firstLoad = useLoad<StockCardView>(
    api,
    itemId === null ? null : `/api/inventory/items/${encodeURIComponent(itemId)}/card${q}`,
  );
  const first = firstLoad.data;
  // Older pages, asked for one at a time, belong to the first page they follow.
  const [more, setMore] = useState<{ of: StockCardView | null; pages: StockCardView[] }>({
    of: null,
    pages: [],
  });
  const pages = first === null ? null : [first, ...(more.of === first ? more.pages : [])];
  const state = itemId === null ? loadState(lookupsLoad) : loadState(lookupsLoad, firstLoad);
  const older = async () => {
    if (pages === null || itemId === null) return;
    const last = pages.at(-1)!;
    const q = new URLSearchParams({ before: String(last.next) });
    if (location) q.set('location', location);
    const r = await api('GET', `/api/inventory/items/${encodeURIComponent(itemId)}/card?${q.toString()}`);
    if (r.status === 200) setMore({ of: first, pages: [...pages.slice(1), r.body as StockCardView] });
    else notify.problem(t('app.error'));
  };
  const card = pages?.[0];
  const movements = (pages ?? []).flatMap((p) => p.movements);
  const name = (id: string) => (lookups ? locationName(lookups, id, t) : '');
  return (
    <>
      <PageHeader
        title={card ? `${card.item.code} ${card.item.name}` : t('inventory.card.title')}
        help={t('inventory.card.help')}
        actions={
          card && (
            // The same documents over any period, with the opening and the value (W2-02, owner answer 6).
            <a
              href={withQuery(href.stockLedger, { itemId: card.item.id })}
              className={buttonClass('outline')}
            >
              <NotebookTabs aria-hidden="true" className="size-4" />
              {t('inventory.card.ledger')}
            </a>
          )
        }
      />
      <Panel className="flex flex-wrap items-end gap-3 p-3.5">
        <div className="flex w-96 max-w-full flex-col gap-1.5">
          <span className={FIELD_LABEL}>{t('inventory.card.item')}</span>
          <ItemPicker<InventoryItem>
            api={api}
            url="/api/inventory/items"
            label={t('inventory.card.item')}
            picked={card ? card.item : null}
            onPick={(item) => navigate(href.stockCard(item.id))}
          />
        </div>
        {itemId !== null && lookups && (
          <Select
            label={t('inventory.fields.location')}
            wrapperClassName="w-52"
            value={location || EVERYWHERE}
            onValueChange={(v) => setLocation(v === EVERYWHERE ? '' : v)}
            options={[
              { value: EVERYWHERE, label: t('inventory.card.everywhere') },
              ...lookups.locations.map((l) => ({ value: l.id, label: l.name })),
            ]}
          />
        )}
        {state.updating && <UpdatingNote className="pb-2.5" />}
      </Panel>
      {card && (
        <p className="m-0 text-sm" role="status">
          {Object.keys(card.balances).length === 0
            ? t('inventory.card.none')
            : Object.entries(card.balances)
                .map(([l, q]) => `${name(l)}: ${qtyText(q)}`)
                .join(' · ')}
        </p>
      )}
      {(itemId !== null || state.failure) && (
        <Panel className="px-1.5 pb-2.5">
          <ListLoad state={state} what={t('inventory.card.what')} columns={8}>
            {pages &&
              lookups &&
              (movements.length === 0 ? (
                <p className="p-2 text-muted-foreground">{t('inventory.card.empty')}</p>
              ) : (
                <Table aria-label={t('inventory.card.movements')}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('inventory.fields.date')}</TableHead>
                      <TableHead>{t('inventory.card.document')}</TableHead>
                      <TableHead>{t('inventory.fields.location')}</TableHead>
                      <TableHead className="text-end">{t('inventory.card.in')}</TableHead>
                      <TableHead className="text-end">{t('inventory.card.out')}</TableHead>
                      {lookups.can.viewCost && (
                        <TableHead className="text-end">{t('inventory.card.cost')}</TableHead>
                      )}
                      {lookups.can.viewCost && (
                        <TableHead className="text-end">{t('inventory.card.value')}</TableHead>
                      )}
                      <TableHead className="text-end">{t('inventory.card.balance')}</TableHead>
                      <TableHead className="text-end">{t('inventory.card.total')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {movements.map((v, i) => {
                      const link = documentHref(v.kind, v.documentId, v.number);
                      const label = v.number ?? t(`inventory.card.kinds.${v.kind}`, { defaultValue: v.kind });
                      return (
                        <TableRow key={`${v.seq}-${i}`}>
                          <TableCell>{v.date}</TableCell>
                          <TableCell>
                            {link ? (
                              <a
                                href={link}
                                className="font-mono font-semibold underline-offset-4 hover:underline"
                              >
                                {label}
                              </a>
                            ) : (
                              <span className="font-mono">{label}</span>
                            )}
                            {v.qty === 0 && (
                              // D-124: value with no quantity, for stock sold before it arrived.
                              <span className="ms-2 text-xs text-muted-foreground">
                                {t('inventory.card.costCorrection')}
                              </span>
                            )}
                          </TableCell>
                          <TableCell>{name(v.locationId)}</TableCell>
                          <TableCell className="text-end tabular-nums">
                            {v.qty > 0 ? qtyText(v.qty) : ''}
                          </TableCell>
                          <TableCell className="text-end tabular-nums">
                            {v.qty < 0 ? qtyText(-v.qty) : ''}
                          </TableCell>
                          {lookups.can.viewCost && (
                            <TableCell className="text-end tabular-nums">
                              {v.qty === 0
                                ? ''
                                : v.unitCost === null
                                  ? '—'
                                  : formatMoney(v.unitCost, lookups.money)}
                            </TableCell>
                          )}
                          {lookups.can.viewCost && (
                            <TableCell className="text-end tabular-nums">
                              {v.value === null ? '—' : formatMoney(v.value, lookups.money)}
                            </TableCell>
                          )}
                          <TableCell className="text-end tabular-nums">{qtyText(v.balance)}</TableCell>
                          <TableCell className="text-end tabular-nums">{qtyText(v.total)}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              ))}
          </ListLoad>
          {!state.updating && pages?.at(-1)?.next != null && (
            <div className="px-2 pt-2">
              <Button size="sm" variant="outline" icon={ChevronDown} onClick={() => void older()}>
                {t('inventory.card.older')}
              </Button>
            </div>
          )}
        </Panel>
      )}
    </>
  );
}

export function TransferNeededScreen({ api }: { api: Api }) {
  const { t } = useTranslation();
  const lookupsLoad = useInventoryLookups(api);
  const lookups = lookupsLoad.data;
  // Loading (W2-44 part C, D-153): grey rows until the list is in, and a failure with Try again, never an empty list.
  const rowsLoad = useLoad<{ rows: TransferNeededRow[] }>(api, '/api/inventory/transfer-needed');
  const rows = rowsLoad.data?.rows ?? null;
  return (
    <>
      <PageHeader
        title={t('inventory.needed.title')}
        help={t('inventory.needed.help')}
        actions={
          lookups?.can.transfer &&
          rows !== null &&
          rows.length > 0 && (
            <a href={href.transfer('needed')} className={buttonClass()}>
              <ArrowLeftRight aria-hidden="true" className="size-4" />
              {t('inventory.needed.transfer')}
            </a>
          )
        }
      />
      <Panel className="px-1.5 pb-2.5">
        <ListLoad state={loadState(lookupsLoad, rowsLoad)} what={t('inventory.needed.title')} columns={4}>
          {rows &&
            (rows.length === 0 ? (
              <p className="p-2 text-muted-foreground">{t('inventory.needed.empty')}</p>
            ) : (
              <Table aria-label={t('inventory.needed.title')}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('inventory.line.item')}</TableHead>
                    <TableHead className="text-end">{t('inventory.needed.shop')}</TableHead>
                    <TableHead className="text-end">{t('inventory.needed.godown')}</TableHead>
                    <TableHead className="text-end">{t('inventory.needed.suggested')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.itemId}>
                      <TableCell>
                        <a
                          href={href.stockCard(r.itemId)}
                          className="font-mono font-semibold underline-offset-4 hover:underline"
                        >
                          {r.code}
                        </a>{' '}
                        {r.name}
                      </TableCell>
                      <TableCell className="text-end tabular-nums text-destructive">
                        {qtyText(r.shop)}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">{qtyText(r.godown)}</TableCell>
                      <TableCell className="text-end font-semibold tabular-nums">
                        {qtyText(r.suggested)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ))}
        </ListLoad>
      </Panel>
    </>
  );
}

export function StockSettingsScreen({ api }: { api: Api }) {
  const { t } = useTranslation();
  const [version, setVersion] = useState(0);
  const load = useInventoryLookups(api, version);
  const lookups = load.data;
  // Loading (W2-44 part C, D-153): the title at once, the labels with grey values, or a failure with Try again.
  if (lookups === null)
    return (
      <>
        <PageHeader title={t('inventory.settings.title')} help={t('inventory.settings.help')} />
        <FormWait
          state={loadState(load)}
          what={t('inventory.settings.title')}
          labels={[t('inventory.settings.limit'), t('inventory.settings.routes')]}
        />
      </>
    );
  return (
    <SettingsForm
      // A new form for each saved state: the last one stays while the next is read.
      key={JSON.stringify([lookups.adjustmentApprovalLimit, lookups.routes])}
      api={api}
      lookups={lookups}
      onSaved={() => setVersion((v) => v + 1)}
    />
  );
}

function SettingsForm({
  api,
  lookups,
  onSaved,
}: {
  api: Api;
  lookups: InventoryLookups;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const m = lookups.money;
  const [limit, setLimit] = useState(moneyText(lookups.adjustmentApprovalLimit, m.minorUnits));
  const key = (from: string, to: string) => `${from}>${to}`;
  const [receiving, setReceiving] = useState(
    new Set(lookups.routes.filter((r) => r.needsReceiving).map((r) => key(r.fromLocationId, r.toLocationId))),
  );
  const exists = (k: string) => t(k) !== k;
  const value = moneyValue(limit, m.minorUnits);
  const locs = lookups.locations;
  const save = async () => {
    const res = await api('PUT', '/api/inventory/settings', {
      adjustmentApprovalLimit: value ?? 0,
      routes: [...receiving].map((k) => {
        const [fromLocationId, toLocationId] = k.split('>');
        return { fromLocationId, toLocationId, needsReceiving: true };
      }),
    });
    if (res.status !== 200) notify.problem(inventoryRefusal(t, exists, res.body));
    else {
      notify.done(t('inventory.settings.saved'));
      onSaved();
    }
  };
  return (
    <>
      <PageHeader title={t('inventory.settings.title')} help={t('inventory.settings.help')} />
      <Panel className="flex flex-col gap-1.5 p-3.5">
        <TextInput
          label={t('inventory.settings.limit')}
          hint={t('inventory.settings.limitHelp')}
          error={typeof value !== 'number' || value < 0 ? t('inventory.problems.amount') : undefined}
          inputMode="decimal"
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          wrapperClassName="w-full max-w-72"
        />
      </Panel>
      <Panel className="overflow-x-auto px-1.5 pb-2.5">
        <p className="m-0 px-2 pt-2 text-sm text-muted-foreground">{t('inventory.settings.routesHelp')}</p>
        <Table aria-label={t('inventory.settings.routes')}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('inventory.fields.from')}</TableHead>
              {locs.map((to) => (
                <TableHead key={to.id} className="text-center">
                  {t('inventory.settings.to', { name: to.name })}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {locs.map((from) => (
              <TableRow key={from.id}>
                <TableCell className="font-medium">{from.name}</TableCell>
                {locs.map((to) => (
                  <TableCell key={to.id} className="text-center">
                    {from.id !== to.id && (
                      <Checkbox
                        hideLabel
                        className="justify-center"
                        label={t('inventory.settings.needsReceiving', { from: from.name, to: to.name })}
                        checked={receiving.has(key(from.id, to.id))}
                        onCheckedChange={(on) =>
                          setReceiving((s) => {
                            const next = new Set(s);
                            if (on) next.add(key(from.id, to.id));
                            else next.delete(key(from.id, to.id));
                            return next;
                          })
                        }
                      />
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Panel>
      <div>
        <Button icon={Save} onClick={() => void save()} disabled={typeof value !== 'number' || value < 0}>
          {t('inventory.settings.save')}
        </Button>
      </div>
    </>
  );
}
