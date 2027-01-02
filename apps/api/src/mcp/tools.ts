import { SALES_COMPARES, SALES_GROUPS, SALES_RANKINGS, STOCK_GROUPS } from '@erp/contracts';
import { PERIOD_PRESETS } from '@erp/domain';
import { z } from 'zod';

// The AI connector's read tools (AIC-1 plan §5; AIC-07, AIC-08, AIC-09; D-132, D-134). Each tool is a row: its name,
// title, what it answers, its arguments (the route's own query keys, so the filters are the back office's), and the
// GET routes it may call. Every tool reads only; the registry refuses anything else (readOnly below). A tool adds no
// business rule: the figures, the permissions and the hiding of cost are the routes' own.

/** One in-process GET as the signed-in person; the status and JSON body of the route. */
export type Get = (
  path: string,
  query?: Record<string, unknown>,
) => Promise<{ status: number; body: unknown }>;

export interface ShopFacts {
  shopName: string;
  currency: string;
  minorUnits: number;
  locale: string;
  timezone: string;
}

export interface ToolContext {
  get: Get;
  shop: () => Promise<ShopFacts>;
}

export interface ToolAnswer {
  status: number;
  body: unknown;
}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  /** Route patterns (as registered, under /api) this tool may GET. */
  routes: readonly string[];
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolAnswer>;
}

export const ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

// ---- Argument vocabulary (spec §8.1): one name and one meaning in every tool ----

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD');
const id = (what: string) =>
  z.uuid().optional().describe(`The ${what}'s id (from get_report_choices or a search tool).`);

const period = {
  preset: z
    .enum(PERIOD_PRESETS)
    .optional()
    .describe('A named period in the shop’s calendar and business dates; overrides from/to.'),
  from: date.optional().describe('First business date, YYYY-MM-DD.'),
  to: date.optional().describe('Last business date, YYYY-MM-DD (inclusive).'),
};

const compare = z
  .enum(SALES_COMPARES)
  .optional()
  .describe('Compare with the previous period (default), the same period last year, or none.');

const itemFilters = {
  categoryId: id('category'),
  brandId: id('brand'),
  makeId: id('vehicle make'),
  supplierId: id('supplier'),
  itemId: id('item'),
  q: z.string().max(100).optional().describe('Words to match in the item code, name or part numbers.'),
};

const salesFilters = {
  categoryId: id('category'),
  brandId: id('brand'),
  makeId: id('vehicle make'),
  itemId: id('item'),
  locationId: id('stock location'),
  salesmanId: id('salesman (a person)'),
  counterId: id('counter or cash desk (from get_report_choices: counters)'),
  customerId: z.string().optional().describe('The customer’s id, or "walk-in" for bills with no customer.'),
  q: z.string().max(100).optional().describe('Words to match in the item code, name or part numbers.'),
};

const UNITS =
  'Money is in integer minor units of the shop’s currency (see the result’s `money`: divide by 10^minorUnits, e.g. ' +
  'paisa for PKR); quantities are integer thousandths (12000 = 12 pieces).';

const flag = (v: unknown) => (v === true ? '1' : undefined);

// ---- Builders ----

/** A tool that is one GET of one route, its arguments sent as the query (renamed where `rename` says). */
function route(
  def: Omit<ToolDef, 'routes' | 'run'> & {
    path: string;
    rename?: Record<string, string>;
    fixed?: Record<string, string>;
    /** Route params (`:id`) filled from these arguments. */
    params?: Record<string, string>;
    transform?: (args: Record<string, unknown>) => Record<string, unknown>;
  },
): ToolDef {
  return {
    name: def.name,
    title: def.title,
    description: def.description,
    input: def.input,
    routes: [`/api${def.path}`],
    run: async (args, ctx) => {
      let path = def.path;
      const query: Record<string, unknown> = { ...def.fixed };
      const used = new Set<string>();
      for (const [param, arg] of Object.entries(def.params ?? {})) {
        path = path.replace(`:${param}`, encodeURIComponent(String(args[arg])));
        used.add(arg);
      }
      const shaped = def.transform ? def.transform(args) : args;
      for (const [k, v] of Object.entries(shaped)) {
        if (used.has(k) || v === undefined || v === null || v === '') continue;
        query[def.rename?.[k] ?? k] = v;
      }
      return ctx.get(`/api${path}`, query);
    },
  };
}

