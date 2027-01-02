// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';

import cases from './cases.json';
import { SearchIndex, type CatalogChanges } from './search-index';
import sideMarks from './side-marks.json';
import type { SortBy } from './sort';

// Counter search (POS-02, CAT-02, POS spec §9, W1-03): the golden cases, what a result shows, patches from a pull,
// and the speed on a catalog the size of Delux's.

const withSync = (rows: Record<string, unknown>[]) =>
  rows.map((r) => ({ row_version: '1', deleted_at: null, ...r }));
const catalog = (of: { catalog: object } = cases): CatalogChanges =>
  Object.fromEntries(
    Object.entries(of.catalog).map(([dataset, rows]) => [
      dataset,
      withSync(rows as Record<string, unknown>[]),
    ]),
  );
const loaded = () => {
  const index = new SearchIndex();
  index.apply(catalog());
  return index;
};
const codes = (index: SearchIndex, text: string) => index.search(text).map((r) => r.code);

describe(cases.description, () => {
  const index = loaded();
  for (const c of cases.cases) {
    it(c.name, () => {
      expect(codes(index, c.text)).toEqual(c.expected);
    });
  }
});

describe(sideMarks.description, () => {
  const index = new SearchIndex();
  index.apply(catalog(sideMarks));
  for (const c of sideMarks.cases) {
    it(c.name, () => {
      expect(codes(index, c.text)).toEqual(c.expected);
      // Stock position and Find bill ask the same index.
      expect(index.position(c.text, null, () => new Map()).items.map((r) => r.code)).toEqual(c.expected);
      expect(index.matched(c.text).size).toBe(c.expected.length);
    });
  }
});

describe('a search result', () => {
  it('shows what the salesman needs: code, name, variant, first OEM number, vehicle, bin and the default tier price', () => {
    const [r] = loaded().search('BRPD001');
    expect(r).toEqual({
      id: 'i1',
      code: 'BRPD001',
      name: 'BRAKE PADS FRONT COROLLA',
      variant: 'FRONT',
      spec: null,
      oem: '04465-02220',
      vehicle: { make: 'TOYOTA', model: 'COROLLA', yearFrom: 2009, yearTo: 2014 },
      // The Stock position's columns (W2-48, 13 Dec): the lookups' names, the unit's code and every vehicle.
      brand: 'KASHIYAMA',
      category: 'BRAKE PADS',
      origin: 'JAPAN',
      unit: null,
      vehicles: [{ make: 'TOYOTA', model: 'COROLLA', yearFrom: 2009, yearTo: 2014 }],
      bin: 'R3-B2',
      status: 'active',
      price: 450000,
      rank: 1,
      // The database worker fills in the stock (W1-27); the index knows whether the unit allows fractions.
      fraction: false,
      stock: [],
    });
  });

  it('lists every vehicle in order and gives the unit by its code (the Stock position, W2-48)', () => {
    const index = loaded();
    index.apply({
      units: withSync([{ id: 'u-set', code: 'SET', name: 'Set', allows_fraction: false }]),
      items: withSync([
        { ...cases.catalog.items.find((i) => i.id === 'i1')!, unit_id: 'u-set', row_version: '2' },
      ]),
      item_compatibility: withSync([
        { id: 'v1z', item_id: 'i1', make_id: 'm-toyota', model: 'PRIUS', year_from: 2010, year_to: 2015 },
      ]),
    });
    const [r] = index.search('BRPD001');
    expect(r!.unit).toBe('SET');
    expect(r!.vehicles).toEqual([
      { make: 'TOYOTA', model: 'COROLLA', yearFrom: 2009, yearTo: 2014 },
      { make: 'TOYOTA', model: 'PRIUS', yearFrom: 2010, yearTo: 2015 },
    ]);
    // The counter's results still show the first one.
    expect(r!.vehicle).toEqual(r!.vehicles[0]);
  });

  it("shows another tier's price when asked, the default tier's when the item has none there, or none", () => {
    const index = loaded();
    expect(index.search('BRPD001', { tierId: 't-mech' })[0]!.price).toBe(427500);
    // The price a bill line would get (POS spec §10).
    expect(index.search('FNBL001', { tierId: 't-mech' })[0]!.price).toBe(130000);
    expect(index.search('FNBL002')[0]!.price).toBeNull();
  });

  it('returns at most 50 results, or the limit asked for', () => {
    const index = new SearchIndex();
    const items = Array.from({ length: 80 }, (_, i) => ({
      id: `g${i}`,
      code: `GSKT${String(i).padStart(3, '0')}`,
      name: `GASKET SET ${i}`,
      status: 'active',
    }));
    index.apply({ items: withSync(items) });
    expect(index.search('gasket')).toHaveLength(50);
    expect(index.search('gasket', { limit: 10 })).toHaveLength(10);
    expect(index.size).toBe(80);
  });

  it('the letters of a code give the first 50 of a larger group by code, as rank 5 (W2-57, D-168)', () => {
    const index = new SearchIndex();
    // The later the code, the shorter the name: by the names' length the order would be the reverse.
    const items = Array.from({ length: 80 }, (_, i) => ({
      id: `g${i}`,
      code: `CLCD${String(i + 1).padStart(3, '0')}`,
      name: `CASSETTE ${'X'.repeat(80 - i)}`,
      status: 'active',
    }));
    index.apply({ items: withSync([...items].reverse()) });
    const found = index.search('clcd');
    expect(found.map((r) => r.code)).toEqual(items.slice(0, 50).map((i) => i.code));
    expect(new Set(found.map((r) => r.rank))).toEqual(new Set([5]));
    // An item its words already find keeps rank 4; the whole code is still rank 1.
    expect(
      loaded()
        .search('plug')
        .map((r) => r.rank),
    ).toEqual([4, 4, 5, 5, 5]);
    expect(index.search('clcd007').map((r) => [r.code, r.rank])).toEqual([['CLCD007', 1]]);
  });
});

