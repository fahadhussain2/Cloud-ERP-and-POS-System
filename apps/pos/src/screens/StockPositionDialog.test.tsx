import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { qty as toQty, type Money } from '@erp/domain';

import type { CostPrice } from '../db/cost-prices';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import type { SearchOptions, SearchResult, StockQty } from '../search/search-index';
import { StockPositionDialog } from './StockPositionDialog';

// Stock position (`Alt+I`, W2-48, D-157; the look of W2-59 part F, D-169): the counter's search in a big table: Item
// (code, part number) · Stock · Cost price · Sale price · Rack · Brand (origin) · Category (size, unit) · Fits, and every
// vehicle of the selected item in a line under it. Stock in hand is the Shop only; the sale price is the default tier's (the worker's search without
// a tier); the cost price is the last purchase price, hidden until C in the table, again after 10 seconds.

const MONEY = { locale: 'en-PK', currency: 'PKR', minorUnits: 2 };
const BOUGHT = '2026-11-28T10:15:00.000Z';
const COROLLA = { make: 'TOYOTA', model: 'COROLLA', yearFrom: 2009, yearTo: 2014 };
const PRIUS = { make: 'TOYOTA', model: 'PRIUS', yearFrom: 2010, yearTo: 2015 };
const AURIS = { make: 'TOYOTA', model: 'AURIS', yearFrom: null, yearTo: 2018 };
/** Whole units in, thousandths stored, as the worker gives them. */
const stock = (shop: number, godown = 0): StockQty[] => [
  { locationId: 'l-shop', name: 'Shop', kind: 'shop', qty: toQty(Math.round(shop * 1000)) },
  { locationId: 'l-godown', name: 'Godown', kind: 'storage', qty: toQty(Math.round(godown * 1000)) },
];
const result = (code: string, over: Partial<SearchResult> = {}): SearchResult => ({
  id: `id-${code}`,
  code,
  name: `PART ${code}`,
  variant: null,
  spec: null,
  oem: null,
  vehicle: null,
  brand: null,
  category: null,
  origin: null,
  unit: null,
  vehicles: [],
  bin: null,
  status: 'active',
  price: 450000,
  rank: 4,
  fraction: false,
  stock: stock(8, 4),
  ...over,
});
const RESULTS = [
  result('BRPD001', {
    name: 'BRAKE PADS FRONT COROLLA',
    variant: 'FRONT',
    oem: '04465-02220',
    brand: 'KASHIYAMA',
    category: 'BRAKE PADS',
    origin: 'JAPAN',
    unit: 'SET',
    vehicle: COROLLA,
    vehicles: [COROLLA, PRIUS, AURIS],
    bin: 'R3-B2',
    stock: stock(8, 4),
  }),
  result('BRPD002', { stock: stock(0, 6), price: null, vehicle: PRIUS, vehicles: [PRIUS, COROLLA] }),
  result('BRPD003', { stock: stock(-2) }),
  result('HOSE001', { stock: stock(4.5), fraction: true }),
];
const COSTS: Record<string, CostPrice> = {
  'id-BRPD001': { cost: 385000 as Money, boughtAt: BOUGHT },
  'id-BRPD003': { cost: 120000 as Money, boughtAt: null },
  'id-HOSE001': { cost: 9000 as Money, boughtAt: BOUGHT },
};
const plain = (s: string | null | undefined) => (s ?? '').replaceAll(String.fromCharCode(160), ' ');

