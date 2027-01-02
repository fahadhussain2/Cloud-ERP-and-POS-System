import type { CatalogDataset } from '@erp/contracts';
import { money, normalizeIdentifier, type Money, type NewLine, type Qty } from '@erp/domain';

import type { LineItem } from '../bill/open-bill';
import { sortRows, type Sort, type SortBy } from './sort';

// The counter's omni-search (POS-02, CAT-02, POS spec §9, W1-03): an in-memory index of the local catalog, inside the
// database worker. Loaded at start-up from SQLite and patched with every pulled page; search() answers from memory.
// Pure and deterministic: no clock, no I/O.

export type CatalogChanges = Partial<Record<CatalogDataset, Record<string, unknown>[]>>;

export interface Vehicle {
  make: string | null;
  model: string | null;
  yearFrom: number | null;
  yearTo: number | null;
}

/** An item's quantity in one of the branch's shown locations (W1-27): the Shop or the Godown, in thousandths. */
export interface StockQty {
  locationId: string;
  name: string;
  kind: 'shop' | 'storage';
  qty: Qty;
}

export interface SearchResult {
  id: string;
  code: string;
  name: string;
  variant: string | null;
  spec: string | null;
  /** The first OEM number (the primary one if marked). */
  oem: string | null;
  /** The first vehicle tag. */
  vehicle: Vehicle | null;
  /** The Stock position's columns (W2-48, owner 13 Dec): the lookups' names, the unit's code, every vehicle tag. */
  brand: string | null;
  category: string | null;
  origin: string | null;
  unit: string | null;
  vehicles: Vehicle[];
  bin: string | null;
  status: string;
  /** Minor units in the requested tier (default: the default tier), or the default tier's when it has none there. */
  price: number | null;
  /** 1 exact code or barcode · 2 exact identifier · 3 identifier prefix · 4 words · 5 words and the code's letters. */
  rank: 1 | 2 | 3 | 4 | 5;
  /** The unit allows fractions (METER, FOOT, LITRE): its stock shows decimals. */
  fraction: boolean;
  /** The Shop first, then the Godown (W1-27); filled in by the database worker, empty before the first pull. */
  stock: StockQty[];
}

export interface Tier {
  id: string;
  code: string;
  name: string;
  isDefault: boolean;
}

/** What adding an item to a bill needs (POS spec §10): the domain's new line, and what the line shows. Its rack is for
 * the pick list (W2-28), read when it prints; the bill never keeps it. */
export type BillItem = NewLine & LineItem & { bin?: string | null };

export interface SearchOptions {
  tierId?: string;
  limit?: number;
}

/** The Stock position's rows, and how many items were found in all (D-179). */
export interface Position {
  items: SearchResult[];
  total: number;
}

type Row = Record<string, unknown>;

interface Entry {
  id: string;
  code: string;
  /** The code as identifiers are compared, for the letters it starts with. */
  codeKey: string;
  name: string;
  active: boolean;
  /** Every word an item can be found by: name, variant, spec, brand, origin, category, vehicle make and model. */
  words: string[];
  /** The marks in its name and variant, without their slash: F/R and FR are both FR. */
  marks: ReadonlySet<string>;
  /** Vehicle tag year ranges, open ends as ±Infinity. */
  years: [number, number][];
}

const LIMIT = 50;
/** Rank 3 only for text that looks like a part number: a digit and at least this many characters. */
const PREFIX_MIN = 4;
const YEAR = /^(19|20)\d\d$/;
/** Rank 5: a word that may be the letters a code starts with. Fewer letters would mix several groups (D-168). */
const CODE_LETTERS = /^\p{L}{4,}$/u;

/** Pulled text, or a number as text (ids and codes are text; anything else is no value). */
const text = (v: unknown): string | null =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : null;
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
/** Words for matching: upper case, split on anything that is not a letter or digit. */
const tokens = (s: string | null): string[] =>
  s
    ? s
        .toUpperCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean)
    : [];
/**
 * A mark: one or two letters on each side of one slash (F/R front right, L/H left hand, H/B high beam). It is one word.
 * Split like the rest, its letters would start any word: F/R found the front left too, by FX and by RIGHT in the
 * category's name.
 */
