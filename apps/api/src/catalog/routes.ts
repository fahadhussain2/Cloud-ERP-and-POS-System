import {
  AddNameRequest,
  CreateItemRequest,
  ITEM_LEVEL_FILTERS,
  SaveItemRequest,
  SetIdentifiersRequest,
  SetItemStatusRequest,
  SetPricesRequest,
  SetVehiclesRequest,
  UpdateCategoryRequest,
  UpdateItemRequest,
  type CatalogLookups,
  type ItemDetail,
  type ItemList,
  type ItemRow,
  type ItemSaveRefusal,
  type StockLevel,
} from '@erp/contracts';
import { withTenant } from '@erp/db';
import {
  can,
  catalogCodeProblems,
  itemProblems,
  itemSaveCheck,
  money,
  normalizeIdentifier,
  priceChange,
  proposeTierPrices,
  qty,
  type IdentifierKind,
  type Permission,
} from '@erp/domain';
import { writeFloors } from '@erp/posting';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type pg from 'pg';

import { requireAnyPermission, requirePermission } from '../auth/routes';
import { moneyOf } from '../reports/routes';

// Catalog maintenance in the back office (W1-15 plan; CAT-01…CAT-05, CAT-07). Reading needs cat.item.edit or
// cat.price.edit; details, codes, vehicles and new items need cat.item.edit; prices, floors and the category margin
// cat.price.edit, the owner's only (owner answer 3). Every save sends the row version it read (stale = 409). The
// counters get the changes through the change feed (sync spec §3): every table here is synced. W2-24 (D-136): the
// whole item is saved at once (PUT /catalog/items/:id), every problem at its place on the form; the status changes
// only by its own route (Deactivate).

interface Deps {
  pool: pg.Pool;
  now: () => Date;
  requireAuth: preHandlerAsyncHookHandler;
}

/** A 201 answer, sent by `run` once the transaction has committed (never from inside it). */
class Created {
  constructor(readonly body: unknown) {}
}

class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(String(body['error']));
  }
}

type Client = pg.PoolClient;
type Row = Record<string, unknown>;

const PAGE_SIZE = 50;
const PAGE_SIZE_MAX = 200;
const thousandths = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v) * 1000));
const units = (t: number | null | undefined) => (t === null || t === undefined ? null : t / 1000);
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The item's row version, or the answer that someone saved in between (with who and when). */
async function checkVersion(c: Client, table: 'items' | 'categories', id: string, rowVersion: string) {
  const { rows } = await c.query<{ row_version: string; by: string | null; at: Date }>(
    `SELECT t.row_version::text, u.full_name AS by, t.updated_at AS at
     FROM erp.${table} t LEFT JOIN erp.users u ON u.id = t.updated_by_user_id
     WHERE t.id = $1 AND t.deleted_at IS NULL`,
    [id],
  );
  const r = rows[0];
  if (!r) throw new Refusal(404, { error: 'not_found' });
  if (r.row_version !== rowVersion)
    throw new Refusal(409, { error: 'stale', by: r.by, at: r.at.toISOString(), rowVersion: r.row_version });
}

/** Touches the item, so its row version moves with any change to its codes, vehicles or prices. */
async function touchItem(c: Client, id: string): Promise<string> {
  const { rows } = await c.query<{ row_version: string }>(
    'UPDATE erp.items SET updated_at = now() WHERE id = $1 RETURNING row_version::text',
    [id],
  );
  return rows[0]!.row_version;
}

async function tiersOf(c: Client) {
  return (
    await c.query<{ id: string; code: string; name: string }>(
      'SELECT id, code, name FROM erp.price_tiers WHERE deleted_at IS NULL ORDER BY sort, code',
    )
  ).rows;
}

async function pricesOf(c: Client, itemId: string, tiers: { id: string; code: string }[]) {
  const { rows } = await c.query<{ tier_id: string; price: string }>(
    'SELECT tier_id, price::text FROM erp.item_prices WHERE item_id = $1 AND deleted_at IS NULL',
    [itemId],
  );
  const byTier = new Map(rows.map((r) => [r.tier_id, Number(r.price)]));
  return Object.fromEntries(tiers.map((t) => [t.code, byTier.get(t.id) ?? null])) as Record<
    string,
    number | null
  >;
}

/** The barcodes in `normalized` already used by another item: each one's item code. */
async function barcodesTaken(c: Client, itemId: string | null, normalized: string[]) {
  if (normalized.length === 0) return new Map<string, string>();
  const { rows } = await c.query<{ normalized_value: string; code: string }>(
    `SELECT DISTINCT ON (x.normalized_value) x.normalized_value, i.code
     FROM erp.item_identifiers x JOIN erp.items i ON i.id = x.item_id
     WHERE x.kind = 'barcode' AND x.deleted_at IS NULL AND x.normalized_value = ANY($1::text[])
       AND ($2::uuid IS NULL OR x.item_id <> $2) ORDER BY x.normalized_value, i.code`,
    [normalized, itemId],
  );
  return new Map(rows.map((r) => [r.normalized_value, r.code]));
}

/** The first barcode in `normalized` another item has: that item's code, or null (the part routes, W1-15). */
async function barcodeTaken(c: Client, itemId: string | null, normalized: string[]) {
  const taken = await barcodesTaken(c, itemId, normalized);
  return [...taken.values()].sort()[0] ?? null;
}

type Identifier = { kind: IdentifierKind; value: string };
type Vehicle = {
  makeId: string | null;
  model: string | null;
  yearFrom: number | null;
  yearTo: number | null;
  note: string | null;
};

