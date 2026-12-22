import { z } from 'zod';

// Catalog maintenance in the back office (W1-15 plan; CAT-01…CAT-05, CAT-07). Money in paisa and quantities in
// thousandths, as integers (CLAUDE.md rule 1). A row version is a decimal string (bigint).

const Id = z.uuid();
const RowVersion = z.string().regex(/^\d+$/);
const Text = (max: number) =>
  z
    .string()
    .max(max)
    .transform((s) => (s.trim() === '' ? null : s.trim()))
    .nullable();
const Thousandths = z.number().int().nullable();
const Paisa = z.number().nullable();

export const ItemStatus = z.enum(['active', 'dormant', 'discontinued']);
export type ItemStatus = z.infer<typeof ItemStatus>;

/** An item's details: everything but its code (never changes) and its status (W2-24: Deactivate only). */
const DetailFields = {
  name: z.string().max(200),
  categoryId: Id,
  unitId: Id,
  brandId: Id.nullable(),
  originId: Id.nullable(),
  variant: Text(60),
  spec: Text(60),
  binLocation: Text(40),
  defaultSupplierId: Id.nullable(),
  minQty: Thousandths,
  maxQty: Thousandths,
  excludeFromReorder: z.boolean(),
};
const ItemFields = { ...DetailFields, status: ItemStatus };

export const IdentifierKind = z.enum(['barcode', 'oem', 'alternate', 'supplier_ref']);
const Identifiers = z.array(z.strictObject({ kind: IdentifierKind, value: z.string().max(60) })).max(50);

export const VehicleTag = z.strictObject({
  makeId: Id.nullable(),
  model: Text(60),
  yearFrom: z.number().int().nullable(),
  yearTo: z.number().int().nullable(),
  note: Text(120),
});
const Vehicles = z.array(VehicleTag).max(50);

/**
 * A new item; `prices` only with cat.price.edit (owner answer 3). Unknown fields are refused. Its own barcode (the
 * code) is added by the server; `identifiers` and `vehicles` are the others (W2-24).
 */
export const CreateItemRequest = z
  .strictObject({
    code: z.string().max(40),
    ...ItemFields,
    prices: z.record(z.string(), Paisa),
    identifiers: Identifiers,
    vehicles: Vehicles,
  })
  .partial()
  .required({ code: true, name: true, categoryId: true, unitId: true });
export type CreateItemRequest = z.infer<typeof CreateItemRequest>;

const Prices = {
  tiers: z.record(z.string(), Paisa),
  floor: Paisa,
  reason: z.string().max(40).nullable().optional(),
  note: z.string().max(200).nullable().optional(),
};

/**
 * The whole item in one Save, one transaction (W2-24, D-136): every detail but the code and the status, the
 * identifiers, the vehicles and, only with cat.price.edit, the prices (left out when none changed).
 */
export const SaveItemRequest = z.strictObject({
  rowVersion: RowVersion,
  details: z.strictObject(DetailFields),
  identifiers: Identifiers,
  vehicles: Vehicles,
  prices: z.strictObject(Prices).optional(),
});
export type SaveItemRequest = z.infer<typeof SaveItemRequest>;

/** Deactivate or make active again (W2-24): the status changes only here. */
export const SetItemStatusRequest = z.strictObject({ rowVersion: RowVersion, status: ItemStatus });
export type SetItemStatusRequest = z.infer<typeof SetItemStatusRequest>;

/**
 * A save refused (400 `invalid`): every problem at once, each at its place on the form (see `PlacedProblem` in
 * @erp/domain), plus `code_taken` (at `code`) and `barcode_taken` (at `identifiers.<row>`, with the item that
 * has it).
 */
export interface ItemSaveRefusal {
  error: 'invalid';
  problems: { code: string; at: string; item?: string }[];
}

/**
 * A new category (W2-55, D-166). What is wrong with a field is the domain's `categoryProblems`, answered at the field.
 * The margin needs cat.price.edit; left out, the category starts at 5 %.
 */
export const CreateCategoryRequest = z.strictObject({
  code: z.string().max(200),
  name: z.string().max(200),
  floorMarginBp: z.number().nullable().optional(),
});
export type CreateCategoryRequest = z.infer<typeof CreateCategoryRequest>;

/** What changed: the name (cat.item.edit), the margin (cat.price.edit) or both. The code never changes. */
export const UpdateCategoryRequest = z
  .strictObject({
    rowVersion: RowVersion,
    name: z.string().max(200).optional(),
    floorMarginBp: z.number().nullable().optional(),
  })
  .refine((b) => b.name !== undefined || b.floorMarginBp !== undefined);
export type UpdateCategoryRequest = z.infer<typeof UpdateCategoryRequest>;

/** The category just added. */
export interface CategoryAdded {
  id: string;
  code: string;
  name: string;
}