function open(over: Partial<Parameters<typeof StockPositionDialog>[0]> = {}) {
  const searched: [string, SearchOptions | undefined][] = [];
  const added: string[] = [];
  const closed = { n: 0 };
  render(
    <I18nextProvider i18n={i18n}>
      <StockPositionDialog
        search={(text, opts) => {
          searched.push([text, opts]);
          return Promise.resolve(text.trim() === '' ? [] : RESULTS);
        }}
        costPrices={(ids) =>
          Promise.resolve(Object.fromEntries(ids.filter((id) => COSTS[id]).map((id) => [id, COSTS[id]!])))
        }
        initialText="brpd"
        initialItemId={null}
        mayViewCost
        money={MONEY}
        onAdd={(id) => added.push(id)}
        onClose={() => closed.n++}
        {...over}
      />
    </I18nextProvider>,
  );
  return { searched, added, closed };
}
const box = () => screen.getByRole('combobox', { name: en.position.search });
const rows = () => screen.getAllByRole('option');
const cell = (row: HTMLElement, id: string) => within(row).getByTestId(id);
const key = (k: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key: k });

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('StockPositionDialog', () => {
  it("opens with the counter's search text, searching as the counter does but at the default tier's price", async () => {
    const { searched } = open();
    expect((box() as HTMLInputElement).value).toBe('brpd');
    expect(await screen.findAllByRole('option')).toHaveLength(4);
    // No tier: the worker's search gives the default tier's price (owner answer 4: always Retail).
    expect(searched).toEqual([['brpd', undefined]]);
    fireEvent.change(box(), { target: { value: 'hose' } });
    await waitFor(() => expect(searched.at(-1)).toEqual(['hose', undefined]));
  });

  it('shows eight columns; code, part number, origin, size and unit stand under what they belong to', async () => {
    open();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      en.position.item,
      en.position.stock,
      en.position.cost,
      en.position.sale,
      en.position.rack,
      en.position.brand,
      en.position.category,
      en.position.fits,
    ]);
    const [pads, , plainPart] = await screen.findAllByRole('option');
    expect(cell(pads!, 'name').textContent).toBe('BRAKE PADS FRONT COROLLA');
    expect(cell(pads!, 'code').textContent).toBe('BRPD001');
    expect(cell(pads!, 'part').textContent).toBe('04465-02220');
    expect(cell(pads!, 'brand').textContent).toBe('KASHIYAMA');
    expect(cell(pads!, 'origin').textContent).toBe('JAPAN');
    expect(cell(pads!, 'category').textContent).toBe('BRAKE PADS');
    expect(cell(pads!, 'size').textContent).toBe('FRONT · SET');
    expect(cell(pads!, 'rack').textContent).toBe('R3-B2');
    expect(plain(cell(pads!, 'sale').textContent)).toBe('Rs 4,500');
    // Nothing known: empty, never "null", and no lone dot.
    for (const id of ['brand', 'category', 'rack', 'fits']) expect(cell(plainPart!, id).textContent).toBe('');
    for (const id of ['part', 'origin', 'size']) expect(within(plainPart!).queryByTestId(id)).toBeNull();
  });

  it('has the cells of a row in the order of the headings, with and without the cost price', async () => {
    const CELLS = ['name', 'in-hand', 'cost', 'sale', 'rack', 'brand', 'category', 'fits'];
    const inOrder = (row: HTMLElement) =>
      [...row.querySelectorAll<HTMLElement>('[data-testid]')]
        .map((e) => e.dataset['testid']!)
        .filter((id) => CELLS.includes(id));
    open();
    expect(inOrder((await screen.findAllByRole('option'))[0]!)).toEqual(CELLS);
    cleanup();
    open({ mayViewCost: false });
    expect(inOrder((await screen.findAllByRole('option'))[0]!)).toEqual(CELLS.filter((id) => id !== 'cost'));
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      en.position.item,
      en.position.stock,
      en.position.sale,
      en.position.rack,
      en.position.brand,
      en.position.category,
      en.position.fits,
    ]);
  });

  it('shows the first vehicle and +N; the line under the table lists every vehicle of the selected item', async () => {
    open();
    const [pads, rear] = await screen.findAllByRole('option');
    const line = () => screen.getByTestId('vehicles').textContent;
    expect(cell(pads!, 'fits').textContent).toBe('TOYOTA COROLLA 2009–2014+2');
    expect(cell(rear!, 'fits').textContent).toBe('TOYOTA PRIUS 2010–2015+1');
    expect(line()).toBe('TOYOTA COROLLA 2009–2014 · TOYOTA PRIUS 2010–2015 · TOYOTA AURIS to 2018');
    key('ArrowDown');
    expect(line()).toBe('TOYOTA PRIUS 2010–2015 · TOYOTA COROLLA 2009–2014');
    key('ArrowDown');
    expect(line()).toBe(en.position.noVehicle);
    fireEvent.change(box(), { target: { value: '' } });
    await waitFor(() => expect(screen.queryAllByRole('option')).toHaveLength(0));
    expect(line()).toBe('');
  });

  it('shows how many items were found beside the search box', async () => {
    open();
    expect(await screen.findByText(en.position.found_other.replace('{{count}}', '4'))).toBeDefined();
    expect(en.position.found_one.replace('{{count}}', '1')).toBe('1 item');
  });

  it('has one bar: the way back, the cost price, and the main button that does what Enter does', async () => {
    const { added, closed } = open();
    await screen.findAllByRole('option');
    const buttons = () => screen.getAllByRole('button').map((b) => b.textContent);
    expect(buttons()).toEqual([
      `${en.position.close}Esc`,
      `${en.position.showCost}C`,
      `${en.position.add}Enter`,
    ]);
    const press = (name: string) =>
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }));
    press(en.position.showCost);
    await waitFor(() => expect(plain(cell(rows()[0]!, 'cost').textContent)).toBe('Rs 3,850'));
    expect(buttons()[1]).toBe(`${en.position.hideCost}C`);
    // The table has the keys now, so C hides it again.
    key('c');
    expect(cell(rows()[0]!, 'cost').textContent).toBe('•••');
    press(en.position.add);
    expect(added).toEqual(['id-BRPD001']);
    // Enter on a button is that button's.
    const close = screen.getByRole('button', { name: new RegExp(`^${en.position.close}`) });
    close.focus();
    key('Enter');
    expect(added).toHaveLength(1);
    press(en.position.close);
    expect(closed.n).toBe(1);
  });

  it('with nothing found, the main button is off and adds nothing', async () => {
    const { added } = open({ search: () => Promise.resolve([]), initialText: 'xyz' });
    expect(await screen.findByText(en.search.none.replace('{{text}}', 'xyz'))).toBeDefined();
    const add = screen.getByRole('button', { name: new RegExp(`^${en.position.add}`) });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(add);
    key('Enter');
    expect(added).toEqual([]);
  });

  it('Stock is the Shop only: 0 grey, below zero red, fractions only where the unit allows', async () => {
    open();
    const [pads, noShop, short, hose] = await screen.findAllByRole('option');
    // 8 in the Shop and 4 in the Godown: 8.
    expect(cell(pads!, 'in-hand').textContent).toBe('8');
    expect(cell(noShop!, 'in-hand').textContent).toBe('0');
    expect(cell(noShop!, 'in-hand').className).toContain('text-muted-foreground');
    expect(cell(short!, 'in-hand').textContent).toBe('-2');
    expect(cell(short!, 'in-hand').className).toContain('text-bad');
    expect(cell(hose!, 'in-hand').textContent).toBe('4.5');
    expect(cell(noShop!, 'sale').textContent).toBe(en.search.noPrice);
  });

  it('hides the cost price until C in the table, and hides it again after 10 seconds', async () => {
    open();
    await screen.findAllByRole('option');
    await waitFor(() => expect(cell(rows()[0]!, 'cost').textContent).toBe('•••'));
    // In the search box, C is a letter.
    fireEvent.keyDown(box(), { key: 'c' });
    expect(cell(rows()[0]!, 'cost').textContent).toBe('•••');
    vi.useFakeTimers();
    key('ArrowDown');
    key('c');
    expect(plain(cell(rows()[0]!, 'cost').textContent)).toBe('Rs 3,850');
    expect(plain(cell(rows()[3]!, 'cost').textContent)).toBe('Rs 90');
    act(() => {
      vi.advanceTimersByTime(9_999);
    });
    expect(plain(cell(rows()[0]!, 'cost').textContent)).toBe('Rs 3,850');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(cell(rows()[0]!, 'cost').textContent).toBe('•••');
  });

  it('C again hides it at once', async () => {
    open();
    await screen.findAllByRole('option');
    await waitFor(() => expect(cell(rows()[0]!, 'cost').textContent).toBe('•••'));
    key('ArrowDown');
    key('C');
    expect(plain(cell(rows()[0]!, 'cost').textContent)).toBe('Rs 3,850');
    key('C');
    expect(cell(rows()[0]!, 'cost').textContent).toBe('•••');
  });

  it('an item never bought shows —, also with the cost price shown', async () => {
    open();
    await screen.findAllByRole('option');
    key('ArrowDown');
    key('c');
    await waitFor(() => expect(cell(rows()[1]!, 'cost').textContent).toBe('—'));
  });

  it('without the permission there is no Cost price column, and C does nothing', async () => {
    open({ mayViewCost: false });
    await screen.findAllByRole('option');
    expect(screen.queryByRole('columnheader', { name: en.position.cost })).toBeNull();
    // No button for it either.
    expect(screen.queryByRole('button', { name: new RegExp(en.position.showCost) })).toBeNull();
    key('ArrowDown');
    key('c');
    expect(within(rows()[0]!).queryByTestId('cost')).toBeNull();
    expect(screen.queryByText(/Rs 3,850/)).toBeNull();
  });

  it("highlights the counter's selected item when it opens", async () => {
    open({ initialItemId: 'id-BRPD003' });
    await waitFor(() => expect(rows()[2]!.getAttribute('aria-selected')).toBe('true'));
  });

  it('Enter adds the selected item; F2 goes back to the search box; Esc closes', async () => {
    const { added, closed } = open();
    await screen.findAllByRole('option');
    key('ArrowDown');
    expect(rows()[1]!.getAttribute('aria-selected')).toBe('true');
    key('F2');
    expect(document.activeElement).toBe(box());
    key('Enter');
    expect(added).toEqual(['id-BRPD002']);
    key('Escape');
    await waitFor(() => expect(closed.n).toBe(1));
  });
});