const noArgs = z.object({});

// ---- The tools ----

const checkPriceAndStock: ToolDef = {
  name: 'check_price_and_stock',
  title: 'Check price and stock',
  description:
    'Prices in every tier (Retail, Mechanic, …), the floor price and the stock by location of the items matching a code, ' +
    `part number or words; up to 5 items. The quickest answer to "is X in stock and what does it cost?". ${UNITS}`,
  input: z.object({
    query: z
      .string()
      .min(1)
      .max(100)
      .describe('An item code, part number (OEM or alternate) or words of the name.'),
  }),
  routes: ['/api/catalog/items', '/api/catalog/items/:id'],
  run: async (args, ctx) => {
    const list = await ctx.get('/api/catalog/items', { q: args['query'], pageSize: 5 });
    if (list.status !== 200) return list;
    const found = list.body as {
      total: number;
      locations: { id: string; name: string }[];
      items: {
        id: string;
        code: string;
        name: string;
        brand: string | null;
        category: string;
        status: string;
        unit: string;
        level: string;
        stock: Record<string, number>;
      }[];
    };
    const names = new Map(found.locations.map((l) => [l.id, l.name]));
    const items = [];
    for (const item of found.items) {
      const detail = await ctx.get(`/api/catalog/items/${item.id}`);
      const d =
        detail.status === 200
          ? (detail.body as { prices: Record<string, number | null>; floor: { effective: number | null } })
          : null;
      items.push({
        code: item.code,
        name: item.name,
        brand: item.brand,
        category: item.category,
        status: item.status,
        unit: item.unit,
        level: item.level,
        onHand: Object.values(item.stock).reduce((a, b) => a + b, 0),
        stock: Object.fromEntries(Object.entries(item.stock).map(([k, v]) => [names.get(k) ?? k, v])),
        prices: d?.prices ?? null,
        floor: d?.floor.effective ?? null,
        itemId: item.id,
      });
    }
    const shop = await ctx.shop();
    return {
      status: 200,
      body: {
        money: { currency: shop.currency, minorUnits: shop.minorUnits, locale: shop.locale },
        quantities: 'thousandths',
        matches: found.total,
        items,
      },
    };
  },
};

const shopContext: ToolDef = {
  name: 'get_shop_context',
  title: 'Shop, today and my access',
  description:
    'Start here. The shop’s name, currency and minor units, time zone, today’s business date, who you are signed in ' +
    'as and what you may read (permissions), and the branches. Reports use business dates in the shop’s time zone.',
  input: noArgs,
  routes: ['/api/auth/me', '/api/shop/today', '/api/branches'],
  run: async (_args, ctx) => {
    const [me, today, branches] = await Promise.all([
      ctx.get('/api/auth/me'),
      ctx.get('/api/shop/today'),
      ctx.get('/api/branches'),
    ]);
    const shop = await ctx.shop();
    const m = me.body as { user: unknown; permissions: string[] };
    return {
      status: 200,
      body: {
        shop: shop.shopName,
        money: { currency: shop.currency, minorUnits: shop.minorUnits, locale: shop.locale },
        quantities: 'thousandths',
        timezone: shop.timezone,
        today: (today.body as { today: string }).today,
        user: m.user,
        permissions: m.permissions,
        branches: branches.body,
      },
    };
  },
};

const reportChoices: ToolDef = {
  name: 'get_report_choices',
  title: 'Filter choices (categories, brands, makes, salesmen, locations…)',
  description:
    'The ids and names to filter the sales and stock tools by: salesmen, counters, categories, brands, vehicle makes, ' +
    'locations and suppliers. Use it to turn a name the user says into the id a filter takes. Customers: search_customers.',
  input: noArgs,
  routes: ['/api/reports/sales-choices', '/api/reports/stock-choices'],
  run: async (_args, ctx) => {
    const [sales, stock] = await Promise.all([
      ctx.get('/api/reports/sales-choices'),
      ctx.get('/api/reports/stock-choices'),
    ]);
    if (sales.status !== 200) return sales;
    // Every customer is in the sales choices (the back office's picker): left out here, search_customers finds them.
    const choices = { ...(sales.body as Record<string, unknown>) };
    delete choices['customers'];
    return { status: 200, body: { sales: choices, stock: stock.status === 200 ? stock.body : null } };
  },
};