/** Each barcode row another item has, at its row (W2-24); a row past `placed` is the item's own code. */
async function barcodeProblems(c: Client, itemId: string | null, identifiers: Identifier[], placed: number) {
  const norm = identifiers.map((i) => (i.kind === 'barcode' ? normalizeIdentifier(i.value.trim()) : ''));
  const taken = await barcodesTaken(
    c,
    itemId,
    norm.filter((n) => n !== ''),
  );
  return norm.flatMap((n, row) => {
    const item = n === '' ? undefined : taken.get(n);
    return item === undefined
      ? []
      : [{ code: 'barcode_taken', at: row < placed ? `identifiers.${row}` : 'code', item }];
  });
}

/** Makes the item's identifiers these: drops the others, adds the new ones; its code's barcode is the primary. */
async function writeIdentifiers(
  c: Client,
  tenantId: string,
  id: string,
  code: string,
  identifiers: Identifier[],
) {
  const wanted = identifiers.map((i) => ({
    kind: i.kind,
    value: i.value.trim(),
    normalized: normalizeIdentifier(i.value.trim()),
  }));
  const current = (
    await c.query<{ id: string; kind: string; normalized_value: string }>(
      'SELECT id, kind, normalized_value FROM erp.item_identifiers WHERE item_id = $1 AND deleted_at IS NULL',
      [id],
    )
  ).rows;
  const key = (kind: string, n: string) => `${kind}|${n}`;
  const keep = new Set(wanted.map((w) => key(w.kind, w.normalized)));
  const have = new Set(current.map((r) => key(r.kind, r.normalized_value)));
  const drop = current.filter((r) => !keep.has(key(r.kind, r.normalized_value))).map((r) => r.id);
  if (drop.length > 0)
    await c.query('UPDATE erp.item_identifiers SET deleted_at = now() WHERE id = ANY($1::uuid[])', [drop]);
  const codeKey = normalizeIdentifier(code);
  for (const w of wanted.filter((w) => !have.has(key(w.kind, w.normalized))))
    await c.query(
      `INSERT INTO erp.item_identifiers (tenant_id, item_id, kind, value, normalized_value, is_primary)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [tenantId, id, w.kind, w.value, w.normalized, w.kind === 'barcode' && w.normalized === codeKey],
    );
}

/** Makes the item's vehicle tags these: drops the others, adds the new ones. */
async function writeVehicles(c: Client, tenantId: string, id: string, vehicles: Vehicle[]) {
  const key = (v: Row | Vehicle) =>
    JSON.stringify(
      'makeId' in v
        ? [v.makeId, v.model, v.yearFrom, v.yearTo, v.note]
        : [
            v['make_id'] ?? null,
            v['model'] ?? null,
            num(v['year_from']),
            num(v['year_to']),
            v['note'] ?? null,
          ],
    );
  const current = (
    await c.query<Row>(
      `SELECT id, make_id, model, year_from, year_to, note FROM erp.item_compatibility
       WHERE item_id = $1 AND deleted_at IS NULL`,
      [id],
    )
  ).rows;
  const keep = new Set(vehicles.map(key));
  const have = new Set(current.map(key));
  const drop = current.filter((r) => !keep.has(key(r))).map((r) => r['id'] as string);
  if (drop.length > 0)
    await c.query('UPDATE erp.item_compatibility SET deleted_at = now() WHERE id = ANY($1::uuid[])', [drop]);
  for (const v of vehicles.filter((v) => !have.has(key(v))))
    await c.query(
      `INSERT INTO erp.item_compatibility (tenant_id, item_id, make_id, model, year_from, year_to, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenantId, id, v.makeId, v.model, v.yearFrom, v.yearTo, v.note],
    );
}

async function writePrices(
  c: Client,
  tenantId: string,
  itemId: string,
  tiers: { id: string; code: string }[],
  changes: { target: string; old: number | null; new: number | null }[],
  why: { reason: string | null; note: string | null },
) {
  const tierId = new Map(tiers.map((t) => [t.code, t.id]));
  for (const ch of changes) {
    if (ch.target === 'floor') {
      await c.query('UPDATE erp.items SET floor_price = $2 WHERE id = $1', [itemId, ch.new]);
    } else if (ch.new === null) {
      await c.query('UPDATE erp.item_prices SET deleted_at = now() WHERE item_id = $1 AND tier_id = $2', [
        itemId,
        tierId.get(ch.target),
      ]);
    } else {
      await c.query(
        `INSERT INTO erp.item_prices (tenant_id, item_id, tier_id, price) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, item_id, tier_id) DO UPDATE SET price = EXCLUDED.price, deleted_at = NULL`,
        [tenantId, itemId, tierId.get(ch.target), ch.new],
      );
    }
    // clock_timestamp(): one save's rows keep their order in the history.
    await c.query(
      `INSERT INTO erp.price_history (tenant_id, item_id, tier_id, old_value, new_value, source, reason_code, note,
         user_id, at)
       VALUES ($1, $2, $3, $4, $5, 'manual', $6, $7, erp.current_user_id(), clock_timestamp())`,
      [
        tenantId,
        itemId,
        ch.target === 'floor' ? null : tierId.get(ch.target),
        ch.old,
        ch.new,
        why.reason,
        why.note,
      ],
    );
  }
}