const MARK = /(?<![\p{L}\p{N}/])(\p{L}{1,2})\/(\p{L}{1,2})(?![\p{L}\p{N}/])/gu;
const marksIn = (s: string): string[] => [...s.toUpperCase().matchAll(MARK)].map((m) => `${m[1]}${m[2]}`);

const DATASETS = [
  'price_tiers',
  'units',
  'categories',
  'brands',
  'origins',
  'vehicle_makes',
  'items',
  'item_identifiers',
  'item_compatibility',
  'item_prices',
  'item_floors',
] as const satisfies readonly CatalogDataset[];
/** Lookups whose names are words of many items: a change rebuilds every item's words. */
const LOOKUPS: ReadonlySet<CatalogDataset> = new Set(['categories', 'brands', 'origins', 'vehicle_makes']);
/** Rows that belong to an item. */
const PER_ITEM: ReadonlySet<CatalogDataset> = new Set([
  'item_identifiers',
  'item_compatibility',
  'item_prices',
]);

export class SearchIndex {
  private readonly rows = Object.fromEntries(DATASETS.map((d) => [d, new Map<string, Row>()])) as Record<
    CatalogDataset,
    Map<string, Row>
  >;
  /** item id → ids of its identifiers, vehicle tags and prices. */
  private readonly byItem = Object.fromEntries(
    [...PER_ITEM].map((d) => [d, new Map<string, Set<string>>()]),
  ) as Record<CatalogDataset, Map<string, Set<string>>>;
  private readonly entries = new Map<string, Entry>();
  private readonly dirty = new Set<string>();
  private allDirty = false;
  /** Rebuilt on the next search after identifiers or items change. */
  private keys: {
    exactCode: Map<string, Set<string>>;
    exactOther: Map<string, Set<string>>;
    sorted: [key: string, itemId: string][];
  } | null = null;

  /** Live items. */
  get size(): number {
    return this.rows.items.size;
  }

  /** Adds, changes and removes rows (a pulled page, or the whole local catalog at start-up). */
  apply(changes: CatalogChanges): void {
    for (const d of DATASETS) {
      const list = changes[d];
      if (!list?.length) continue;
      for (const r of list) this.applyRow(d, r);
      if (LOOKUPS.has(d)) this.allDirty = true;
      if (d === 'items' || d === 'item_identifiers') this.keys = null;
    }
  }

  private applyRow(d: CatalogDataset, r: Row): void {
    // An item's floor is keyed by the item (W1-14).
    const id = String(r[d === 'item_floors' ? 'item_id' : 'id']);
    const map = this.rows[d];
    const before = map.get(id);
    const removed = r['deleted_at'] !== null && r['deleted_at'] !== undefined;
    if (removed) map.delete(id);
    else map.set(id, r);
    if (PER_ITEM.has(d)) {
      const links = this.byItem[d];
      const oldItem = text(before?.['item_id']);
      if (oldItem) {
        links.get(oldItem)?.delete(id);
        this.dirty.add(oldItem);
      }
      const item = text(r['item_id']);
      if (!removed && item) {
        let set = links.get(item);
        if (!set) links.set(item, (set = new Set()));
        set.add(id);
        this.dirty.add(item);
      }
    }
    if (d === 'items') {
      if (removed) this.entries.delete(id);
      this.dirty.add(id);
    }
  }

  private related(d: CatalogDataset, itemId: string): Row[] {
    const ids = this.byItem[d].get(itemId);
    if (!ids) return [];
    const out: Row[] = [];
    for (const id of [...ids].sort()) {
      const r = this.rows[d].get(id);
      if (r) out.push(r);
    }
    return out;
  }

  private lookupName(d: CatalogDataset, id: unknown): string | null {
    const key = text(id);
    return key ? text(this.rows[d].get(key)?.['name']) : null;
  }

