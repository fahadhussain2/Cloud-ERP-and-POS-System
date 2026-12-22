import type { CatalogLookups, ItemDetail } from '@erp/contracts';
import { itemSaveCheck, money, PRICE_REASONS, proposeTierPrices, type PriceChangeInput } from '@erp/domain';
import { formatMoney, PageHeader, Panel } from '@erp/ui';
import { Lock, Plus, Save, Trash2, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { Api } from '../api';
import { href, useLeaveGuard } from '../router';
import {
  ActionBar,
  Button,
  Checkbox,
  ConfirmDialog,
  FIELD_LABEL,
  FieldNote,
  FormWait,
  IconButton,
  isMissing,
  ListPicker,
  loadState,
  notify,
  RecordWait,
  REQUIRED,
  Select,
  Table,
  TableBody,
  TableBox,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TextBox,
  TextInput,
  useLoad,
  type ListPickerAdd,
  type ListPickerOption,
} from '../ui';
import { CategoryDialog } from './CategoryDialog';
import { catalogRefusal, moneyText, moneyValue, NONE, qtyText, qtyValue, useLookups } from './data';

// An item's form (W2-24, D-136): the edit page and New item share it. Six sections; one Save in a bar at the bottom
// of the window, which sends the whole item in one request (no part saves on its own, so nothing typed is lost);
// every problem at its field at once with focus on the first (owner answer 6), checked here first with the server's
// own check (itemSaveCheck); a stale save keeps what was typed. Leaving with unsaved changes asks first (question 1).
// The status is not here: the item page's Deactivate changes it. Prices only with cat.price.edit (owner answer 3).

type Kind = ItemDetail['identifiers'][number]['kind'];
const KINDS = ['barcode', 'oem', 'alternate', 'supplier_ref'] as const;

interface Vehicle {
  makeId: string;
  model: string;
  yearFrom: string;
  yearTo: string;
  note: string;
}

interface Form {
  code: string;
  name: string;
  categoryId: string;
  unitId: string;
  brandId: string;
  originId: string;
  variant: string;
  spec: string;
  binLocation: string;
  defaultSupplierId: string;
  minQty: string;
  maxQty: string;
  excludeFromReorder: boolean;
  /** On the edit page every number, the item's own barcode too; on New item the others (the server adds it). */
  numbers: { kind: Kind; value: string }[];
  vehicles: Vehicle[];
  prices: Record<string, string>;
  floor: string;
  reason: string;
  note: string;
  /** New item: the tiers typed over, no longer proposed from Retail. */
  typedTiers: string[];
}

type Problems = Record<string, string>;

const EMPTY: Form = {
  code: '',
  name: '',
  categoryId: NONE,
  unitId: NONE,
  brandId: NONE,
  originId: NONE,
  variant: '',
  spec: '',
  binLocation: '',
  defaultSupplierId: NONE,
  minQty: '',
  maxQty: '',
  excludeFromReorder: false,
  numbers: [],
  vehicles: [],
  prices: {},
  floor: '',
  reason: NONE,
  note: '',
  typedTiers: [],
};

function formOf(d: ItemDetail, minorUnits: number): Form {
  const i = d.item;
  return {
    ...EMPTY,
    code: i.code,
    name: i.name,
    categoryId: i.categoryId,
    unitId: i.unitId,
    brandId: i.brandId ?? NONE,
    originId: i.originId ?? NONE,
    variant: i.variant ?? '',
    spec: i.spec ?? '',
    binLocation: i.binLocation ?? '',
    defaultSupplierId: i.defaultSupplierId ?? NONE,
    minQty: qtyText(i.minQty),
    maxQty: qtyText(i.maxQty),
    excludeFromReorder: i.excludeFromReorder,
    numbers: d.identifiers.map(({ kind, value }) => ({ kind, value })),
    vehicles: d.vehicles.map((v) => ({
      makeId: v.makeId ?? NONE,
      model: v.model ?? '',
      yearFrom: v.yearFrom === null ? '' : String(v.yearFrom),
      yearTo: v.yearTo === null ? '' : String(v.yearTo),
      note: v.note ?? '',
    })),
    prices: Object.fromEntries(Object.entries(d.prices).map(([k, v]) => [k, moneyText(v, minorUnits)])),
    floor: moneyText(d.floor.own, minorUnits),
  };
}

const text = (s: string) => (s.trim() === '' ? null : s.trim());
/** A year as typed: null when empty, undefined when it isn't one. */
const yearOf = (s: string) =>
  s.trim() === '' ? null : /^\d{1,4}$/.test(s.trim()) ? Number(s.trim()) : undefined;

/** The labels the form's first section opens with, shown while it waits. */
const FORM_LABELS = ['code', 'name', 'category', 'brand', 'unit', 'origin'];

/** The item's edit page (`#/catalog/items/<id>/edit`). */
export function ItemEditScreen({ api, id }: { api: Api; id: string }) {
  const { t } = useTranslation();
  const { lookups, load: lookupsLoad } = useLookups(api);
  const load = useLoad<ItemDetail>(api, `/api/catalog/items/${encodeURIComponent(id)}`);
  const detail = load.data;
  // Loading (W2-44 part C, D-153): only an unknown item is "not found"; meanwhile the form's first labels show with
  // grey values (Save comes with the form), and any other failure says so with Try again.
  if (isMissing(load.failure))
    return <PageHeader eyebrow={<Back to={href.items} />} title={t('catalog.item.notFound')} />;
  const state = loadState(load, lookupsLoad);
  if (state.failure || detail === null || lookups === null)
    return (
      <RecordWait
        state={state}
        eyebrow={<Back to={href.items} />}
        kind={t('catalog.item.one')}
        what={t('catalog.item.what')}
        labels={FORM_LABELS.map((f) => t(`catalog.fields.${f}`))}
      />
    );
  return <ItemForm api={api} lookups={lookups} detail={detail} />;
}

/** New item (`#/catalog/new`): the same form, every field. */
export function NewItemScreen({ api }: { api: Api }) {
  const { t } = useTranslation();
  const { lookups, load } = useLookups(api);
  // Loading (W2-44 part C, D-153): the title at once, the form's first labels with grey values until its choices are
  // in, or a failure with Try again.
  if (lookups === null)
    return (
      <>
        <PageHeader eyebrow={<Back to={href.items} />} title={t('catalog.newItem.title')} />
        <FormWait
          state={loadState(load)}
          what={t('catalog.form.what')}
          labels={FORM_LABELS.map((f) => t(`catalog.fields.${f}`))}
        />
      </>
    );
  return <ItemForm api={api} lookups={lookups} detail={null} />;
}

function Back({ to, children }: { to: string; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <a href={to} className="text-sm font-medium text-muted-foreground underline-offset-4 hover:underline">
      ← {children ?? t('catalog.item.back')}
    </a>
  );
}

/** A section of the form: its title and one line on the start side, its fields on the other. */
function Section({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  const id = useId();
  return (
    <Panel
      role="region"
      aria-labelledby={id}
      className="grid grid-cols-1 gap-x-6 gap-y-3 p-4 lg:grid-cols-[15rem_minmax(0,1fr)]"
    >
      <div className="flex flex-col gap-1">
        <h2 id={id} className="m-0 font-display text-lg font-semibold">
          {title}
        </h2>
        <p className="m-0 text-sm text-muted-foreground">{help}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-3.5">{children}</div>
    </Panel>
  );
}

/** A label with the star of a field the item needs. */
const Needed = ({ children }: { children: string }) => <span className={REQUIRED}>{children}</span>;

function ItemForm({
  api,
  lookups,
  detail,
}: {
  api: Api;
  lookups: CatalogLookups;
  detail: ItemDetail | null;
}) {
  const { t } = useTranslation();
  const m = lookups.money;
  const isNew = detail === null;
  const canPrice = lookups.can.editPrices;
  const [start, setStart] = useState<Form>(() => (detail ? formOf(detail, m.minorUnits) : EMPTY));
  const [f, setF] = useState<Form>(start);
  const [problems, setProblems] = useState<Problems>({});
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const dirty = JSON.stringify(f) !== JSON.stringify(start);
  const guard = useLeaveGuard(dirty);

  // After a save is tried, focus goes to the first field marked wrong (owner answer 6), wherever it is on the page.
  useEffect(() => {
    if (tried === 0) return;
    const first = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    first?.scrollIntoView?.({ block: 'center' });
    first?.focus();
  }, [tried]);

  const set = <K extends keyof Form>(k: K, v: Form[K], at?: string) => {
    setF((x) => ({ ...x, [k]: v }));
    if (at) clear(at);
  };
  const clear = (at: string) => setProblems((p) => (p[at] ? { ...p, [at]: '' } : p));
  const wrong = (at: string) => problems[at] || undefined;

  const say = (p: { code: string; item?: string | undefined }) =>
    t(`catalog.problems.${p.code}`) !== `catalog.problems.${p.code}`
      ? t(`catalog.problems.${p.code}`)
      : t(`catalog.errors.${p.code}`) !== `catalog.errors.${p.code}`
        ? t(`catalog.errors.${p.code}`, { code: p.item })
        : p.code;

  // The item's own barcode on New item: shown as typed, first, locked; the server adds it.
  const ownCode = f.code.trim().toUpperCase();
  /** The place of a number's row in what is sent (New item sends the others only). */
  const numberAt = (row: number) => `identifiers.${isNew ? row - 1 : row}`;
  const isOwn = (n: { kind: Kind; value: string }) =>
    !isNew && n.kind === 'barcode' && n.value.trim().toUpperCase() === detail.item.code;
  const rows: { kind: Kind; value: string; own: boolean }[] = isNew
    ? [{ kind: 'barcode', value: ownCode, own: true }, ...f.numbers.map((n) => ({ ...n, own: false }))]
    : f.numbers.map((n) => ({ ...n, own: isOwn(n) }));

  // Typing Retail on a new item proposes the other tiers, until one is typed over (PRD Q1).
  const setPrice = (code: string, value: string) => {
    clear(`prices.${code}`);
    setF((x) => {
      const prices = { ...x.prices, [code]: value };
      if (!isNew || code !== 'RETAIL')
        return { ...x, prices, typedTiers: [...new Set([...x.typedTiers, code])] };
      const retail = moneyValue(value, m.minorUnits);
      const proposed: Record<string, number> =
        typeof retail === 'number' ? proposeTierPrices(money(retail)) : {};
      for (const tier of lookups.tiers)
        if (tier.code !== 'RETAIL' && !x.typedTiers.includes(tier.code))
          prices[tier.code] = moneyText(proposed[tier.code] ?? null, m.minorUnits);
      return { ...x, prices };
    });
  };

  const priceValues = Object.fromEntries(
    lookups.tiers.map((x) => [x.code, moneyValue(f.prices[x.code] ?? '', m.minorUnits)]),
  );
  const floorValue = isNew ? null : moneyValue(f.floor, m.minorUnits);
  /** The prices this save changes (null: none, or not the owner's to change). */
  const priceInput: PriceChangeInput | null = (() => {
    if (!canPrice) return null;
    const after = {
      tiers: Object.fromEntries(Object.entries(priceValues).map(([k, v]) => [k, v ?? null])),
      floor: floorValue ?? null,
    };
    const before = detail
      ? { tiers: detail.prices, floor: detail.floor.own }
      : { tiers: Object.fromEntries(lookups.tiers.map((x) => [x.code, null])), floor: null };
    const changed =
      isNew ||
      lookups.tiers.some((x) => (after.tiers[x.code] ?? null) !== (before.tiers[x.code] ?? null)) ||
      after.floor !== before.floor ||
      Object.values(priceValues).some((v) => v === undefined) ||
      floorValue === undefined;
    return changed ? { before, after, reason: f.reason || null, note: f.note } : null;
  })();
  const goesDown =
    !isNew &&
    priceInput !== null &&
    lookups.tiers.some((x) => {
      const old = detail.prices[x.code] ?? null;
      const now = priceValues[x.code];
      return old !== null && typeof now === 'number' && now < old;
    });

  const submit = async (another = false) => {
    // What can't even be read: a quantity, a year or a price that isn't one.
    const parsed: { code: string; at: string }[] = [];
    const minQty = qtyValue(f.minQty);
    const maxQty = qtyValue(f.maxQty);
    if (minQty === undefined) parsed.push({ code: 'qty_number', at: 'details.minQty' });
    if (maxQty === undefined) parsed.push({ code: 'qty_number', at: 'details.maxQty' });
    const vehicles = f.vehicles.map((v, n) => {
      const yearFrom = yearOf(v.yearFrom);
      const yearTo = yearOf(v.yearTo);
      if (yearFrom === undefined) parsed.push({ code: 'year_number', at: `vehicles.${n}.yearFrom` });
      if (yearTo === undefined) parsed.push({ code: 'year_number', at: `vehicles.${n}.yearTo` });
      return {
        makeId: v.makeId || null,
        model: text(v.model),
        yearFrom: yearFrom ?? null,
        yearTo: yearTo ?? null,
        note: text(v.note),
      };
    });
    if (priceInput)
      for (const x of lookups.tiers)
        if (priceValues[x.code] === undefined) parsed.push({ code: 'price_number', at: `prices.${x.code}` });
    if (floorValue === undefined && priceInput) parsed.push({ code: 'price_number', at: 'prices.floor' });

    // The server's own check, so every problem shows at once and before anything is sent.
    const sent = f.numbers.map((n) => ({ kind: n.kind, value: n.value }));
    const unit = lookups.units.find((u) => u.id === f.unitId);
    const checked = itemSaveCheck({
      item: {
        code: isNew ? f.code : detail.item.code,
        name: f.name,
        categoryId: f.categoryId || null,
        unitId: f.unitId || null,
        allowsFraction: unit?.allowsFraction ?? false,
        minQty: minQty ?? null,
        maxQty: maxQty ?? null,
      },
      thisYear: new Date().getFullYear(),
      identifiers: isNew ? [...sent, { kind: 'barcode', value: ownCode }] : sent,
      vehicles,
      prices: priceInput,
    });
    const found: Problems = {};
    for (const p of [...parsed, ...checked.problems]) {
      // The edit page can't change the code, so its problems (an imported code) are not this save's. On New item
      // the own barcode's row is the code's.
      if (p.at === 'code' && !isNew) continue;
      const at = isNew && p.at === `identifiers.${sent.length}` ? 'code' : p.at;
      if (!found[at]) found[at] = say(p);
    }
    setProblems(found);
    if (Object.keys(found).length > 0) return setTried((n) => n + 1);

    const prices = priceInput
      ? { tiers: priceValues as Record<string, number | null>, floor: floorValue ?? null }
      : null;
    const details = {
      name: checked.name,
      categoryId: f.categoryId,
      unitId: f.unitId,
      brandId: f.brandId || null,
      originId: f.originId || null,
      variant: text(f.variant),
      spec: text(f.spec),
      binLocation: text(f.binLocation),
      defaultSupplierId: f.defaultSupplierId || null,
      minQty: minQty ?? null,
      maxQty: maxQty ?? null,
      excludeFromReorder: f.excludeFromReorder,
    };
    setBusy(true);
    const r = isNew
      ? await api('POST', '/api/catalog/items', {
          code: checked.code,
          ...details,
          ...(prices ? { prices: prices.tiers } : {}),
          identifiers: sent,
          vehicles,
        })
      : await api('PUT', `/api/catalog/items/${encodeURIComponent(detail.item.id)}`, {
          rowVersion: detail.item.rowVersion,
          details,
          identifiers: sent,
          vehicles,
          ...(prices ? { prices: { ...prices, reason: f.reason || null, note: f.note.trim() || null } } : {}),
        });
    setBusy(false);
    if (r.status === 200 || r.status === 201) {
      if (!isNew) {
        notify.done(t('catalog.form.saved', { code: detail.item.code }));
        return guard.leave(href.item(detail.item.id));
      }
      notify.done(t('catalog.newItem.added', { code: checked.code }));
      if (!another) return guard.leave(href.item((r.body as { id: string }).id));
      // Create and add another: an empty form, keeping what the next item likely shares.
      const next: Form = {
        ...EMPTY,
        categoryId: f.categoryId,
        brandId: f.brandId,
        unitId: f.unitId,
        defaultSupplierId: f.defaultSupplierId,
      };
      setStart(next);
      setF(next);
      setProblems({});
      return;
    }
    // Problems with their place go to their fields; the rest (a stale save, one with no field) to a toast.
    const body = r.body as { error?: string; problems?: unknown[] } | null;
    const placed =
      r.status === 400 && body?.error === 'invalid' && Array.isArray(body.problems)
        ? (body.problems as { code: string; at?: string; item?: string }[]).filter(
            (p) => typeof p === 'object' && typeof p.at === 'string',
          )
        : [];
    const atField: Problems = {};
    const elsewhere: string[] = [];
    for (const p of placed) {
      if (fieldExists(p.at!)) atField[p.at!] ??= say(p);
      else elsewhere.push(say(p));
    }
    if (placed.length > 0) {
      setProblems(atField);
      setTried((n) => n + 1);
      if (elsewhere.length > 0) notify.problem(elsewhere.join(' '));
      return;
    }
    notify.problem(catalogRefusal(t, (k) => t(k) !== k, r.body));
  };
  /** A problem's place is a field on this form. */
  const fieldExists = (at: string) => {
    const [part, index, sub] = at.split('.');
    if (at === 'code' || part === 'details' || part === 'prices') return true;
    if (part === 'identifiers' && index !== undefined) return Number(index) < f.numbers.length;
    if (part === 'vehicles' && index !== undefined)
      return (
        Number(index) < f.vehicles.length && (sub === undefined || sub === 'yearFrom' || sub === 'yearTo')
      );
    return false;
  };

  const adder = (kind: 'brands' | 'origins' | 'makes'): ListPickerAdd => ({
    label: (name) => t(`catalog.form.add.${kind}`, { name }),
    add: async (name) => {
      const r = await api('POST', `/api/catalog/${kind}`, { name });
      if (r.status === 200 || r.status === 201) return r.body as { id: string; name: string };
      notify.problem(catalogRefusal(t, (k) => t(k) !== k, r.body));
      return null;
    },
  });

  // W2-55 (D-166): a category needs a code too, so its Add opens the category window with the typed name; the picker
  // waits for the window to close, with the new category or without one.
  const [addingCategory, setAddingCategory] = useState<{
    name: string;
    done: (added: ListPickerOption | null) => void;
  } | null>(null);
  const addCategory: ListPickerAdd = {
    label: (name) => t('catalog.form.add.categories', { name }),
    add: (name) => new Promise((done) => setAddingCategory({ name, done })),
  };
  const categoryDone = (added: ListPickerOption | null) => {
    addingCategory?.done(added);
    setAddingCategory(null);
  };

  // W2-25 (D-137): a size is text on the item, so it is its own id. The list is the sizes in use, and this item's
  // own size even when no other item has it; a new one needs nothing saved but the item.
  const sizes = useMemo(() => {
    const own = start.variant.trim();
    const all = own === '' || lookups.sizes.includes(own) ? lookups.sizes : [...lookups.sizes, own];
    return all.map((size) => ({ id: size, name: size }));
  }, [lookups.sizes, start.variant]);
  const addSize: ListPickerAdd = {
    label: (name) => t('catalog.form.add.sizes', { name }),
    add: (name) => Promise.resolve({ id: name, name }),
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) void submit();
  };
  const show = (minor: number | null) => (minor === null ? '—' : formatMoney(minor, m));
  const cancelTo = isNew ? href.items : href.item(detail.item.id);

  return (
    <>
      <PageHeader
        eyebrow={
          isNew ? (
            <Back to={href.items} />
          ) : (
            <Back to={href.item(detail.item.id)}>
              <span className="font-mono">{detail.item.code}</span> {detail.item.name}
            </Back>
          )
        }
        title={
          isNew ? (
            t('catalog.newItem.title')
          ) : (
            <span className="flex flex-wrap items-baseline gap-3">
              <span>{t('catalog.form.editTitle')}</span>
              <span className="font-mono">{detail.item.code}</span>
            </span>
          )
        }
        help={t('catalog.form.required')}
      />
      <form ref={form} className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        <Section title={t('catalog.form.basics')} help={t('catalog.form.basicsHelp')}>
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            <TextInput
              label={<Needed>{t('catalog.fields.code')}</Needed>}
              hint={isNew ? t('catalog.form.codeHint') : lock(t('catalog.form.codeLocked'))}
              error={wrong('code')}
              className="font-mono uppercase"
              disabled={!isNew}
              aria-required
              value={f.code}
              onChange={(e) => set('code', e.target.value, 'code')}
            />
            <TextInput
              label={<Needed>{t('catalog.fields.name')}</Needed>}
              error={wrong('details.name')}
              aria-required
              value={f.name}
              onChange={(e) => set('name', e.target.value, 'details.name')}
            />
            <ListPicker
              required
              label={t('catalog.fields.category')}
              options={lookups.categories}
              value={f.categoryId}
              error={wrong('details.categoryId')}
              onChange={(v) => set('categoryId', v, 'details.categoryId')}
              {...(lookups.can.editItems ? { onAdd: addCategory } : {})}
            />
            <ListPicker
              label={t('catalog.fields.brand')}
              options={lookups.brands}
              value={f.brandId}
              onChange={(v) => set('brandId', v)}
              {...(lookups.can.editItems ? { onAdd: adder('brands') } : {})}
            />
            <Select
              label={<Needed>{t('catalog.fields.unit')}</Needed>}
              placeholder="—"
              value={f.unitId}
              error={wrong('details.unitId')}
              onValueChange={(v) => set('unitId', v, 'details.unitId')}
              options={lookups.units.map((u) => ({ value: u.id, label: u.code }))}
            />
          </div>
        </Section>

        <Section title={t('catalog.form.description')} help={t('catalog.form.descriptionHelp')}>
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
            <ListPicker
              label={t('catalog.fields.variant')}
              options={sizes}
              value={f.variant}
              onChange={(v) => set('variant', v)}
              {...(lookups.can.editItems ? { onAdd: addSize } : {})}
            />
            <TextInput
              label={t('catalog.fields.spec')}
              value={f.spec}
              onChange={(e) => set('spec', e.target.value)}
            />
            <ListPicker
              label={t('catalog.fields.origin')}
              options={lookups.origins}
              value={f.originId}
              onChange={(v) => set('originId', v)}
              {...(lookups.can.editItems ? { onAdd: adder('origins') } : {})}
            />
          </div>
        </Section>

        <Section title={t('catalog.form.stock')} help={t('catalog.form.stockHelp')}>
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            <TextInput
              label={t('catalog.fields.bin')}
              value={f.binLocation}
              onChange={(e) => set('binLocation', e.target.value)}
            />
            <ListPicker
              label={t('catalog.fields.supplier')}
              options={lookups.suppliers}
              value={f.defaultSupplierId}
              onChange={(v) => set('defaultSupplierId', v)}
            />
            <TextInput
              label={t('catalog.fields.minQty')}
              error={wrong('details.minQty')}
              inputMode="decimal"
              value={f.minQty}
              onChange={(e) => set('minQty', e.target.value, 'details.minQty')}
            />
            <TextInput
              label={t('catalog.fields.maxQty')}
              error={wrong('details.maxQty')}
              inputMode="decimal"
              value={f.maxQty}
              onChange={(e) => set('maxQty', e.target.value, 'details.maxQty')}
            />
          </div>
          <Checkbox
            id="item-exclude-from-reorder"
            label={t('catalog.fields.excludeFromReorder')}
            checked={f.excludeFromReorder}
            onCheckedChange={(v) => set('excludeFromReorder', v)}
          />
        </Section>

        <Section title={t('catalog.form.prices')} help={t('catalog.form.pricesHelp')}>
          {!canPrice && (
            <p className="m-0 text-sm text-muted-foreground">
              {isNew ? t('catalog.newItem.ownerPrices') : t('catalog.item.pricesOwnerOnly')}
            </p>
          )}
          {(canPrice || !isNew) && (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-4">
              {lookups.tiers.map((x) => {
                const proposed =
                  isNew && x.code !== 'RETAIL' && !f.typedTiers.includes(x.code) && f.prices[x.code];
                return (
                  <TextInput
                    key={x.code}
                    label={x.name}
                    hint={proposed ? t('catalog.form.proposed') : undefined}
                    error={wrong(`prices.${x.code}`)}
                    inputMode="decimal"
                    disabled={!canPrice}
                    value={f.prices[x.code] ?? ''}
                    onChange={(e) => setPrice(x.code, e.target.value)}
                  />
                );
              })}
              {!isNew && (
                <TextInput
                  label={t('catalog.item.ownFloor')}
                  hint={t('catalog.form.floorHint')}
                  error={wrong('prices.floor')}
                  inputMode="decimal"
                  disabled={!canPrice}
                  value={f.floor}
                  onChange={(e) => {
                    clear('prices.floor');
                    set('floor', e.target.value);
                  }}
                />
              )}
            </div>
          )}
          {canPrice && goesDown && (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <Select
                label={t('catalog.item.reason')}
                placeholder="—"
                value={f.reason}
                error={wrong('prices.reason')}
                onValueChange={(v) => set('reason', v, 'prices.reason')}
                options={PRICE_REASONS.map((r) => ({ value: r, label: t(`catalog.reasons.${r}`) }))}
              />
              <TextInput
                label={t('catalog.item.note')}
                error={wrong('prices.note')}
                value={f.note}
                onChange={(e) => set('note', e.target.value, 'prices.note')}
              />
            </div>
          )}
          {detail && (
            <dl className="m-0 grid grid-cols-1 gap-3 text-sm md:grid-cols-3">
              {detail.cost && (
                <>
                  <Fact label={t('catalog.cost.average')} value={show(detail.cost.avgCost)} />
                  <Fact label={t('catalog.cost.last')} value={show(detail.cost.lastCost)} />
                </>
              )}
              <Fact
                label={t('catalog.page.floor')}
                value={show(detail.floor.effective)}
                note={t(`catalog.page.floorFrom.${detail.floor.source}`)}
              />
            </dl>
          )}
        </Section>

        <Section title={t('catalog.form.numbers')} help={t('catalog.form.numbersHelp')}>
          <TableBox>
            <Table aria-label={t('catalog.form.numbers')} className="min-w-[520px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-48">{t('catalog.item.kind')}</TableHead>
                  <TableHead>{t('catalog.item.value')}</TableHead>
                  <TableHead className="w-12" aria-label={t('catalog.item.remove')} />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row, n) => {
                  const at = numberAt(n);
                  const index = isNew ? n - 1 : n;
                  const put = (patch: Partial<{ kind: Kind; value: string }>) => {
                    clear(at);
                    set(
                      'numbers',
                      f.numbers.map((x, i) => (i === index ? { ...x, ...patch } : x)),
                    );
                  };
                  const noteId = `number-${n}-note`;
                  return (
                    <TableRow key={n}>
                      <TableCell className="align-top">
                        {row.own ? (
                          <TextBox
                            aria-label={t('catalog.form.kindOf', { n: n + 1 })}
                            value={t('catalog.kinds.barcode')}
                            disabled
                          />
                        ) : (
                          <Select
                            aria-label={t('catalog.form.kindOf', { n: n + 1 })}
                            value={row.kind}
                            onValueChange={(v) => put({ kind: v as Kind })}
                            options={KINDS.map((k) => ({ value: k, label: t(`catalog.kinds.${k}`) }))}
                          />
                        )}
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex flex-col gap-1">
                          <TextBox
                            aria-label={t('catalog.form.numberOf', { n: n + 1 })}
                            className="font-mono"
                            value={row.value}
                            disabled={row.own}
                            aria-invalid={wrong(at) ? true : undefined}
                            aria-describedby={wrong(at) || row.own ? noteId : undefined}
                            onChange={(e) => put({ value: e.target.value })}
                          />
                          <FieldNote
                            id={noteId}
                            hint={row.own ? t('catalog.form.ownBarcode') : undefined}
                            error={wrong(at)}
                          />
                        </div>
                      </TableCell>
                      <TableCell className="align-top">
                        {!row.own && (
                          <IconButton
                            icon={Trash2}
                            tone="danger"
                            label={`${t('catalog.item.remove')} ${row.value}`.trim()}
                            onClick={() => {
                              setProblems({});
                              set(
                                'numbers',
                                f.numbers.filter((_, i) => i !== index),
                              );
                            }}
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableBox>
          <div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              icon={Plus}
              onClick={() => set('numbers', [...f.numbers, { kind: 'oem', value: '' }])}
            >
              {t('catalog.form.addNumber')}
            </Button>
          </div>
        </Section>

        <Section title={t('catalog.form.vehicles')} help={t('catalog.form.vehiclesHelp')}>
          {f.vehicles.length > 0 && (
            <TableBox>
              <Table aria-label={t('catalog.form.vehicles')} className="min-w-[640px]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-48">{t('catalog.fields.make')}</TableHead>
                    <TableHead>{t('catalog.fields.model')}</TableHead>
                    <TableHead className="w-24">{t('catalog.fields.yearFrom')}</TableHead>
                    <TableHead className="w-24">{t('catalog.fields.yearTo')}</TableHead>
                    <TableHead>{t('catalog.fields.note')}</TableHead>
                    <TableHead className="w-12" aria-label={t('catalog.item.remove')} />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {f.vehicles.map((v, n) => {
                    const put = (patch: Partial<Vehicle>, at?: string) => {
                      if (at) clear(at);
                      clear(`vehicles.${n}`);
                      set(
                        'vehicles',
                        f.vehicles.map((x, i) => (i === n ? { ...x, ...patch } : x)),
                      );
                    };
                    const year = (key: 'yearFrom' | 'yearTo', label: string) => {
                      const at = `vehicles.${n}.${key}`;
                      return (
                        <div className="flex flex-col gap-1">
                          <TextBox
                            aria-label={label}
                            inputMode="numeric"
                            value={v[key]}
                            aria-invalid={wrong(at) ? true : undefined}
                            aria-describedby={wrong(at) ? `${at}-note` : undefined}
                            onChange={(e) => put({ [key]: e.target.value }, at)}
                          />
                          <FieldNote id={`${at}-note`} error={wrong(at)} />
                        </div>
                      );
                    };
                    return (
                      <TableRow key={n}>
                        <TableCell className="align-top">
                          <ListPicker
                            hideLabel
                            label={t('catalog.form.makeOf', { n: n + 1 })}
                            options={lookups.makes}
                            value={v.makeId}
                            error={wrong(`vehicles.${n}`)}
                            onChange={(id) => put({ makeId: id })}
                            {...(lookups.can.editItems ? { onAdd: adder('makes') } : {})}
                          />
                        </TableCell>
                        <TableCell className="align-top">
                          <TextBox
                            aria-label={t('catalog.form.modelOf', { n: n + 1 })}
                            value={v.model}
                            onChange={(e) => put({ model: e.target.value })}
                          />
                        </TableCell>
                        <TableCell className="align-top">
                          {year('yearFrom', t('catalog.form.yearFromOf', { n: n + 1 }))}
                        </TableCell>
                        <TableCell className="align-top">
                          {year('yearTo', t('catalog.form.yearToOf', { n: n + 1 }))}
                        </TableCell>
                        <TableCell className="align-top">
                          <TextBox
                            aria-label={t('catalog.form.noteOf', { n: n + 1 })}
                            value={v.note}
                            onChange={(e) => put({ note: e.target.value })}
                          />
                        </TableCell>
                        <TableCell className="align-top">
                          <IconButton
                            icon={Trash2}
                            tone="danger"
                            label={`${t('catalog.item.remove')} ${v.model}`.trim()}
                            onClick={() => {
                              setProblems({});
                              set(
                                'vehicles',
                                f.vehicles.filter((_, i) => i !== n),
                              );
                            }}
                          />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableBox>
          )}
          <div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              icon={Plus}
              onClick={() =>
                set('vehicles', [
                  ...f.vehicles,
                  { makeId: NONE, model: '', yearFrom: '', yearTo: '', note: '' },
                ])
              }
            >
              {t('catalog.form.addVehicle')}
            </Button>
          </div>
        </Section>

        <ActionBar label={t('catalog.form.actions')}>
          <span role="status" className="text-sm font-medium text-warn">
            {dirty ? t('catalog.form.unsaved') : ''}
          </span>
          <span className="flex flex-1 flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" icon={X} onClick={() => guard.ask(cancelTo)}>
              {t('catalog.form.cancel')}
            </Button>
            {isNew ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  icon={Plus}
                  disabled={busy}
                  onClick={() => void submit(true)}
                >
                  {t('catalog.form.createAnother')}
                </Button>
                <Button type="submit" icon={Plus} disabled={busy}>
                  {t('catalog.form.create')}
                </Button>
              </>
            ) : (
              <Button type="submit" icon={Save} disabled={busy}>
                {t('catalog.form.save')}
              </Button>
            )}
          </span>
        </ActionBar>
      </form>
      {/* Beside the form, not in it: its Add must not also save the item (see CategoryDialog). */}
      {addingCategory && (
        <CategoryDialog
          api={api}
          category={null}
          name={addingCategory.name}
          can={lookups.can}
          onClose={() => categoryDone(null)}
          onDone={categoryDone}
        />
      )}
      <ConfirmDialog
        open={guard.asking !== null}
        onOpenChange={(open) => !open && guard.stay()}
        title={t('catalog.form.discardTitle')}
        actionLabel={t('catalog.form.discard')}
        cancelLabel={t('catalog.form.keep')}
        tone="danger"
        busy={false}
        onConfirm={() => guard.asking !== null && guard.leave(guard.asking)}
      >
        {t('catalog.form.discardText')}
      </ConfirmDialog>
    </>
  );
}

function lock(words: string) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Lock aria-hidden="true" className="size-3.5" />
      {words}
    </span>
  );
}

/** A figure beside the prices: average cost, last purchase, the counter's floor. */
export function Fact({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className={FIELD_LABEL}>{label}</dt>
      <dd className="m-0 tabular-nums">{value}</dd>
      {note && <dd className="m-0 text-[12.5px] text-muted-foreground">{note}</dd>}
    </div>
  );
}