// W2-77 (D-186): Find bill takes every item a text finds, not the best 50, and names the ones that were sold.
describe('every item a text finds, for Find bill', () => {
  it('has the same items and ranks as the search, past its 50', () => {
    const index = loaded();
    for (const q of ['BRPD001', '04465-02220', 'plug', 'brake']) {
      const found = index.search(q);
      expect(found.length).toBeGreaterThan(0);
      expect(Object.fromEntries(index.matched(q))).toEqual(
        Object.fromEntries(found.map((r) => [r.id, r.rank])),
      );
    }
    expect(index.matched('  ').size).toBe(0);

    const many = new SearchIndex();
    many.apply({
      items: withSync(
        Array.from({ length: 80 }, (_, i) => ({
          id: `g${i}`,
          code: `GSKT${i}`,
          name: 'GASKET SET',
          status: i % 2 ? 'active' : 'inactive',
        })),
      ),
    });
    // The ones no longer sold too: their bills are still there.
    expect(many.matched('gasket').size).toBe(80);
  });

  it('names one by its code, name and size; null when the counter has no such item', () => {
    expect(loaded().named('i1')).toEqual({
      code: 'BRPD001',
      name: 'BRAKE PADS FRONT COROLLA',
      variant: 'FRONT',
    });
    expect(loaded().named('nobody')).toBeNull();
  });
});