  private buildEntry(item: Row): Entry {
    const id = String(item['id']);
    const name = String(item['name']);
    const words = new Set<string>();
    const add = (s: string | null) => tokens(s).forEach((w) => words.add(w));
    add(name);
    const variant = text(item['variant']);
    add(variant);
    // A name may also write its mark without the slash, and it is found either way.
    const marks = new Set<string>();
    for (const s of [name, variant ?? '']) {
      for (const m of marksIn(s)) marks.add(m);
      for (const w of tokens(s)) if (w.length === 2) marks.add(w);
    }
    for (const m of marks) words.add(m);
    add(text(item['spec']));
    add(this.lookupName('brands', item['brand_id']));
    add(this.lookupName('origins', item['origin_id']));
    add(this.lookupName('categories', item['category_id']));
    const years: [number, number][] = [];
    for (const v of this.related('item_compatibility', id)) {
      add(this.lookupName('vehicle_makes', v['make_id']));
      add(text(v['model']));
      const from = num(v['year_from']);
      const to = num(v['year_to']);
      if (from !== null || to !== null) years.push([from ?? -Infinity, to ?? Infinity]);
    }
    return {
      id,
      code: String(item['code']),
      codeKey: normalizeIdentifier(String(item['code'])),
      name,
      active: item['status'] === 'active',
      words: [...words],
      marks,
      years,
    };
  }

  /** Brings the per-item words and the identifier keys up to date (lazily: once after a batch of patches). */
  private refresh(): void {
    if (this.allDirty) {
      this.entries.clear();
      for (const item of this.rows.items.values())
        this.entries.set(String(item['id']), this.buildEntry(item));
      this.allDirty = false;
      this.dirty.clear();
    } else if (this.dirty.size) {
      for (const id of this.dirty) {
        const item = this.rows.items.get(id);
        if (item) this.entries.set(id, this.buildEntry(item));
        else this.entries.delete(id);
      }
      this.dirty.clear();
    }
    if (!this.keys) {
      const exactCode = new Map<string, Set<string>>();
      const exactOther = new Map<string, Set<string>>();
      const sorted: [string, string][] = [];
      const put = (map: Map<string, Set<string>>, key: string, itemId: string) => {
        let set = map.get(key);
        if (!set) map.set(key, (set = new Set()));
        set.add(itemId);
      };
      for (const item of this.rows.items.values()) {
        const key = normalizeIdentifier(String(item['code']));
        put(exactCode, key, String(item['id']));
        sorted.push([key, String(item['id'])]);
      }
      for (const x of this.rows.item_identifiers.values()) {
        const itemId = String(x['item_id']);
        if (!this.rows.items.has(itemId)) continue;
        const key = String(x['normalized_value']);
        put(x['kind'] === 'barcode' ? exactCode : exactOther, key, itemId);
        sorted.push([key, itemId]);
      }
      sorted.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      this.keys = { exactCode, exactOther, sorted };
    }
  }

  private defaultTier(): string | null {
    for (const t of this.rows.price_tiers.values()) if (t['is_default']) return String(t['id']);
    return null;
  }

  /** The price tiers, in their order, for the tier picker (POS spec §10). */
  tiers(): Tier[] {
    return [...this.rows.price_tiers.values()]
      .sort((a, b) => Number(a['sort']) - Number(b['sort']))
      .map((t) => ({
        id: String(t['id']),
        code: String(t['code']),
        name: String(t['name']),
        isDefault: Boolean(t['is_default']),
      }));
  }

  /** An item's price in `tier`, or the default tier's if it has none there (POS spec §10); null when it has neither. */
  private priceIn(itemId: string, tier: string | null): Money | null {
    const prices = this.related('item_prices', itemId);
    const p =
      prices.find((x) => x['tier_id'] === tier) ?? prices.find((x) => x['tier_id'] === this.defaultTier());
    return p ? money(p['price'] as number | string) : null;
  }

  /** An item as a bill line takes it: its list price in `tierId`, its floor, its unit and whether that allows fractions. */
  billItem(itemId: string, tierId: string | null): BillItem | null {
    const item = this.rows.items.get(itemId);
    if (!item) return null;
    const unit = this.rows.units.get(String(item['unit_id']));
    // Its own floor, else the floor from cost, else none: the list price is then the floor (D-092, W1-14).
    const floor = item['floor_price'] ?? this.rows.item_floors.get(itemId)?.['floor'];
    return {
      itemId,
      code: String(item['code']),
      name: String(item['name']),
      variant: text(item['variant']),
      spec: text(item['spec']),
      list: this.priceIn(itemId, tierId ?? this.defaultTier()),
      floor: floor === null || floor === undefined ? null : money(floor as number | string),
      allowsFraction: Boolean(unit?.['allows_fraction']),
      unit: unit ? String(unit['code']) : null,
      bin: text(item['bin_location']),
    };
  }