/**
 * A category refused (400 `invalid`): every problem at its field, plus `category_code_taken` (at `code`) and
 * `category_name_taken` (at `name`), each with the category that has it.
 */
export interface CategoryRefusal {
  error: 'invalid';
  problems: { code: string; at: string; category?: { code: string; name: string } }[];
}

/** A brand, origin or vehicle make added while editing an item. */
export const AddNameRequest = z.strictObject({ name: z.string().trim().min(1).max(60) });

/** An item's stock against its minimum (W1-26): out at 0 or below, low at or below the minimum, else ok. */
export type StockLevel = 'out' | 'low' | 'ok';
/** The items list's level filter: `below` is any shown location below zero (INV-03). */
export const ITEM_LEVEL_FILTERS = ['low', 'out', 'below'] as const;
export type ItemLevelFilter = (typeof ITEM_LEVEL_FILTERS)[number];

export interface ItemRow {
  id: string;
  code: string;
  name: string;
  brand: string | null;
  category: string;
  status: ItemStatus;
  retail: number | null;
  /** The unit's code (PCS, SET, METER), and whether it allows fractions. */
  unit: string;
  fraction: boolean;
  /** Thousandths per shown location id (`ItemList.locations`); a location with no balance is left out. */
  stock: Record<string, number>;
  /** On Shop + Godown (the shown locations) against `items.min_qty`. */
  level: StockLevel;
  /** Only with cost.view: the average cost (null = none yet) and the stock value of the shown locations. */
  avgCost?: number | null;
  value?: number;
}
export interface ItemList {
  items: ItemRow[];
  total: number;
  /** The shop- and storage-kind locations, the shop first (W1-26): the list's quantity columns. */
  locations: { id: string; name: string }[];
  /** Only with cost.view: the stock value of every item the search matches, not only this page. */
  totalValue?: number;
}

export interface ItemDetail {
  item: {
    id: string;
    code: string;
    name: string;
    categoryId: string;
    unitId: string;
    brandId: string | null;
    originId: string | null;
    variant: string | null;
    spec: string | null;
    binLocation: string | null;
    defaultSupplierId: string | null;
    minQty: number | null;
    maxQty: number | null;
    excludeFromReorder: boolean;
    status: ItemStatus;
    rowVersion: string;
    updatedAt: string;
    updatedBy: string | null;
  };
  identifiers: { kind: z.infer<typeof IdentifierKind>; value: string; isPrimary: boolean }[];
  vehicles: {
    makeId: string | null;
    model: string | null;
    yearFrom: number | null;
    yearTo: number | null;
    note: string | null;
  }[];
  /** Paisa per tier code; null = no price. */
  prices: Record<string, number | null>;
  /** What the counter uses (D-092, D-101): the item's own floor, else cost + margin, else the list price. */
  floor: {
    own: number | null;
    fromCost: number | null;
    effective: number | null;
    source: 'item' | 'cost' | 'list';
  };
  /**
   * The stock in the shop- and storage-kind locations (Shop, Godown), each listed even at 0, in thousandths; the
   * total and its level as on the items list (W1-26).
   */
  stock: { locations: { id: string; name: string; qty: number }[]; total: number; level: StockLevel };
  /** The last change of the status (from the audit log), or null when there was none (W2-24). */
  statusSince: { at: string; by: string | null } | null;
  /** Only with cost.view; `value` = the stock above at the average cost, as on the items list. */
  cost?: {
    avgCost: number | null;
    lastCost: number | null;
    lastSupplier: string | null;
    lastReceiptAt: string | null;
    value: number;
  };
  /** Newest first. */
  history: {
    target: string;
    old: number | null;
    new: number | null;
    source: string;
    reason: string | null;
    note: string | null;
    by: string | null;
    at: string;
  }[];
}

export interface CatalogLookups {
  categories: {
    id: string;
    code: string;
    name: string;
    parentId: string | null;
    floorMarginBp: number | null;
    rowVersion: string;
  }[];
  units: { id: string; code: string; name: string; allowsFraction: boolean }[];
  brands: { id: string; name: string }[];
  origins: { id: string; name: string }[];
  makes: { id: string; name: string }[];
  /** The sizes on the shop's items, each once, trimmed and sorted (W2-25, D-137): an item's size is text, not a list. */
  sizes: string[];
  tiers: { id: string; code: string; name: string }[];
  suppliers: { id: string; code: string; name: string }[];
  /** The shop is marked live (D-101); until then the final import overwrites the catalog (owner answer 1). */
  live: boolean;
  /** How the shop writes money (CLAUDE.md rule 10). */
  money: { locale: string; currency: string; minorUnits: number };
  /** printLabels: cat.label.print, a relabel from the items list (W1-17). */
  can: {
    editItems: boolean;
    editPrices: boolean;
    viewCost: boolean;
    printLabels: boolean;
    /** Can open the stock card (inv.transfer, inv.adjust or cost.view), so the list links its quantities. */
    stockCard: boolean;
  };
}
