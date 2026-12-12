import type { CatalogLookups, ItemDetail, ItemStatus } from '@erp/contracts';
import { formatMoney, PageHeader, Panel, StatusChip, type ChipTone } from '@erp/ui';
import { CircleOff, Pencil, Printer, RotateCcw } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { href } from '../router';
import {
  Button,
  buttonClass,
  FIELD_LABEL,
  FormDialog,
  isMissing,
  loadState,
  notify,
  RecordWait,
  Table,
  TableBody,
  TableBox,
  TableBoxTop,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useLoad,
} from '../ui';
import { catalogRefusal, qtyText, useLookups } from './data';
import { Fact } from './ItemForm';
import { statusTone } from './ItemsScreen';

// An item's page (W2-24, D-136): to read, not to type into, since most visits are look-ups (price, stock, vehicles).
// Four boxes at the top (prices, the counter's floor, the stock, the cost with cost.view), then the details, the
// numbers, the vehicles and the price history. Edit opens the edit page; Deactivate asks Dormant or Discontinued
// (nothing is deleted, rule 3), and a deactivated item still sells at the counter (owner, 2026-12-03).

const LEVEL_TONE: Record<string, ChipTone> = { out: 'bad', low: 'warn', ok: 'ok' };

export function ItemPage({ api, id }: { api: Api; id: string }) {
  const { t } = useTranslation();
  const { lookups, load: lookupsLoad } = useLookups(api);
  const [version, setVersion] = useState(0);
  const load = useLoad<ItemDetail>(api, `/api/catalog/items/${encodeURIComponent(id)}`, version);
  const detail = load.data;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  const back = (
    <a
      href={href.items}
      className="text-sm font-medium text-muted-foreground underline-offset-4 hover:underline"
    >
      ← {t('catalog.item.back')}
    </a>
  );
  // Loading (W2-44 part C, D-153): only an unknown item is "not found"; meanwhile the facts' labels show with grey
  // values, and any other failure says so with Try again.
  if (isMissing(load.failure)) return <PageHeader eyebrow={back} title={t('catalog.item.notFound')} />;
  const state = loadState(load, lookupsLoad);
  if (state.failure || detail === null || lookups === null)
    return (
      <RecordWait
        state={state}
        eyebrow={back}
        kind={t('catalog.item.one')}
        what={t('catalog.item.what')}
        labels={['code', 'category', 'brand', 'unit', 'status', 'bin'].map((f) => t(`catalog.fields.${f}`))}
      />
    );

  const i = detail.item;
  const m = lookups.money;
  const can = lookups.can;
  const unit = lookups.units.find((u) => u.id === i.unitId);
  const nameOf = (list: readonly { id: string; name: string }[], v: string | null) =>
    (v && list.find((x) => x.id === v)?.name) ?? null;
  const category = lookups.categories.find((c) => c.id === i.categoryId)?.name ?? null;
  const brand = nameOf(lookups.brands, i.brandId);
  const origin = nameOf(lookups.origins, i.originId);
  const amount = (minor: number | null) => (minor === null ? '—' : formatMoney(minor, m));
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(m.locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const status = (s: ItemStatus) => t(`catalog.status.${s}`);

  const setStatus = async (to: ItemStatus) => {
    setBusy(true);
    const r = await api('PUT', `/api/catalog/items/${encodeURIComponent(i.id)}/status`, {
      rowVersion: i.rowVersion,
      status: to,
    });
    setBusy(false);
    if (r.status !== 200) return notify.problem(catalogRefusal(t, (k) => t(k) !== k, r.body));
    setAsking(false);
    notify.done(
      to === 'active'
        ? t('catalog.page.activated', { code: i.code })
        : t('catalog.page.deactivated', { code: i.code, status: status(to).toLowerCase() }),
    );
    setVersion((v) => v + 1);
  };
  const activate = (
    <Button variant="outline" icon={RotateCcw} disabled={busy} onClick={() => void setStatus('active')}>
      {t('catalog.page.activate')}
    </Button>
  );

  return (
    <>
      <PageHeader
        eyebrow={back}
        title={
          <span className="flex flex-wrap items-baseline gap-3">
            <span className="font-mono">{i.code}</span>
            <span>{i.name}</span>
          </span>
        }
        help={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusChip tone={statusTone[i.status] ?? 'neutral'}>{status(i.status)}</StatusChip>
            {[category, brand, origin].filter(Boolean).join(' · ')}
            {i.updatedBy && (
              <span>
                {t('catalog.item.updated', {
                  by: i.updatedBy,
                  at: new Date(i.updatedAt).toLocaleString(m.locale),
                })}
              </span>
            )}
          </span>
        }
        actions={
          <>
            {can.printLabels && (
              <a href={href.itemLabels([i.id])} className={buttonClass('outline')}>
                <Printer aria-hidden="true" className="size-4" />
                {t('catalog.page.printLabel')}
              </a>
            )}
            {can.editItems &&
              (i.status === 'active' ? (
                <Button variant="outline" icon={CircleOff} onClick={() => setAsking(true)}>
                  {t('catalog.page.deactivate')}
                </Button>
              ) : (
                activate
              ))}
            <a href={href.itemEdit(i.id)} className={buttonClass('default')}>
              <Pencil aria-hidden="true" className="size-4" />
              {t('catalog.page.edit')}
            </a>
          </>
        }
      />

      {i.status !== 'active' && (
        <Panel className="flex flex-wrap items-center gap-x-4 gap-y-2 border-warn/40 bg-warn/5 p-3.5">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="m-0 font-semibold">
              {detail.statusSince === null
                ? t('catalog.page.sinceNone', { status: status(i.status) })
                : detail.statusSince.by
                  ? t('catalog.page.since', {
                      status: status(i.status),
                      date: date(detail.statusSince.at),
                      by: detail.statusSince.by,
                    })
                  : t('catalog.page.sinceNoBy', {
                      status: status(i.status),
                      date: date(detail.statusSince.at),
                    })}
            </p>
            <p className="m-0 text-sm text-muted-foreground">{t(`catalog.page.${i.status}Text`)}</p>
          </div>
          {can.editItems && activate}
        </Panel>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Tile title={t('catalog.page.retail')} big={amount(detail.prices['RETAIL'] ?? null)}>
          {lookups.tiers
            .filter((x) => x.code !== 'RETAIL')
            .map((x) => (
              <Line key={x.code} label={x.name} value={amount(detail.prices[x.code] ?? null)} />
            ))}
        </Tile>
        <Tile title={t('catalog.page.floor')} big={amount(detail.floor.effective)}>
          <p className="m-0 text-[12.5px] text-muted-foreground">
            {t(`catalog.page.floorFrom.${detail.floor.source}`)}
          </p>
        </Tile>
        <Tile
          title={t('catalog.page.stock')}
          big={
            <span className="flex items-baseline gap-2">
              <span>{qtyText(detail.stock.total)}</span>
              <span className="text-sm font-medium text-muted-foreground">{unit?.code}</span>
              <StatusChip tone={LEVEL_TONE[detail.stock.level] ?? 'neutral'}>
                {t(`catalog.page.level.${detail.stock.level}`)}
              </StatusChip>
            </span>
          }
        >
          {detail.stock.locations.map((l) => (
            <Line key={l.id} label={l.name} value={qtyText(l.qty) || '0'} />
          ))}
          {can.stockCard && (
            <a href={href.stockCard(i.id)} className="text-sm font-medium underline-offset-4 hover:underline">
              {t('catalog.item.stockCard')}
            </a>
          )}
        </Tile>
        {detail.cost && (
          <Tile title={t('catalog.page.cost')} big={amount(detail.cost.avgCost)}>
            <Line label={t('catalog.page.lastPurchase')} value={amount(detail.cost.lastCost)} />
            <Line label={t('catalog.page.value')} value={amount(detail.cost.value)} />
            {detail.cost.lastSupplier && (
              <p className="m-0 text-[12.5px] text-muted-foreground">
                {detail.cost.lastReceiptAt
                  ? t('catalog.page.received', {
                      supplier: detail.cost.lastSupplier,
                      date: date(detail.cost.lastReceiptAt),
                    })
                  : detail.cost.lastSupplier}
              </p>
            )}
          </Tile>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Box title={t('catalog.page.details')}>
            <dl className="m-0 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <Fact label={t('catalog.fields.category')} value={category ?? '—'} />
              <Fact label={t('catalog.fields.brand')} value={brand ?? '—'} />
              <Fact label={t('catalog.fields.origin')} value={origin ?? '—'} />
              <Fact label={t('catalog.fields.unit')} value={unit?.code ?? '—'} />
              <Fact label={t('catalog.fields.variant')} value={i.variant ?? '—'} />
              <Fact label={t('catalog.fields.spec')} value={i.spec ?? '—'} />
              <Fact label={t('catalog.fields.bin')} value={i.binLocation ?? '—'} />
              <Fact
                label={t('catalog.fields.supplier')}
                value={lookups.suppliers.find((s) => s.id === i.defaultSupplierId)?.name ?? '—'}
              />
              <Fact
                label={t('catalog.page.minMax')}
                value={
                  i.minQty === null && i.maxQty === null
                    ? '—'
                    : `${qtyText(i.minQty) || '—'} – ${qtyText(i.maxQty) || '—'}`
                }
              />
              <Fact
                label={t('catalog.page.reorder')}
                value={i.excludeFromReorder ? t('catalog.page.leftOut') : t('catalog.page.included')}
              />
            </dl>
          </Box>
          <Box table title={t('catalog.page.numbers')}>
            <Table aria-label={t('catalog.page.numbers')}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('catalog.item.kind')}</TableHead>
                  <TableHead>{t('catalog.item.value')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.identifiers.map((x) => (
                  <TableRow key={`${x.kind}|${x.value}`}>
                    <TableCell>{t(`catalog.kinds.${x.kind}`)}</TableCell>
                    <TableCell>
                      <span className="font-mono">{x.value}</span>
                      {x.kind === 'barcode' && x.value.toUpperCase() === i.code && (
                        <span className="ms-2 text-[12.5px] text-muted-foreground">
                          {t('catalog.page.ownCode')}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
          <Box table title={t('catalog.page.vehicles')}>
            {detail.vehicles.length === 0 ? (
              <p className="m-0 px-3.5 pb-3.5 text-sm text-muted-foreground">
                {t('catalog.page.noVehicles')}
              </p>
            ) : (
              <Table aria-label={t('catalog.page.vehicles')}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('catalog.fields.make')}</TableHead>
                    <TableHead>{t('catalog.fields.model')}</TableHead>
                    <TableHead>{t('catalog.page.years')}</TableHead>
                    <TableHead>{t('catalog.fields.note')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {detail.vehicles.map((v, n) => (
                    <TableRow key={n}>
                      <TableCell>{nameOf(lookups.makes, v.makeId) ?? '—'}</TableCell>
                      <TableCell>{v.model ?? '—'}</TableCell>
                      <TableCell className="tabular-nums">
                        {v.yearFrom === null && v.yearTo === null
                          ? '—'
                          : `${v.yearFrom ?? '…'} – ${v.yearTo ?? '…'}`}
                      </TableCell>
                      <TableCell>{v.note ?? '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Box>
        </div>
        <History detail={detail} lookups={lookups} />
      </div>

      <Deactivate
        open={asking}
        code={i.code}
        busy={busy}
        onOpenChange={setAsking}
        onConfirm={(to) => void setStatus(to)}
      />
    </>
  );
}

/** One of the four boxes at the top: a title, the figure, the lines under it. */
function Tile({ title, big, children }: { title: string; big: ReactNode; children?: ReactNode }) {
  const id = useId();
  return (
    <Panel role="region" aria-labelledby={id} className="flex flex-col gap-1.5 p-3.5">
      <h2 id={id} className={`m-0 ${FIELD_LABEL} text-muted-foreground`}>
        {title}
      </h2>
      <div className="font-display text-2xl leading-tight font-bold tabular-nums">{big}</div>
      {children}
    </Panel>
  );
}

function Line({ label, value }: { label: string; value: ReactNode }) {
  return (
    <p className="m-0 flex justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{value}</span>
    </p>
  );
}

/** A box with a title. With `table`, its table runs to the box's edges (W2-45, D-156) and the title sits 14 px in. */
function Box({ title, table = false, children }: { title: string; table?: boolean; children: ReactNode }) {
  const id = useId();
  if (table)
    return (
      <TableBox role="region" aria-labelledby={id}>
        <TableBoxTop className="pt-3.5 pb-3">
          <h2 id={id} className="m-0 font-display text-lg font-semibold">
            {title}
          </h2>
        </TableBoxTop>
        {children}
      </TableBox>
    );
  return (
    <Panel role="region" aria-labelledby={id} className="flex min-w-0 flex-col gap-3 p-3.5">
      <h2 id={id} className="m-0 font-display text-lg font-semibold">
        {title}
      </h2>
      <div className="min-w-0 overflow-x-auto">{children}</div>
    </Panel>
  );
}

function History({ detail, lookups }: { detail: ItemDetail; lookups: CatalogLookups }) {
  const { t } = useTranslation();
  const m = lookups.money;
  const tierName = new Map(lookups.tiers.map((x) => [x.code, x.name]));
  const show = (minor: number | null) => (minor === null ? '—' : formatMoney(minor, m));
  return (
    <Box table title={t('catalog.item.history')}>
      {detail.history.length === 0 ? (
        <p className="m-0 px-3.5 pb-3.5 text-sm text-muted-foreground">{t('catalog.item.noHistory')}</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-2.5 p-0" aria-label={t('catalog.item.history')}>
          {detail.history.map((h, n) => (
            <li
              key={n}
              className="flex flex-col gap-0.5 border-b border-line pb-2.5 text-sm last:border-0 last:pb-0"
            >
              <span className="flex flex-wrap justify-between gap-2">
                <span className="font-medium">
                  {h.target === 'floor' ? t('catalog.item.ownFloor') : (tierName.get(h.target) ?? h.target)}
                </span>
                <span className="tabular-nums">
                  {show(h.old)} → {show(h.new)}
                </span>
              </span>
              <span className="text-[12.5px] text-muted-foreground">
                {[
                  new Date(h.at).toLocaleString(m.locale),
                  h.by ?? t(`catalog.history.sources.${h.source}`),
                  h.reason ? t(`catalog.reasons.${h.reason}`) : null,
                  h.note,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Box>
  );
}

/** Deactivate: Dormant or Discontinued, nothing deleted, and it still sells at the counter. */
function Deactivate({
  open,
  code,
  busy,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  code: string;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (to: ItemStatus) => void;
}) {
  const { t } = useTranslation();
  const [to, setTo] = useState<'dormant' | 'discontinued'>('dormant');
  const name = useId();
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('catalog.deactivate.title', { code })}
      description={t('catalog.deactivate.text')}
      actionLabel={t('catalog.deactivate.action')}
      actionIcon={CircleOff}
      tone="danger"
      busy={busy}
      size="sm"
      onSubmit={() => onConfirm(to)}
    >
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="sr-only">{t('catalog.deactivate.choice')}</legend>
        {(['dormant', 'discontinued'] as const).map((s) => (
          <label
            key={s}
            className="flex cursor-pointer gap-3 rounded-lg border border-line p-3 has-[:checked]:border-focus has-[:checked]:bg-surface-2"
          >
            <input
              type="radio"
              name={name}
              value={s}
              checked={to === s}
              onChange={() => setTo(s)}
              className="mt-1 accent-[var(--color-focus)]"
            />
            <span className="flex flex-col gap-0.5">
              <span className="font-semibold">{t(`catalog.status.${s}`)}</span>
              <span className="text-sm text-muted-foreground">{t(`catalog.deactivate.${s}Hint`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="m-0 text-sm">{t('catalog.deactivate.counter')}</p>
    </FormDialog>
  );
}