  /** The list prices of these items in another tier, for a tier change (null = no price there or in the default). */
  tierPrices(itemIds: readonly string[], tierId: string): Record<string, Money | null> {
    return Object.fromEntries(itemIds.map((id) => [id, this.priceIn(id, tierId)]));
  }

  /** Builds what the next search needs now (after start-up or a complete pull), so the first key press is fast. */
  warm(): void {
    this.refresh();
  }

  search(input: string, opts: SearchOptions = {}): SearchResult[] {
    const { found, best } = this.matches(input);
    const tier = opts.tierId ?? this.defaultTier();
    return found.slice(0, opts.limit ?? LIMIT).map((e) => this.result(e, best.get(e.id)!, tier));
  }

  /**
   * The Stock position (D-179): what search() finds, at the default tier's price, sorted by a column (null: the best
   * match) before the cut. Stock and cost are not in the index: `stored` gives them for the items asked for.
   */
  position(
    input: string,
    sort: Sort | null,
    stored: (by: 'stock' | 'cost', itemIds: string[]) => ReadonlyMap<string, number>,
  ): Position {
    const { found, best } = this.matches(input);
    const tier = this.defaultTier();
    const sorted = sort ? sortRows(found, this.valueOf(sort.by, found, tier, stored), sort.up) : found;
    return {
      items: sorted.slice(0, LIMIT).map((e) => this.result(e, best.get(e.id)!, tier)),
      total: found.length,
    };
  }

  /** Every item the text finds, by its id, with its rank: Find bill lists the ones that were sold (W2-77, D-186). */
  matched(input: string): ReadonlyMap<string, SearchResult['rank']> {
    return this.ranked(input);
  }

  /** What an item is called, without its prices and stock; null when the counter doesn't have it. */
  named(itemId: string): Pick<SearchResult, 'code' | 'name' | 'variant'> | null {
    const item = this.rows.items.get(itemId);
    return item === undefined
      ? null
      : { code: String(item['code']), name: String(item['name']), variant: text(item['variant']) };
  }

  /** What a column compares. */
  private valueOf(
    by: SortBy,
    found: readonly Entry[],
    tier: string | null,
    stored: (by: 'stock' | 'cost', itemIds: string[]) => ReadonlyMap<string, number>,
  ): (e: Entry) => string | number | null | undefined {
    const field = (e: Entry, name: string) => this.rows.items.get(e.id)?.[name];
    switch (by) {
      case 'item':
        return (e) => e.name;
      case 'stock':
      case 'cost': {
        const values = stored(
          by,
          found.map((e) => e.id),
        );
        return (e) => values.get(e.id);
      }
      case 'sale':
        return (e) => this.priceIn(e.id, tier);
      case 'rack':
        return (e) => text(field(e, 'bin_location'));
      case 'brand':
        return (e) => this.lookupName('brands', field(e, 'brand_id'));
      case 'category':
        return (e) => this.lookupName('categories', field(e, 'category_id'));
      case 'fits':
        // The first vehicle, the one the row shows.
        return (e) => {
          const v = this.related('item_compatibility', e.id)[0];
          if (!v) return null;
          const parts = [
            this.lookupName('vehicle_makes', v['make_id']),
            text(v['model']),
            text(v['year_from']),
          ];
          return parts.filter(Boolean).join(' ');
        };
    }
  }