describe('the Stock position sorted by a column (D-179)', () => {
  const none = () => new Map<string, number>();
  const by = (index: SearchIndex, text: string, col: SortBy, up: boolean, stored = none()) =>
    index.position(text, { by: col, up }, () => stored).items.map((r) => r.code);
  /** Four parts as the best match gives them: P1, P2, P3, P4 (the names have the same length). */
  const parts = () => {
    const index = new SearchIndex();
    const item = (n: number, name: string, over: Record<string, unknown> = {}) => ({
      id: `p${n}`,
      code: `P${n}`,
      name: `PART ${name}`,
      status: 'active',
      ...over,
    });
    index.apply({
      price_tiers: withSync([{ id: 't', code: 'RETAIL', name: 'Retail', sort: 1, is_default: true }]),
      brands: withSync([
        { id: 'b-n', name: 'NIBK' },
        { id: 'b-a', name: 'Aisin' },
      ]),
      categories: withSync([
        { id: 'c-p', name: 'PADS' },
        { id: 'c-d', name: 'DISCS' },
      ]),
      vehicle_makes: withSync([
        { id: 'm-t', name: 'TOYOTA' },
        { id: 'm-h', name: 'HONDA' },
      ]),
      items: withSync([
        item(1, 'D', { bin_location: 'R3-A10', brand_id: 'b-n', category_id: 'c-p' }),
        item(2, 'B', { bin_location: 'R3-A2', brand_id: 'b-a', category_id: 'c-d' }),
        item(3, 'C', { bin_location: '' }),
        item(4, 'A', { bin_location: 'R1-A1', brand_id: 'b-n', category_id: 'c-p' }),
      ]),
      item_prices: withSync([
        { id: 'x1', item_id: 'p1', tier_id: 't', price: '90000' },
        { id: 'x2', item_id: 'p2', tier_id: 't', price: '100000' },
        { id: 'x4', item_id: 'p4', tier_id: 't', price: '90000' },
      ]),
      item_compatibility: withSync([
        { id: 'v1', item_id: 'p1', make_id: 'm-t', model: 'VITZ', year_from: 2005, year_to: 2010 },
        { id: 'v2', item_id: 'p2', make_id: 'm-h', model: 'CITY', year_from: 2009, year_to: null },
        { id: 'v4', item_id: 'p4', make_id: 'm-t', model: 'COROLLA', year_from: 2002, year_to: 2008 },
      ]),
    });
    return index;
  };

  it('without a sort it gives what the search gives, and how many were found', () => {
    const index = loaded();
    for (const text of ['brake', 'plug', 'BRPD001', '']) {
      const found = index.search(text);
      expect(index.position(text, null, none)).toEqual({ items: found, total: found.length });
    }
  });

  it('sorts each column both ways; an item without the value is last both ways, and ties keep the best match', () => {
    const index = parts();
    expect(index.search('part').map((r) => r.code)).toEqual(['P1', 'P2', 'P3', 'P4']);
    expect(by(index, 'part', 'item', true)).toEqual(['P4', 'P2', 'P3', 'P1']);
    expect(by(index, 'part', 'item', false)).toEqual(['P1', 'P3', 'P2', 'P4']);
    // Two at Rs 900 keep their order also when it is reversed; P3 has no price.
    expect(by(index, 'part', 'sale', true)).toEqual(['P1', 'P4', 'P2', 'P3']);
    expect(by(index, 'part', 'sale', false)).toEqual(['P2', 'P1', 'P4', 'P3']);
    // A2 before A10: the numbers in a rack count as numbers. An empty rack is no rack.
    expect(by(index, 'part', 'rack', true)).toEqual(['P4', 'P2', 'P1', 'P3']);
    expect(by(index, 'part', 'rack', false)).toEqual(['P1', 'P2', 'P4', 'P3']);
    // Small and capital letters are the same.
    expect(by(index, 'part', 'brand', true)).toEqual(['P2', 'P1', 'P4', 'P3']);
    expect(by(index, 'part', 'category', true)).toEqual(['P2', 'P1', 'P4', 'P3']);
    expect(by(index, 'part', 'fits', true)).toEqual(['P2', 'P4', 'P1', 'P3']);
    expect(by(index, 'part', 'fits', false)).toEqual(['P1', 'P4', 'P2', 'P3']);
  });

  it('takes stock and cost from the database, for every item found, and only when sorting by them', () => {
    const index = parts();
    const asked: [string, string[]][] = [];
    const stored = (col: 'stock' | 'cost', ids: string[]) => {
      asked.push([col, [...ids].sort()]);
      return new Map([
        ['p1', 0],
        ['p2', -2000],
        ['p4', 26000],
      ]);
    };
    const sorted = (col: SortBy, up: boolean) =>
      index.position('part', { by: col, up }, stored).items.map((r) => r.code);
    expect(sorted('stock', false)).toEqual(['P4', 'P1', 'P2', 'P3']);
    expect(sorted('cost', true)).toEqual(['P2', 'P1', 'P4', 'P3']);
    expect(asked).toEqual([
      ['stock', ['p1', 'p2', 'p3', 'p4']],
      ['cost', ['p1', 'p2', 'p3', 'p4']],
    ]);
    sorted('sale', true);
    index.position('part', null, stored);
    expect(asked).toHaveLength(2);
  });

  it('sorts everything found before it cuts to 50, and gives the whole number', () => {
    const index = new SearchIndex();
    // The best match puts the short names first; the cheapest is the very last.
    const items = Array.from({ length: 80 }, (_, i) => ({
      id: `g${i}`,
      code: `GSKT${String(i).padStart(3, '0')}`,
      name: `GASKET ${'X'.repeat(i + 1)}`,
      status: 'active',
    }));
    index.apply({
      price_tiers: withSync([{ id: 't', code: 'RETAIL', name: 'Retail', sort: 1, is_default: true }]),
      items: withSync(items),
      item_prices: withSync(
        items.map((g, i) => ({ id: `x${i}`, item_id: g.id, tier_id: 't', price: String(100000 - i * 100) })),
      ),
    });
    const best = index.position('gasket', null, none);
    expect([best.items.length, best.total, best.items[0]!.code]).toEqual([50, 80, 'GSKT000']);
    const cheap = index.position('gasket', { by: 'sale', up: true }, none);
    expect([cheap.items.length, cheap.total]).toEqual([50, 80]);
    expect(cheap.items.slice(0, 2).map((r) => r.code)).toEqual(['GSKT079', 'GSKT078']);
  });
});