export const TOOLS: readonly ToolDef[] = [
  shopContext,
  reportChoices,
  // ---- Prices and availability ----
  checkPriceAndStock,
  route({
    name: 'search_items',
    title: 'Search items',
    description:
      'Items by code, part number or words, with the Retail price, stock by location (location ids; names in ' +
      `\`locations\`) and stock level; filter by category, brand, status or level; paged. ${UNITS}`,
    path: '/catalog/items',
    input: z.object({
      query: z.string().max(100).optional().describe('Code, part number or words.'),
      categoryId: id('category'),
      brandId: id('brand'),
      status: z.enum(['active', 'dormant', 'discontinued']).optional(),
      level: z
        .enum(['out', 'low', 'ok', 'below'])
        .optional()
        .describe('Stock level: out, low (at or under the minimum), ok, or below zero somewhere.'),
      priceMin: z
        .int()
        .min(0)
        .optional()
        .describe('Only items whose Retail price is at least this, in minor units.'),
      priceMax: z
        .int()
        .min(0)
        .optional()
        .describe('Only items whose Retail price is at most this, in minor units.'),
      page: z.int().min(1).optional(),
      pageSize: z.int().min(1).max(100).optional().describe('Default 25.'),
    }),
    rename: { query: 'q', categoryId: 'category', brandId: 'brand' },
  }),
  route({
    name: 'get_item',
    title: 'Item details',
    description: `One item in full: identifiers (OEM and alternate numbers), vehicles it fits, every tier price, the floor and (with cost permission) its cost. ${UNITS}`,
    path: '/catalog/items/:id',
    params: { id: 'itemId' },
    input: z.object({
      itemId: z.uuid().describe('The item id (from search_items or check_price_and_stock).'),
    }),
  }),
  route({
    name: 'get_item_stock_card',
    title: 'Item stock card',
    description: `An item’s stock by location and its latest stock movements (sales, receipts, transfers, adjustments). ${UNITS}`,
    path: '/inventory/items/:id/card',
    params: { id: 'itemId' },
    input: z.object({ itemId: z.uuid() }),
  }),
  route({
    name: 'get_price_and_cost_rates',
    title: 'Rates history (sold and bought)',
    description: `For one item or one customer/supplier: the rates it was sold and bought at over a period (default this year), with min, max and average. ${UNITS}`,
    path: '/reports/rates',
    input: z.object({ itemId: id('item'), partyId: id('customer or supplier'), ...period }),
  }),
  // ---- Sales analytics ----
  route({
    name: 'get_sales_summary',
    title: 'Sales and profit by group',
    description:
      'Sales, quantity, bills, discounts given, lower prices (a price typed below list, which is no discount) and (with cost permission) cost and profit for a period (default this month), ' +
      'grouped by category, item, brand, make, salesman, customer, bill, day or month, compared with an earlier period. ' +
      `Filter by category, brand, make, item, location, salesman, customer, counter or words. Up to a year. ` +
      `A bill that was held counts for the salesman who held it first, whoever billed it. ${UNITS}`,
    path: '/reports/sales-profit',
    input: z.object({
      ...period,
      group: z.enum(SALES_GROUPS).optional().describe('Default category.'),
      compare,
      ...salesFilters,
    }),
  }),
  route({
    name: 'get_sales_over_time',
    title: 'Sales over time',
    description:
      'The sales trend for a period (by day, week or month as the period suits), the busiest hours and weekdays, and the ' +
      `top and bottom items; compared with an earlier period; same filters as get_sales_summary. ${UNITS}`,
    path: '/reports/sales-over-time',
    input: z.object({
      ...period,
      compare,
      by: z
        .enum(SALES_RANKINGS)
        .optional()
        .describe('Rank the top and bottom items by sales (default), profit or quantity.'),
      ...salesFilters,
    }),
  }),
  route({
    name: 'list_sales_bills',
    title: 'Sales bills',
    description: `The bills of a period (default today; up to 92 days): number, time, customer, items, total, how paid, status. Filter by payment method code, salesman, counter, total between two amounts, or words. ${UNITS}`,
    path: '/sales/bills',
    input: z.object({
      ...period,
      method: z
        .string()
        .max(40)
        .optional()
        .describe('A payment method code (e.g. cash), from get_report_choices.'),
      salesmanId: id('salesman'),
      counterId: id('counter or cash desk (from get_report_choices: counters)'),
      amountMin: z.int().optional().describe('Only bills whose total is at least this, in minor units.'),
      amountMax: z.int().optional().describe('Only bills whose total is at most this, in minor units.'),
      q: z.string().max(100).optional().describe('Bill number, customer or words.'),
    }),
  }),
  route({
    name: 'get_sales_bill',
    title: 'One sales bill',
    description: `A bill, return or exchange by its number: lines, prices, discounts, payments, the note printed on it, the counter and the salesman, any void or returns (their current versions), and a correction made in the back office (the version it replaces or was replaced by, why, by whom, and what the cash desk settles). ${UNITS}`,
    path: '/sales/bills/:number',
    params: { number: 'number' },
    input: z.object({ number: z.string().min(1).max(40).describe('The bill number as printed.') }),
  }),
  route({
    name: 'list_sales_returns',
    title: 'Sales returns',
    description: `The returns of a period (default today; up to 92 days), each as its current version: a return corrected in the back office is listed by its new number, with the number it replaces; search the old number to see it. ${UNITS}`,
    path: '/sales/returns',
    input: z.object({ ...period, salesmanId: id('salesman'), q: z.string().max(100).optional() }),
  }),
  route({
    name: 'get_voids_and_returns',
    title: 'Voids and returns report',
    description: `Voided bills and returns of a period (default today), by person and reason, and the bills and returns corrected in the back office (before and after, the cash due and each bank answer). ${UNITS}`,
    path: '/reports/voids-returns',
    input: z.object({ from: date.optional(), to: date.optional(), branchId: id('branch') }),
  }),
  route({
    name: 'get_overrides_and_discounts',
    title: 'Price overrides and discounts',
    description: `Sales below list or floor price and who approved them, for a period (default today). ${UNITS}`,
    path: '/reports/overrides',
    input: z.object({ from: date.optional(), to: date.optional(), branchId: id('branch') }),
  }),
  // ---- Stock ----
  route({
    name: 'get_stock_levels',
    title: 'Stock on a date',
    description:
      'Stock quantity and (with cost permission) value on a date (default today), grouped by category, brand, location, ' +
      `supplier or none; filter by location, category, brand, make, supplier, item or words; or only negative stock. ${UNITS}`,
    path: '/reports/stock-at',
    input: z.object({
      at: date.optional().describe('The date, YYYY-MM-DD; default today.'),
      group: z.enum(STOCK_GROUPS).optional(),
      locationId: id('stock location'),
      negative: z.boolean().optional().describe('Only items below zero.'),
      ...itemFilters,
    }),
    transform: (a) => ({ ...a, negative: flag(a['negative']) }),
  }),
  route({
    name: 'get_stock_movement',
    title: 'Stock movement',
    description: `Opening, in (received, returned, transferred in), out (sold, sent back, adjusted) and closing per group for a period (default this month). ${UNITS}`,
    path: '/reports/stock-movement',
    input: z.object({
      ...period,
      group: z.enum(STOCK_GROUPS).optional(),
      locationId: id('stock location'),
      ...itemFilters,
    }),
  }),
  route({
    name: 'get_stock_ledger',
    title: 'Item stock ledger',
    description: `Every stock movement of one item in a period (default this month, up to 92 days) with the running balance. ${UNITS}`,
    path: '/reports/stock-ledger',
    input: z.object({ itemId: z.uuid(), ...period, locationId: id('stock location') }),
  }),
  route({
    name: 'get_reorder_list',
    title: 'Reorder list',
    description: `Items at or under their minimum in the Shop and the Godown, with the quantity to order up to the maximum, and their supplier. ${UNITS}`,
    path: '/reports/reorder',
    input: z.object(itemFilters),
  }),
  route({
    name: 'get_dead_stock',
    title: 'Dead stock',
    description: `Items in stock with no sale in N days (default 90), with their quantity and (with cost permission) value. ${UNITS}`,
    path: '/reports/dead-stock',
    input: z.object({ days: z.int().min(1).max(3650).optional(), ...itemFilters }),
  }),
  route({
    name: 'get_inventory_analysis',
    title: 'Inventory analysis (ABC, turnover)',
    description: `Sales share (ABC), stock turnover and days of cover per item for a period. ${UNITS}`,
    path: '/reports/inventory-analysis',
    input: z.object({ ...period, ...itemFilters }),
  }),
  route({
    name: 'get_transfer_needed',
    title: 'Transfers needed (Godown → Shop)',
    description: 'Items low in the Shop with stock in the Godown, and how many to bring over.',
    path: '/inventory/transfer-needed',
    input: noArgs,
  }),
  // ---- Purchases and suppliers ----
  route({
    name: 'get_purchase_register',
    title: 'Purchase register',
    description: `Goods received and sent back in a period (default this month, up to 92 days), by supplier; with lines if asked. ${UNITS}`,
    path: '/reports/purchase-register',
    input: z.object({
      ...period,
      supplierId: id('supplier'),
      lines: z.boolean().optional().describe('Include each document’s lines.'),
    }),
    transform: (a) => ({ ...a, lines: flag(a['lines']) }),
  }),
  route({
    name: 'search_suppliers',
    title: 'Find suppliers',
    description: 'Suppliers by code or words of the name: their ids for the other tools.',
    path: '/reports/suppliers',
    input: z.object({ q: z.string().min(1).max(100) }),
  }),
  // ---- Customers and receivables ----
  route({
    name: 'search_customers',
    title: 'Find customers',
    description: 'Customers by code or words of the name: their ids for the other tools.',
    path: '/reports/customers',
    input: z.object({ q: z.string().min(1).max(100) }),
  }),
  route({
    name: 'get_customer',
    title: 'Customer details',
    description: `One customer: contact, price tier, credit limit and terms, and balance. Needs the customer permission. ${UNITS}`,
    path: '/customers/:id',
    params: { id: 'customerId' },
    input: z.object({ customerId: z.uuid() }),
  }),
  route({
    name: 'get_ageing',
    title: 'Receivables or payables ageing',
    description: `What customers owe (or what is owed to suppliers) on a date, by age bucket. ${UNITS}`,
    path: '/reports/ageing',
    input: z.object({
      side: z.enum(['customers', 'suppliers']).default('customers'),
      asOf: date.optional(),
    }),
  }),
  route({
    name: 'get_overdue_customers',
    title: 'Overdue customers',
    description: `Customers with balances past their credit days on a date (default today). ${UNITS}`,
    path: '/reports/overdue',
    input: z.object({
      asOf: date.optional(),
      days: z.int().min(0).max(3650).optional().describe('Only overdue by more than this many days.'),
    }),
  }),
  route({
    name: 'get_over_limit_customers',
    title: 'Customers over their credit limit',
    description: `Customers whose balance is over their credit limit now. ${UNITS}`,
    path: '/reports/over-limit',
    input: noArgs,
  }),
  route({
    name: 'get_partner_ledger',
    title: 'Customer or supplier ledger',
    description: `One customer’s (or supplier’s) entries and running balance for a period (default this month). ${UNITS}`,
    path: '/reports/partner-ledger',
    input: z.object({
      partyId: z.uuid().describe('From search_customers or search_suppliers.'),
      role: z.enum(['customer', 'supplier']).optional().describe('Default customer.'),
      ...period,
      items: z.boolean().optional().describe('Include the items on each bill.'),
    }),
    transform: (a) => ({ ...a, items: flag(a['items']) }),
  }),
  route({
    name: 'get_collections',
    title: 'Collections',
    description: `Money received from customers in a period, by how and by whom. ${UNITS}`,
    path: '/reports/collections',
    input: z.object(period),
  }),
  // ---- Finance ----
  route({
    name: 'get_profit_and_loss',
    title: 'Profit and loss',
    description: `The profit and loss statement for a period (default this month), compared with an earlier period. Needs the financial reports permission. ${UNITS}`,
    path: '/reports/profit-loss',
    input: z.object({ ...period, compare: z.enum(['previous', 'last-year', 'none']).optional() }),
  }),
  route({
    name: 'get_balance_sheet',
    title: 'Balance sheet',
    description: `The balance sheet on a date (default today), optionally beside another date. ${UNITS}`,
    path: '/reports/balance-sheet',
    input: z.object({ at: date.optional(), compareAt: date.optional() }),
  }),
  route({
    name: 'get_trial_balance',
    title: 'Trial balance',
    description: `Opening, debits, credits and closing per account (or account group) for a period. ${UNITS}`,
    path: '/reports/trial-balance',
    input: z.object({
      ...period,
      level: z.enum(['accounts', 'groups']).optional(),
      empty: z.boolean().optional().describe('Include accounts with no figures.'),
    }),
    transform: (a) => ({
      ...a,
      level: a['level'] === 'groups' ? 'groups' : undefined,
      empty: flag(a['empty']),
    }),
  }),
  route({
    name: 'get_cash_book',
    title: 'Cash and bank book',
    description: `Money in and out of the cash or one bank account in a period, with the running balance. ${UNITS}`,
    path: '/reports/cash-book',
    input: z.object({ ...period, accountId: id('cash or bank ledger account') }),
  }),
  route({
    name: 'get_day_book',
    title: 'Day book',
    description: `Every posted document of a period in order, with its journal lines. ${UNITS}`,
    path: '/reports/day-book',
    input: z.object({ ...period, type: z.string().max(40).optional().describe('Only one document type.') }),
  }),
  route({
    name: 'get_expenses',
    title: 'Expenses',
    description: `Expenses of a period by category. ${UNITS}`,
    path: '/reports/expenses',
    input: z.object(period),
  }),
  route({
    name: 'get_cash_flow',
    title: 'Cash flow',
    description: `Cash in and out of a period by kind, with the opening and closing cash and bank. ${UNITS}`,
    path: '/reports/cash-flow',
    input: z.object(period),
  }),
  // ---- Control ----
  route({
    name: 'get_exceptions',
    title: 'Exceptions',
    description:
      'Things the system flagged for review in a period (default today): sales below floor, over-limit credit, cash mismatches, negative stock…',
    path: '/reports/exceptions',
    input: z.object({
      from: date.optional(),
      to: date.optional(),
      status: z.enum(['open', 'reviewed', 'dismissed']).optional(),
      severity: z.enum(['low', 'medium', 'high']).optional(),
      kind: z.string().max(60).optional(),
    }),
  }),
  route({
    name: 'get_dashboard',
    title: 'Owner’s dashboard',
    description: `Today’s and this month’s sales, profit, cash and bank, receivables, stock value and alerts at a glance. The owner’s only. ${UNITS}`,
    path: '/dashboard',
    input: noArgs,
  }),
];

/** The registry, checked: unique names of at most 64 characters, a title on each (AIC-09, the directories' rules). */
export function toolRegistry(tools: readonly ToolDef[] = TOOLS) {
  const byName = new Map<string, ToolDef>();
  for (const t of tools) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(t.name)) throw new Error(`tool name ${t.name}`);
    if (byName.has(t.name)) throw new Error(`duplicate tool ${t.name}`);
    if (!t.title) throw new Error(`tool ${t.name} has no title`);
    if (t.routes.length === 0 || t.routes.some((r) => !r.startsWith('/api/')))
      throw new Error(`tool ${t.name} routes`);
    byName.set(t.name, t);
  }
  return byName;
}

/** The tools as MCP lists them. */
export function listed(tools: Iterable<ToolDef>) {
  return [...tools].map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: z.toJSONSchema(t.input, { io: 'input', unrepresentable: 'any' }),
    annotations: { title: t.title, ...ANNOTATIONS },
  }));
}