  /** Every item the text finds, the best match first, and each one's rank. */
  private matches(input: string): { found: Entry[]; best: ReadonlyMap<string, SearchResult['rank']> } {
    const best = this.ranked(input);
    const found: Entry[] = [];
    for (const id of best.keys()) {
      const e = this.entries.get(id);
      if (e) found.push(e);
    }
    // Shorter names first, except in rank 5: a group found by its code reads in the order of the codes.
    found.sort(
      (a, b) =>
        best.get(a.id)! - best.get(b.id)! ||
        Number(b.active) - Number(a.active) ||
        (best.get(a.id) === 5 ? 0 : a.name.length - b.name.length) ||
        (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
    );
    return { found, best };
  }

  /** The rank of every item the text finds, in no order. */
  private ranked(input: string): Map<string, SearchResult['rank']> {
    const best = new Map<string, SearchResult['rank']>();
    if (tokens(input).length === 0) return best;
    this.refresh();
    const keys = this.keys!;
    const hit = (itemId: string, rank: SearchResult['rank']) => {
      const was = best.get(itemId);
      if (was === undefined || rank < was) best.set(itemId, rank);
    };

    // 1–3: the whole text as an identifier (a scanned label, an OEM number typed any way).
    const key = normalizeIdentifier(input);
    for (const id of keys.exactCode.get(key) ?? []) hit(id, 1);
    for (const id of keys.exactOther.get(key) ?? []) hit(id, 2);
    if (key.length >= PREFIX_MIN && /\d/.test(key)) {
      const sorted = keys.sorted;
      let lo = 0;
      let hi = sorted.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (sorted[mid]![0] < key) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; i < sorted.length && sorted[i]![0].startsWith(key); i++) hit(sorted[i]![1], 3);
    }

    // 4 and 5, by words. A mark is looked for whole; when no item has it, its letters start words like any others.
    const marks = marksIn(input);
    if (marks.length === 0 || !this.byWords(tokens(input.toUpperCase().replace(MARK, ' ')), marks, best, hit))
      this.byWords(tokens(input), [], best, hit);
    return best;
  }

  /**
   * Ranks 4 and 5, for the items not in `best` yet; false when there are none.
   * 4: every word starts a word of the item, or is a year inside one of its vehicle tags, and it has every mark.
   * 5: the same, but at least one word is only the letters the item's own code starts with (D-168).
   */
  private byWords(
    words: readonly string[],
    marks: readonly string[],
    best: ReadonlyMap<string, SearchResult['rank']>,
    hit: (itemId: string, rank: SearchResult['rank']) => void,
  ): boolean {
    // Plain loops: this runs for every item on every key press.
    const years = words.map((w) => (YEAR.test(w) ? Number(w) : null));
    const letters = words.map((w) => CODE_LETTERS.test(w));
    let any = false;
    for (const e of this.entries.values()) {
      if (best.has(e.id)) continue;
      let all = true;
      let byCode = false;
      for (let i = 0; i < marks.length && all; i++) all = e.marks.has(marks[i]!);
      for (let i = 0; i < words.length && all; i++) {
        const w = words[i]!;
        all = false;
        for (let j = 0; j < e.words.length && !all; j++) all = e.words[j]!.startsWith(w);
        const y = years[i];
        if (!all && y !== null && y !== undefined)
          for (let j = 0; j < e.years.length && !all; j++) all = e.years[j]![0] <= y && y <= e.years[j]![1];
        if (!all && letters[i] && e.codeKey.startsWith(w)) all = byCode = true;
      }
      if (!all) continue;
      any = true;
      hit(e.id, byCode ? 5 : 4);
    }
    return any;
  }

  private result(e: Entry, rank: SearchResult['rank'], tier: string | null): SearchResult {
    const item = this.rows.items.get(e.id)!;
    const oems = this.related('item_identifiers', e.id).filter((x) => x['kind'] === 'oem');
    const oem = oems.find((x) => x['is_primary']) ?? oems[0];
    const vehicles = this.related('item_compatibility', e.id).map((v) => ({
      make: this.lookupName('vehicle_makes', v['make_id']),
      model: text(v['model']),
      yearFrom: num(v['year_from']),
      yearTo: num(v['year_to']),
    }));
    const unit = this.rows.units.get(String(item['unit_id']));
    return {
      id: e.id,
      code: e.code,
      name: e.name,
      variant: text(item['variant']),
      spec: text(item['spec']),
      oem: text(oem?.['value']),
      vehicle: vehicles[0] ?? null,
      brand: this.lookupName('brands', item['brand_id']),
      category: this.lookupName('categories', item['category_id']),
      origin: this.lookupName('origins', item['origin_id']),
      unit: unit ? text(unit['code']) : null,
      vehicles,
      bin: text(item['bin_location']),
      status: String(item['status']),
      price: this.priceIn(e.id, tier),
      rank,
      fraction: Boolean(unit?.['allows_fraction']),
      stock: [],
    };
  }
}