describe('an item for a bill line (POS spec §10)', () => {
  const withUnits = () => {
    const index = loaded();
    index.apply({
      units: withSync([
        { id: 'u-pcs', code: 'PCS', name: 'Piece', allows_fraction: false },
        { id: 'u-m', code: 'METER', name: 'Meter', allows_fraction: true },
      ]),
      items: withSync([
        {
          id: 'i4',
          code: 'FNBL001',
          name: 'FAN BELT CULTUS 4PK-855',
          category_id: 'c-fnbl',
          spec: '4PK-855',
          unit_id: 'u-pcs',
          floor_price: '120000',
          status: 'active',
        },
        { id: 'i9', code: 'HOSE001', name: 'FUEL HOSE', unit_id: 'u-m', status: 'active' },
      ]),
    });
    return index;
  };

  // W2-27 (D-139): and the unit's code, which the printed bill shows after Qty.
  it('takes the price in the bill’s tier, the floor, the unit and whether it allows fractions', () => {
    expect(withUnits().billItem('i1', 't-mech')).toEqual({
      itemId: 'i1',
      code: 'BRPD001',
      name: 'BRAKE PADS FRONT COROLLA',
      variant: 'FRONT',
      spec: null,
      list: 427500,
      floor: null,
      allowsFraction: false,
      // Its unit isn't on this counter: none, rather than a wrong one.
      unit: null,
      // W2-28 (D-140): its rack, for the pick list.
      bin: 'R3-B2',
    });
    // No rack: none (the pick list says so).
    expect(withUnits().billItem('i4', null)?.bin).toBeNull();
    expect(withUnits().billItem('i4', 't-retail')).toMatchObject({
      list: 130000,
      floor: 120000,
      allowsFraction: false,
      unit: 'PCS',
    });
    expect(withUnits().billItem('i9', null)).toMatchObject({
      list: null,
      floor: null,
      allowsFraction: true,
      unit: 'METER',
    });
  });

  it("takes the floor from cost when the item has none of its own; the item's own floor wins (W1-14, D-092)", () => {
    const index = withUnits();
    index.apply({
      item_floors: withSync([
        { item_id: 'i1', floor: '325500' },
        { item_id: 'i4', floor: '99000' },
      ]),
    });
    expect(index.billItem('i1', 't-retail')?.floor).toBe(325500);
    expect(index.billItem('i4', 't-retail')?.floor).toBe(120000);
    expect(index.billItem('i9', null)?.floor).toBeNull();
    // A floor that goes (the item has no cost any more) leaves the list price as the floor again.
    index.apply({
      item_floors: [{ item_id: 'i1', floor: '325500', row_version: '9', deleted_at: '2026-12-31' }],
    });
    expect(index.billItem('i1', 't-retail')?.floor).toBeNull();
  });

  it("falls back to the default tier's price, and is null for an unknown item", () => {
    const index = withUnits();
    expect(index.billItem('i4', 't-mech')?.list).toBe(130000);
    expect(index.billItem('i4', null)?.list).toBe(130000);
    expect(index.billItem('nope', 't-retail')).toBeNull();
  });

  it('gives the prices in another tier for a tier change', () => {
    expect(withUnits().tierPrices(['i1', 'i4', 'i9'], 't-mech')).toEqual({
      i1: 427500,
      i4: 130000,
      i9: null,
    });
  });

  it('lists the tiers in their order', () => {
    expect(withUnits().tiers()).toEqual([
      { id: 't-retail', code: 'RETAIL', name: 'Retail', isDefault: true },
      { id: 't-mech', code: 'MECHANIC', name: 'Mechanic', isDefault: false },
    ]);
  });
});