export function registerCatalog(scope: FastifyInstance, { pool, now, requireAuth }: Deps) {
  const read = requireAnyPermission(requireAuth, ['cat.item.edit', 'cat.price.edit']);
  const editItems = requirePermission(requireAuth, 'cat.item.edit');
  const editPrices = requirePermission(requireAuth, 'cat.price.edit');
  const allowed = (req: FastifyRequest, p: Permission) => can(req.auth!.grants, p, null);

  /** One transaction as the signed-in person; a Refusal rolls back and becomes the answer. */
  const run = async <T>(req: FastifyRequest, reply: FastifyReply, fn: (c: Client) => Promise<T>) => {
    try {
      const out = await withTenant(
        pool,
        { tenantId: req.auth!.tenantId, userId: req.auth!.userId, requestId: req.id },
        (_db, c) => fn(c),
      );
      return out instanceof Created ? reply.code(201).send(out.body) : out;
    } catch (err) {
      if (err instanceof Refusal) return reply.code(err.status).send(err.body);
      const e = err as { code?: string };
      if (e.code === '23503' || e.code === '22P02') return reply.code(400).send({ error: 'invalid_request' });
      throw err;
    }
  };

  // The list (W1-15) with each item's stock (W1-26 plan): the quantity in every shop- and storage-kind location
  // (Shop, Godown; not Damaged or transit), the unit, the average cost and the value of that stock (owner answer 1),
  // and a level from the item's minimum (Low at or below it, owner answer 2). Filtered, sorted and paged here, so
  // the page stays as fast with 20,000 items; the total value counts every match. Cost and value need cost.view.
  scope.get('/catalog/items', { preHandler: read }, async (req, reply) => {
    const qs = req.query as Record<string, string | undefined>;
    const text = (qs['q'] ?? '').trim();
    const pageSize = Math.min(PAGE_SIZE_MAX, Math.max(1, Number(qs['pageSize']) || PAGE_SIZE));
    const page = Math.max(1, Number(qs['page']) || 1);
    const level = qs['level'] || null;
    const sort = qs['sort'] || 'code';
    const dir = qs['dir'] || 'asc';
    if (
      (level !== null && !(ITEM_LEVEL_FILTERS as readonly string[]).includes(level)) ||
      (dir !== 'asc' && dir !== 'desc') ||
      (sort !== 'code' && sort !== 'value' && !UUID.test(sort))
    )
      return reply.code(400).send({ error: 'invalid_request' });
    // The Retail price between two amounts in minor units (AIC-08); an item with no Retail price is left out.
    const priceMin = qs['priceMin'] || null;
    const priceMax = qs['priceMax'] || null;
    if (
      (priceMin !== null && !/^\d{1,15}$/.test(priceMin)) ||
      (priceMax !== null && !/^\d{1,15}$/.test(priceMax))
    )
      return reply.code(400).send({ error: 'invalid_request' });
    const values = allowed(req, 'cost.view');
    const words = text
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => `%${likeEscape(w)}%`);
    const normalized = normalizeIdentifier(text);
    return run(req, reply, async (c) => {
      const locations = (
        await c.query<{ id: string; name: string }>(
          `SELECT id, name FROM erp.locations WHERE deleted_at IS NULL AND kind IN ('shop', 'storage')
           ORDER BY kind = 'shop' DESC, code`,
        )
      ).rows;
      const sortLocation = UUID.test(sort) ? sort : null;
      if (sortLocation !== null && !locations.some((l) => l.id === sortLocation))
        throw new Refusal(400, { error: 'invalid_request' });
      // Without cost.view the value is no sort: by code instead.
      const key = sortLocation !== null ? 'sort_qty' : sort === 'value' && values ? 'value' : 'code';
      const order = `${key} ${dir === 'desc' && (key !== 'code' || sort === 'code') ? 'DESC' : 'ASC'}, code`;
      const { rows } = await c.query<Row>(
        `WITH shown AS (
           SELECT id FROM erp.locations WHERE deleted_at IS NULL AND kind IN ('shop', 'storage')
         ), base AS (
           SELECT i.id, i.code, i.name, b.name AS brand, cat.name AS category, i.status,
             u.code AS unit, u.allows_fraction AS fraction, k.avg_cost,
             (SELECT p.price FROM erp.item_prices p JOIN erp.price_tiers t ON t.id = p.tier_id
              WHERE p.item_id = i.id AND p.deleted_at IS NULL AND t.code = 'RETAIL') AS retail,
             coalesce(s.stock, '{}'::jsonb) AS stock,
             coalesce(s.below, false) AS below,
             coalesce(s.sort_qty, 0) AS sort_qty,
             CASE WHEN coalesce(s.on_hand, 0) <= 0 THEN 'out'
                  WHEN i.min_qty > 0 AND s.on_hand <= i.min_qty THEN 'low'
                  ELSE 'ok' END AS level,
             -- As mulQty: rounded half away from zero; an item without a cost counts 0, as posting does.
             CASE WHEN k.avg_cost IS NULL THEN 0
                  ELSE round(coalesce(s.on_hand, 0) * k.avg_cost)::bigint END AS value
           FROM erp.items i
           JOIN erp.categories cat ON cat.id = i.category_id
           JOIN erp.units u ON u.id = i.unit_id
           LEFT JOIN erp.brands b ON b.id = i.brand_id
           LEFT JOIN erp.item_costs k ON k.item_id = i.id
           LEFT JOIN LATERAL (
             SELECT jsonb_object_agg(sb.location_id, (sb.qty * 1000)::bigint) AS stock,
               sum(sb.qty) AS on_hand,
               bool_or(sb.qty < 0) AS below,
               sum(sb.qty) FILTER (WHERE sb.location_id = $8::uuid) AS sort_qty
             FROM erp.stock_balances sb
             WHERE sb.item_id = i.id AND sb.qty <> 0 AND sb.location_id IN (SELECT id FROM shown)
           ) s ON true
           WHERE i.deleted_at IS NULL
             AND ($1::uuid IS NULL OR i.category_id = $1)
             AND ($2::uuid IS NULL OR i.brand_id = $2)
             AND ($3::text IS NULL OR i.status = $3)
             AND (cardinality($4::text[]) = 0
               OR NOT EXISTS (
                 SELECT 1 FROM unnest($4::text[]) w
                 WHERE NOT (i.code ILIKE w OR i.name ILIKE w OR coalesce(b.name, '') ILIKE w))
               OR ($5 <> '' AND EXISTS (
                 SELECT 1 FROM erp.item_identifiers x
                 WHERE x.item_id = i.id AND x.deleted_at IS NULL AND x.normalized_value LIKE $5 || '%')))
         ), matched AS (
           SELECT * FROM base
           WHERE ($9::text IS NULL OR ($9 = 'below' AND below) OR level = $9)
             AND ($10::bigint IS NULL OR retail >= $10) AND ($11::bigint IS NULL OR retail <= $11)
         )
         -- One row even past the last page, so the count and the total value always come back.
         SELECT t.total, t.total_value, r.*
         FROM (SELECT count(*) AS total, coalesce(sum(value), 0) AS total_value FROM matched) t
         LEFT JOIN LATERAL (SELECT * FROM matched ORDER BY ${order} LIMIT $6 OFFSET $7) r ON true
         ORDER BY ${order.replace(/(^|, )(\w+)/g, '$1r.$2')}`,
        [
          qs['category'] || null,
          qs['brand'] || null,
          qs['status'] || null,
          words,
          likeEscape(normalized),
          pageSize,
          (page - 1) * pageSize,
          sortLocation,
          level,
          priceMin,
          priceMax,
        ],
      );
      const out: ItemList = {
        total: Number(rows[0]?.['total'] ?? 0),
        locations,
        ...(values ? { totalValue: Number(rows[0]?.['total_value'] ?? 0) } : {}),
        items: rows
          .filter((r) => r['id'] !== null)
          .map((r): ItemRow => ({
            id: r['id'] as string,
            code: r['code'] as string,
            name: r['name'] as string,
            brand: (r['brand'] as string | null) ?? null,
            category: r['category'] as string,
            status: r['status'] as ItemRow['status'],
            retail: num(r['retail']),
            unit: r['unit'] as string,
            fraction: r['fraction'] as boolean,
            stock: Object.fromEntries(
              Object.entries(r['stock'] as Record<string, number | string>).map(([k, v]) => [k, Number(v)]),
            ),
            level: r['level'] as StockLevel,
            ...(values ? { avgCost: num(r['avg_cost']), value: Number(r['value']) } : {}),
          })),
      };
      return out;
    });
  });

  scope.get('/catalog/items/:id', { preHandler: read }, async (req, reply) => {
    const { id } = req.params as { id: string };
    return run(req, reply, async (c) => {
      const item = (
        await c.query<Row>(
          `SELECT i.*, i.row_version::text AS rv, u.full_name AS updated_by
           FROM erp.items i LEFT JOIN erp.users u ON u.id = i.updated_by_user_id
           WHERE i.id = $1 AND i.deleted_at IS NULL`,
          [id],
        )
      ).rows[0];
      if (!item) throw new Refusal(404, { error: 'not_found' });
      const tiers = await tiersOf(c);
      const prices = await pricesOf(c, id, tiers);
      const identifiers = (
        await c.query<{
          kind: ItemDetail['identifiers'][number]['kind'];
          value: string;
          is_primary: boolean;
        }>(
          `SELECT kind, value, is_primary FROM erp.item_identifiers WHERE item_id = $1 AND deleted_at IS NULL
           ORDER BY kind = 'barcode' DESC, is_primary DESC, kind, value`,
          [id],
        )
      ).rows.map((r) => ({ kind: r.kind, value: r.value, isPrimary: r.is_primary }));
      const vehicles = (
        await c.query<Row>(
          `SELECT v.make_id, v.model, v.year_from, v.year_to, v.note FROM erp.item_compatibility v
           LEFT JOIN erp.vehicle_makes m ON m.id = v.make_id
           WHERE v.item_id = $1 AND v.deleted_at IS NULL ORDER BY m.name NULLS LAST, v.model, v.year_from`,
          [id],
        )
      ).rows.map((r) => ({
        makeId: (r['make_id'] as string | null) ?? null,
        model: (r['model'] as string | null) ?? null,
        yearFrom: num(r['year_from']),
        yearTo: num(r['year_to']),
        note: (r['note'] as string | null) ?? null,
      }));
      const fromCost = num(
        (
          await c.query<{ floor: string }>(
            'SELECT floor::text FROM erp.item_floors WHERE item_id = $1 AND deleted_at IS NULL',
            [id],
          )
        ).rows[0]?.floor,
      );
      const own = num(item['floor_price']);
      const retail = prices['RETAIL'] ?? null;
      const history = (
        await c.query<Row>(
          `SELECT t.code AS tier, h.old_value, h.new_value, h.source, h.reason_code, h.note, u.full_name, h.at
           FROM erp.price_history h LEFT JOIN erp.price_tiers t ON t.id = h.tier_id
           LEFT JOIN erp.users u ON u.id = h.user_id
           WHERE h.item_id = $1 ORDER BY h.at DESC, h.id DESC LIMIT 200`,
          [id],
        )
      ).rows.map((r) => ({
        target: (r['tier'] as string | null) ?? 'floor',
        old: num(r['old_value']),
        new: num(r['new_value']),
        source: r['source'] as string,
        reason: (r['reason_code'] as string | null) ?? null,
        note: (r['note'] as string | null) ?? null,
        by: (r['full_name'] as string | null) ?? null,
        at: (r['at'] as Date).toISOString(),
      }));
      // The stock as on the list (W1-26): Shop and Godown, each even at 0; the level from the item's minimum.
      const stockRows = (
        await c.query<{ id: string; name: string; qty: string }>(
          `SELECT l.id, l.name, (coalesce(sum(sb.qty), 0) * 1000)::bigint::text AS qty
           FROM erp.locations l
           LEFT JOIN erp.stock_balances sb ON sb.location_id = l.id AND sb.item_id = $1
           WHERE l.deleted_at IS NULL AND l.kind IN ('shop', 'storage')
           GROUP BY l.id ORDER BY l.kind = 'shop' DESC, l.code`,
          [id],
        )
      ).rows.map((r) => ({ id: r.id, name: r.name, qty: Number(r.qty) }));
      const total = stockRows.reduce((a, r) => a + r.qty, 0);
      const minQty = thousandths(item['min_qty']);
      const level: StockLevel =
        total <= 0 ? 'out' : minQty !== null && minQty > 0 && total <= minQty ? 'low' : 'ok';
      // Since when it has its status: the audit log's last change of it (W2-24); none for one made so.
      const since = (
        await c.query<{ at: Date; by: string | null }>(
          `SELECT a.at, u.full_name AS by FROM erp.audit_log a LEFT JOIN erp.users u ON u.id = a.user_id
           WHERE a.entity = 'items' AND a.entity_id = $1 AND a.action = 'update'
             AND a.before->>'status' IS DISTINCT FROM a.after->>'status'
           ORDER BY a.at DESC LIMIT 1`,
          [id],
        )
      ).rows[0];
      const detail: ItemDetail = {
        item: {
          id,
          code: item['code'] as string,
          name: item['name'] as string,
          categoryId: item['category_id'] as string,
          unitId: item['unit_id'] as string,
          brandId: (item['brand_id'] as string | null) ?? null,
          originId: (item['origin_id'] as string | null) ?? null,
          variant: (item['variant'] as string | null) ?? null,
          spec: (item['spec'] as string | null) ?? null,
          binLocation: (item['bin_location'] as string | null) ?? null,
          defaultSupplierId: (item['default_supplier_id'] as string | null) ?? null,
          minQty: thousandths(item['min_qty']),
          maxQty: thousandths(item['max_qty']),
          excludeFromReorder: item['exclude_from_reorder'] as boolean,
          status: item['status'] as ItemDetail['item']['status'],
          rowVersion: item['rv'] as string,
          updatedAt: (item['updated_at'] as Date).toISOString(),
          updatedBy: (item['updated_by'] as string | null) ?? null,
        },
        identifiers,
        vehicles,
        prices,
        floor: {
          own,
          fromCost,
          effective: own ?? fromCost ?? retail,
          source: own !== null ? 'item' : fromCost !== null ? 'cost' : 'list',
        },
        history,
        stock: { locations: stockRows, total, level },
        statusSince: since ? { at: since.at.toISOString(), by: since.by } : null,
      };
      if (allowed(req, 'cost.view')) {
        // The value as on the list: rounded half away from zero; no cost yet counts 0, as posting does.
        const cost = (
          await c.query<Row>(
            `SELECT k.avg_cost, k.last_cost, p.name AS supplier, k.last_receipt_at,
               CASE WHEN k.avg_cost IS NULL THEN 0 ELSE round($2::numeric / 1000 * k.avg_cost)::bigint END AS value
             FROM (SELECT 1) one
             LEFT JOIN erp.item_costs k ON k.item_id = $1
             LEFT JOIN erp.parties p ON p.id = k.last_supplier_id`,
            [id, total],
          )
        ).rows[0];
        detail.cost = {
          avgCost: num(cost?.['avg_cost']),
          lastCost: num(cost?.['last_cost']),
          lastSupplier: (cost?.['supplier'] as string | null) ?? null,
          lastReceiptAt: cost?.['last_receipt_at'] ? (cost['last_receipt_at'] as Date).toISOString() : null,
          value: Number(cost?.['value'] ?? 0),
        };
      }
      return detail;
    });
  });

  /** The unit's fractions rule, or a refusal for an unknown unit. */
  const unitAllowsFraction = async (c: Client, unitId: string) => {
    const u = (
      await c.query<{ allows_fraction: boolean }>('SELECT allows_fraction FROM erp.units WHERE id = $1', [
        unitId,
      ])
    ).rows[0];
    if (!u) throw new Refusal(400, { error: 'invalid_request' });
    return u.allows_fraction;
  };

  /** A refusal with every problem at its place (W2-24). */
  const invalid = (problems: ItemSaveRefusal['problems']) =>
    new Refusal(400, { error: 'invalid', problems } satisfies ItemSaveRefusal);

  scope.post('/catalog/items', { preHandler: editItems }, async (req, reply) => {
    const parsed = CreateItemRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    if (b.prices !== undefined && !allowed(req, 'cat.price.edit'))
      return reply.code(403).send({ error: 'forbidden', permission: 'cat.price.edit' });
    return run(req, reply, async (c) => {
      // Every item's code is also its barcode: legacy labels encode the code (data model §4). Added after the
      // numbers sent, unless they have it, so each problem keeps its row.
      const code = b.code.trim().toUpperCase();
      const sent = b.identifiers ?? [];
      const own = normalizeIdentifier(code);
      const identifiers: Identifier[] = sent.some(
        (i) => i.kind === 'barcode' && normalizeIdentifier(i.value.trim()) === own,
      )
        ? sent
        : [...sent, { kind: 'barcode', value: code }];
      const tiers = await tiersOf(c);
      let prices = null;
      if (b.prices !== undefined) {
        if (Object.keys(b.prices).some((t) => !tiers.some((x) => x.code === t)))
          throw new Refusal(400, { error: 'invalid_request' });
        const retail = b.prices['RETAIL'];
        const proposed: Record<string, number> =
          retail !== null && retail !== undefined && Number.isSafeInteger(retail) && retail >= 0
            ? proposeTierPrices(money(retail))
            : {};
        prices = {
          before: { tiers: Object.fromEntries(tiers.map((t) => [t.code, null])), floor: null },
          after: {
            tiers: Object.fromEntries(
              tiers.map((t) => [t.code, b.prices![t.code] ?? proposed[t.code] ?? null]),
            ),
            floor: null,
          },
          reason: null,
          note: null,
        };
      }
      const checked = itemSaveCheck({
        item: {
          code,
          name: b.name,
          categoryId: b.categoryId,
          unitId: b.unitId,
          allowsFraction: await unitAllowsFraction(c, b.unitId),
          minQty: b.minQty ?? null,
          maxQty: b.maxQty ?? null,
        },
        thisYear: now().getUTCFullYear(),
        identifiers,
        vehicles: b.vehicles ?? [],
        prices,
      });
      const problems: ItemSaveRefusal['problems'] = [...checked.problems];
      if (!problems.some((p) => p.at === 'code')) {
        if ((await c.query('SELECT 1 FROM erp.items WHERE code = $1', [code])).rowCount)
          problems.push({ code: 'code_taken', at: 'code' });
        else problems.push(...(await barcodeProblems(c, null, identifiers, sent.length)));
      }
      if (problems.length > 0) throw invalid(problems);
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO erp.items (tenant_id, code, name, category_id, brand_id, origin_id, unit_id, variant, spec,
           bin_location, default_supplier_id, min_qty, max_qty, exclude_from_reorder, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
        [
          req.auth!.tenantId,
          code,
          checked.name,
          b.categoryId,
          b.brandId ?? null,
          b.originId ?? null,
          b.unitId,
          b.variant ?? null,
          b.spec ?? null,
          b.binLocation ?? null,
          b.defaultSupplierId ?? null,
          units(b.minQty),
          units(b.maxQty),
          b.excludeFromReorder ?? false,
          b.status ?? 'active',
        ],
      );
      const id = rows[0]!.id;
      await writeIdentifiers(c, req.auth!.tenantId, id, code, identifiers);
      await writeVehicles(c, req.auth!.tenantId, id, b.vehicles ?? []);
      await writePrices(c, req.auth!.tenantId, id, tiers, checked.prices?.changes ?? [], {
        reason: null,
        note: null,
      });
      return new Created({ id });
    });
  });

  // The whole item in one Save, one transaction (W2-24, D-136): the row version checked once and moved on once;
  // every check of the part routes at once, each problem at its place; prices only with cat.price.edit.
  scope.put('/catalog/items/:id', { preHandler: editItems }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = SaveItemRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    if (b.prices !== undefined && !allowed(req, 'cat.price.edit'))
      return reply.code(403).send({ error: 'forbidden', permission: 'cat.price.edit' });
    return run(req, reply, async (c) => {
      await checkVersion(c, 'items', id, b.rowVersion);
      const cur = (
        await c.query<{ code: string; floor_price: string | null }>(
          'SELECT code, floor_price::text FROM erp.items WHERE id = $1',
          [id],
        )
      ).rows[0]!;
      const tiers = await tiersOf(c);
      const reason = b.prices?.reason ?? null;
      const note = (b.prices?.note ?? '').trim() || null;
      let prices = null;
      if (b.prices !== undefined) {
        const sent = b.prices.tiers;
        if (Object.keys(sent).some((t) => !tiers.some((x) => x.code === t)))
          throw new Refusal(400, { error: 'invalid_request' });
        const before = await pricesOf(c, id, tiers);
        prices = {
          before: { tiers: before, floor: num(cur.floor_price) },
          after: {
            tiers: Object.fromEntries(
              tiers.map((t) => [t.code, t.code in sent ? sent[t.code]! : before[t.code]!]),
            ),
            floor: b.prices.floor,
          },
          reason,
          note,
        };
      }
      const d = b.details;
      const checked = itemSaveCheck({
        item: {
          code: cur.code,
          name: d.name,
          categoryId: d.categoryId,
          unitId: d.unitId,
          allowsFraction: await unitAllowsFraction(c, d.unitId),
          minQty: d.minQty,
          maxQty: d.maxQty,
        },
        thisYear: now().getUTCFullYear(),
        identifiers: b.identifiers,
        vehicles: b.vehicles,
        prices,
      });
      // The code never changes, so its own problems (an imported code) are not this save's to fix.
      const problems: ItemSaveRefusal['problems'] = [
        ...checked.problems.filter((p) => p.at !== 'code'),
        ...(await barcodeProblems(c, id, b.identifiers, b.identifiers.length)),
      ];
      if (problems.length > 0) throw invalid(problems);
      await writePrices(c, req.auth!.tenantId, id, tiers, checked.prices?.changes ?? [], { reason, note });
      await writeIdentifiers(c, req.auth!.tenantId, id, cur.code, b.identifiers);
      await writeVehicles(c, req.auth!.tenantId, id, b.vehicles);
      // Last, so the row version moves on with everything above (as touchItem did per part).
      const { rows } = await c.query<{ row_version: string }>(
        `UPDATE erp.items SET name = $2, category_id = $3, unit_id = $4, brand_id = $5, origin_id = $6,
           variant = $7, spec = $8, bin_location = $9, default_supplier_id = $10, min_qty = $11, max_qty = $12,
           exclude_from_reorder = $13
         WHERE id = $1 RETURNING row_version::text`,
        [
          id,
          checked.name,
          d.categoryId,
          d.unitId,
          d.brandId,
          d.originId,
          d.variant,
          d.spec,
          d.binLocation,
          d.defaultSupplierId,
          units(d.minQty),
          units(d.maxQty),
          d.excludeFromReorder,
        ],
      );
      return { rowVersion: rows[0]!.row_version, warnings: checked.prices?.warnings ?? [] };
    });
  });

  // Deactivate (dormant or discontinued) or make active again (W2-24): the status changes only here. The audit
  // log keeps who and when, which the item page shows. A deactivated item still sells (owner, 2026-12-03).
  scope.put('/catalog/items/:id/status', { preHandler: editItems }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = SetItemStatusRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      await checkVersion(c, 'items', id, b.rowVersion);
      const { rows } = await c.query<{ row_version: string }>(
        'UPDATE erp.items SET status = $2 WHERE id = $1 RETURNING row_version::text',
        [id, b.status],
      );
      return { rowVersion: rows[0]!.row_version };
    });
  });

  scope.patch('/catalog/items/:id', { preHandler: editItems }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = UpdateItemRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      await checkVersion(c, 'items', id, b.rowVersion);
      const cur = (await c.query<Row>('SELECT * FROM erp.items WHERE id = $1', [id])).rows[0]!;
      const pick = <T>(key: keyof typeof b, column: string): T =>
        (b[key] !== undefined ? b[key] : cur[column]) as T;
      const minQty = b.minQty !== undefined ? b.minQty : thousandths(cur['min_qty']);
      const maxQty = b.maxQty !== undefined ? b.maxQty : thousandths(cur['max_qty']);
      const unitId = pick<string>('unitId', 'unit_id');
      const checked = itemProblems({
        code: cur['code'] as string,
        name: pick<string>('name', 'name'),
        categoryId: pick<string>('categoryId', 'category_id'),
        unitId,
        allowsFraction: await unitAllowsFraction(c, unitId),
        minQty,
        maxQty,
      });
      if (checked.problems.length > 0)
        throw new Refusal(400, { error: 'invalid', problems: checked.problems });
      const { rows } = await c.query<{ row_version: string }>(
        `UPDATE erp.items SET name = $2, category_id = $3, unit_id = $4, brand_id = $5, origin_id = $6,
           variant = $7, spec = $8, bin_location = $9, default_supplier_id = $10, min_qty = $11, max_qty = $12,
           exclude_from_reorder = $13, status = $14
         WHERE id = $1 RETURNING row_version::text`,
        [
          id,
          checked.name,
          pick('categoryId', 'category_id'),
          unitId,
          pick('brandId', 'brand_id'),
          pick('originId', 'origin_id'),
          pick('variant', 'variant'),
          pick('spec', 'spec'),
          pick('binLocation', 'bin_location'),
          pick('defaultSupplierId', 'default_supplier_id'),
          units(minQty),
          units(maxQty),
          pick('excludeFromReorder', 'exclude_from_reorder'),
          pick('status', 'status'),
        ],
      );
      return { rowVersion: rows[0]!.row_version };
    });
  });

  scope.put('/catalog/items/:id/identifiers', { preHandler: editItems }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = SetIdentifiersRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      await checkVersion(c, 'items', id, b.rowVersion);
      const code = (await c.query<{ code: string }>('SELECT code FROM erp.items WHERE id = $1', [id]))
        .rows[0]!.code;
      const problems = catalogCodeProblems({
        code,
        thisYear: now().getUTCFullYear(),
        identifiers: b.identifiers,
        vehicles: [],
      });
      if (problems.length > 0) throw new Refusal(400, { error: 'invalid', problems });
      const taken = await barcodeTaken(
        c,
        id,
        b.identifiers.filter((i) => i.kind === 'barcode').map((i) => normalizeIdentifier(i.value.trim())),
      );
      if (taken) throw new Refusal(409, { error: 'barcode_taken', code: taken });
      await writeIdentifiers(c, req.auth!.tenantId, id, code, b.identifiers);
      return { rowVersion: await touchItem(c, id) };
    });
  });

  scope.put('/catalog/items/:id/vehicles', { preHandler: editItems }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = SetVehiclesRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      await checkVersion(c, 'items', id, b.rowVersion);
      const problems = catalogCodeProblems({
        code: 'X',
        thisYear: now().getUTCFullYear(),
        identifiers: [{ kind: 'barcode', value: 'X' }],
        vehicles: b.vehicles,
      });
      if (problems.length > 0) throw new Refusal(400, { error: 'invalid', problems });
      await writeVehicles(c, req.auth!.tenantId, id, b.vehicles);
      return { rowVersion: await touchItem(c, id) };
    });
  });

  scope.put('/catalog/items/:id/prices', { preHandler: editPrices }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = SetPricesRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      await checkVersion(c, 'items', id, b.rowVersion);
      const tiers = await tiersOf(c);
      if (Object.keys(b.tiers).some((code) => !tiers.some((t) => t.code === code)))
        throw new Refusal(400, { error: 'invalid_request' });
      const before = await pricesOf(c, id, tiers);
      const floor = num(
        (await c.query<Row>('SELECT floor_price FROM erp.items WHERE id = $1', [id])).rows[0]!['floor_price'],
      );
      const after = Object.fromEntries(
        tiers.map((t) => [t.code, t.code in b.tiers ? b.tiers[t.code]! : before[t.code]!]),
      );
      const reason = b.reason ?? null;
      const note = (b.note ?? '').trim() || null;
      const change = priceChange({
        before: { tiers: before, floor },
        after: { tiers: after, floor: b.floor },
        reason,
        note,
      });
      if (change.problems.length > 0)
        throw new Refusal(400, { error: 'invalid', problems: change.problems, warnings: change.warnings });
      await writePrices(c, req.auth!.tenantId, id, tiers, change.changes, { reason, note });
      return { rowVersion: await touchItem(c, id), warnings: change.warnings };
    });
  });

  scope.get('/catalog/lookups', { preHandler: read }, async (req, reply) =>
    run(req, reply, async (c) => {
      const list = async <T extends Row>(sql: string) => (await c.query<T>(sql)).rows;
      const live = (
        await c.query<{ live: boolean }>(
          'SELECT go_live_at IS NOT NULL AS live FROM erp.tenants WHERE id = $1',
          [req.auth!.tenantId],
        )
      ).rows[0]?.live;
      const out: CatalogLookups = {
        categories: (
          await list<Row>(
            `SELECT id, code, name, parent_id, pricing_rule->>'floor_min_margin_bp' AS margin, row_version::text AS rv
             FROM erp.categories WHERE deleted_at IS NULL ORDER BY code`,
          )
        ).map((r) => ({
          id: r['id'] as string,
          code: r['code'] as string,
          name: r['name'] as string,
          parentId: (r['parent_id'] as string | null) ?? null,
          floorMarginBp: num(r['margin']),
          rowVersion: r['rv'] as string,
        })),
        units: (
          await list<Row>(
            'SELECT id, code, name, allows_fraction FROM erp.units WHERE deleted_at IS NULL ORDER BY code',
          )
        ).map((r) => ({
          id: r['id'] as string,
          code: r['code'] as string,
          name: r['name'] as string,
          allowsFraction: r['allows_fraction'] as boolean,
        })),
        brands: await list('SELECT id, name FROM erp.brands WHERE deleted_at IS NULL ORDER BY lower(name)'),
        origins: await list('SELECT id, name FROM erp.origins WHERE deleted_at IS NULL ORDER BY lower(name)'),
        makes: await list(
          'SELECT id, name FROM erp.vehicle_makes WHERE deleted_at IS NULL ORDER BY lower(name)',
        ),
        tiers: (await tiersOf(c)).map((t) => ({ id: t.id, code: t.code, name: t.name })),
        suppliers: await list(
          `SELECT p.id, p.code, p.name FROM erp.parties p
           JOIN erp.supplier_accounts s ON s.party_id = p.id AND s.deleted_at IS NULL
           WHERE p.deleted_at IS NULL ORDER BY lower(p.name)`,
        ),
        live: live === true,
        money: await moneyOf(c),
        can: {
          editItems: allowed(req, 'cat.item.edit'),
          editPrices: allowed(req, 'cat.price.edit'),
          viewCost: allowed(req, 'cost.view'),
          printLabels: allowed(req, 'cat.label.print'),
          stockCard: (['inv.transfer', 'inv.adjust', 'cost.view'] as const).some((p) => allowed(req, p)),
        },
      };
      return out;
    }),
  );

  // A brand, origin or vehicle make added while editing an item; the same name (any case) returns the one there is.
  for (const [path, table] of [
    ['brands', 'brands'],
    ['origins', 'origins'],
    ['makes', 'vehicle_makes'],
  ] as const)
    scope.post(`/catalog/${path}`, { preHandler: editItems }, async (req, reply) => {
      const parsed = AddNameRequest.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
      const name = parsed.data.name;
      return run(req, reply, async (c) => {
        const found = (
          await c.query<{ id: string; name: string }>(
            `SELECT id, name FROM erp.${table} WHERE lower(name) = lower($1) AND deleted_at IS NULL`,
            [name],
          )
        ).rows[0];
        if (found) return found;
        const { rows } = await c.query<{ id: string; name: string }>(
          `INSERT INTO erp.${table} (tenant_id, name) VALUES ($1, $2) RETURNING id, name`,
          [req.auth!.tenantId, name],
        );
        return new Created(rows[0]);
      });
    });

  scope.patch('/catalog/categories/:id', { preHandler: editPrices }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = UpdateCategoryRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const b = parsed.data;
    return run(req, reply, async (c) => {
      await checkVersion(c, 'categories', id, b.rowVersion);
      const { rows } = await c.query<{ row_version: string }>(
        `UPDATE erp.categories SET pricing_rule = CASE WHEN $2::int IS NULL
             THEN coalesce(pricing_rule, '{}'::jsonb) - 'floor_min_margin_bp'
             ELSE jsonb_set(coalesce(pricing_rule, '{}'::jsonb), '{floor_min_margin_bp}', to_jsonb($2::int)) END
         WHERE id = $1 RETURNING row_version::text`,
        [id, b.floorMarginBp],
      );
      // The category's floors from cost follow its new margin at once (CAT-05, D-101), written by the posting layer.
      const costs = (
        await c.query<{ item_id: string; avg_cost: string | null; on_hand: string }>(
          `SELECT k.item_id, k.avg_cost::text, k.on_hand::text FROM erp.item_costs k
           JOIN erp.items i ON i.id = k.item_id WHERE i.category_id = $1`,
          [id],
        )
      ).rows;
      await writeFloors(
        c,
        req.auth!.tenantId,
        Object.fromEntries(
          costs.map((k) => [
            k.item_id,
            {
              avgCost: k.avg_cost === null ? null : money(Number(k.avg_cost)),
              onHand: qty(Math.round(Number(k.on_hand) * 1000)),
            },
          ]),
        ),
        now(),
      );
      return { rowVersion: rows[0]!.row_version };
    });
  });
}