describe('patches from a pull', () => {
  it('a deleted item is gone, and a changed price shows at once', () => {
    const index = loaded();
    index.apply({
      items: withSync([{ ...cases.catalog.items[3], deleted_at: '2026-10-26T10:00:00Z' }]),
      item_prices: withSync([
        { id: 'p1', item_id: 'i1', tier_id: 't-retail', price: '470000', row_version: '2' },
      ]),
    });
    expect(codes(index, 'FNBL001')).toEqual([]);
    expect(codes(index, '17521')).toEqual(['FNBL002']);
    expect(index.search('BRPD001')[0]!.price).toBe(470000);
  });

  it('a removed identifier no longer finds its item; a new one does', () => {
    const index = loaded();
    index.apply({
      item_identifiers: withSync([
        { id: 'x17', item_id: 'i6', kind: 'oem', value: '17801-0D060', normalized_value: '178010D060' },
      ]).map((r) => ({ ...r, deleted_at: '2026-10-26T10:00:00Z' })),
    });
    expect(codes(index, '17801')).toEqual([]);
    index.apply({
      item_identifiers: withSync([
        { id: 'x30', item_id: 'i6', kind: 'oem', value: '17801-0Y040', normalized_value: '178010Y040' },
      ]),
    });
    expect(codes(index, '17801 0y040')).toEqual(['AFLT001']);
  });

  it('identifiers and vehicle tags that arrive before their item are used once it arrives', () => {
    const index = new SearchIndex();
    index.apply({
      item_identifiers: withSync([
        { id: 'x1', item_id: 'n1', kind: 'oem', value: '12345-67890', normalized_value: '1234567890' },
      ]),
      item_compatibility: withSync([
        { id: 'v1', item_id: 'n1', make_id: null, model: 'HIACE', year_from: 2005 },
      ]),
    });
    expect(index.search('12345')).toEqual([]);
    index.apply({ items: withSync([{ id: 'n1', code: 'NEW001', name: 'NEW PART', status: 'active' }]) });
    expect(codes(index, '12345')).toEqual(['NEW001']);
    expect(codes(index, 'hiace 2010')).toEqual(['NEW001']);
  });

  it('new, renamed, re-coded and deleted items are right in the group their code starts (W2-57)', () => {
    const index = loaded();
    expect(codes(index, 'fnbl')).toEqual(['FNBL001', 'FNBL002']);
    const [i4, i5] = ['i4', 'i5'].map((id) => cases.catalog.items.find((i) => i.id === id)!);
    index.apply({
      items: withSync([
        { id: 'n1', code: 'FNBL003', name: 'V BELT', status: 'active' },
        // Its own name now starts with the letters: a word match, above the group.
        { ...i5, name: 'FNBL MEHRAN', row_version: '2' },
      ]),
    });
    expect(codes(index, 'fnbl')).toEqual(['FNBL002', 'FNBL001', 'FNBL003']);
    index.apply({
      items: withSync([
        { ...i4, deleted_at: '2026-12-23T10:00:00Z' },
        { id: 'n1', code: 'VBLT001', name: 'V BELT', status: 'active', row_version: '3' },
      ]),
    });
    expect(codes(index, 'fnbl')).toEqual(['FNBL002']);
    expect(codes(index, 'vblt')).toEqual(['VBLT001']);
  });

  it('a renamed vehicle make is found by its new name', () => {
    const index = loaded();
    index.apply({ vehicle_makes: withSync([{ id: 'm-suzuki', name: 'PAK SUZUKI', row_version: '2' }]) });
    expect(codes(index, 'pak cultus')).toEqual(['FNBL001']);
  });
});

describe('speed (POS-02: results within 100 ms of a key press)', () => {
  const WORDS = ['BRAKE', 'PADS', 'FAN', 'BELT', 'AIR', 'FILTER', 'OIL', 'CLUTCH', 'PLATE', 'WATER', 'PUMP'];
  const MODELS = ['COROLLA', 'CIVIC', 'MEHRAN', 'CULTUS', 'ALTO', 'CITY', 'VITZ', 'HIACE', 'BOLAN', 'SWIFT'];
  const big = () => {
    let seed = 20261026;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!;
    const items = [];
    const identifiers = [];
    const vehicles = [];
    for (let i = 0; i < 20_000; i++) {
      const code = `${pick(['ABEA', 'BRPD', 'FNBL', 'AFLT'])}${String(i).padStart(5, '0')}`;
      items.push({
        id: `i${i}`,
        code,
        name: `${pick(WORDS)} ${pick(WORDS)} ${pick(MODELS)} ${i}`,
        status: 'active',
      });
      identifiers.push({
        id: `b${i}`,
        item_id: `i${i}`,
        kind: 'barcode',
        value: code,
        normalized_value: code,
      });
      const oem = `${10000 + Math.floor(rnd() * 89999)}${pick(['A', 'B', 'C'])}${Math.floor(rnd() * 9999)}`;
      identifiers.push({ id: `o${i}`, item_id: `i${i}`, kind: 'oem', value: oem, normalized_value: oem });
      vehicles.push({
        id: `v${i}`,
        item_id: `i${i}`,
        model: pick(MODELS),
        year_from: 2000 + (i % 20),
        year_to: null,
      });
    }
    const index = new SearchIndex();
    index.apply({
      items: withSync(items),
      item_identifiers: withSync(identifiers),
      item_compatibility: withSync(vehicles),
    });
    return index;
  };

  // Built once: under the full parallel run, building 20,000 items twice took longer than a test's 5 seconds.
  let index: SearchIndex;
  beforeAll(() => {
    index = big();
    index.warm();
  }, 60_000);

  it('the first search after start-up is within the budget too, once the index is warmed', () => {
    const start = performance.now();
    index.search('brake pads corolla');
    expect(performance.now() - start).toBeLessThan(100);
  });

  it('answers typical searches on 20,000 items in well under 50 ms', () => {
    const queries = [
      'brake pads corolla',
      'fan belt',
      '17',
      '1752',
      'BRPD00012',
      'clutch plate civic 2015',
      'f',
      'oil',
      // The letters of a code, alone and with a word (W2-57): a quarter of the catalog each.
      'BRPD',
      'aflt corolla',
    ];
    index.search('warm up');
    const times: number[] = [];
    for (let i = 0; i < 80; i++) {
      const q = queries[i % queries.length]!;
      const start = performance.now();
      index.search(q);
      times.push(performance.now() - start);
    }
    // The median, not the slowest: in the full parallel run (48 test files sharing the CPU) single queries stall for
    // reasons outside the search. Alone, even with coverage, the slowest query is about 18 ms; the real catalog
    // measured 3–19 ms in the browser (plan, Verify 2).
    times.sort((a, b) => a - b);
    expect(times[times.length / 2]).toBeLessThan(50);
  }, 30_000);

  it('sorts a quarter of 20,000 items by a text column without a wait anyone notices (D-179)', () => {
    // A press on a heading, not a key press of the search: 300 ms at most, where the search has 50.
    index.position('BRPD', { by: 'item', up: true }, () => new Map());
    const times = (['item', 'fits', 'sale', 'item', 'fits'] as const).map((col) => {
      const start = performance.now();
      expect(index.position('BRPD', { by: col, up: false }, () => new Map()).total).toBeGreaterThan(4000);
      return performance.now() - start;
    });
    times.sort((a, b) => a - b);
    expect(times[2]).toBeLessThan(300);
  }, 30_000);
});
