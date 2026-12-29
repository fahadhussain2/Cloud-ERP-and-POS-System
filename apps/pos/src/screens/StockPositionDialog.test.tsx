import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { qty as toQty, type Money } from '@erp/domain';

import type { CostPrice } from '../db/cost-prices';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import type { SearchResult, StockQty } from '../search/search-index';
import type { Sort } from '../search/sort';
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
  const searched: [string, Sort | null][] = [];
  const added: string[] = [];
  const closed = { n: 0 };
  render(
    <I18nextProvider i18n={i18n}>
      <StockPositionDialog
        // The worker sorts; here the reversed list stands for any order but the best match.
        position={(text, sort) => {
          searched.push([text, sort]);
          return Promise.resolve({ items: sort ? [...RESULTS].reverse() : RESULTS, total: RESULTS.length });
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
    expect(searched).toEqual([['brpd', null]]);
    fireEvent.change(box(), { target: { value: 'hose' } });
    await waitFor(() => expect(searched.at(-1)).toEqual(['hose', null]));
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
    const bar = document.querySelector<HTMLElement>('[data-slot="dialog-footer"]')!;
    const buttons = () =>
      within(bar)
        .getAllByRole('button')
        .map((b) => b.textContent);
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
    const { added } = open({ position: () => Promise.resolve({ items: [], total: 0 }), initialText: 'xyz' });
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

  describe('Enter before the search has answered (a scan is faster than the search)', () => {
    /** A search that answers when the test says so; the first text is answered at once. */
    const slow = (over: Partial<Parameters<typeof StockPositionDialog>[0]> = {}) => {
      const waiting = new Map<string, () => void>();
      const f = open({
        position: (text) =>
          text === 'brpd'
            ? Promise.resolve({ items: RESULTS, total: RESULTS.length })
            : new Promise((done) => {
                const items = text === 'none' ? [] : [result(text)];
                waiting.set(text, () => done({ items, total: items.length }));
              }),
        ...over,
      });
      const answer = (text: string) =>
        act(async () => {
          waiting.get(text)!();
          await new Promise((done) => setTimeout(done, 0));
        });
      return { ...f, answer };
    };
    const scan = (text: string) => {
      fireEvent.change(box(), { target: { value: text } });
      fireEvent.keyDown(box(), { key: 'Enter' });
    };

    it('waits and adds the item of the new text, never the row still on screen', async () => {
      const { added, answer } = slow();
      await screen.findAllByRole('option');
      scan('NEW1');
      expect(added).toEqual([]);
      await answer('NEW1');
      expect(added).toEqual(['id-NEW1']);
    });

    it('adds one, also when Enter is pressed again or the button is clicked while it waits', async () => {
      const { added, answer } = slow();
      await screen.findAllByRole('option');
      scan('NEW1');
      fireEvent.keyDown(box(), { key: 'Enter' });
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${en.position.add}`) }));
      await answer('NEW1');
      expect(added).toEqual(['id-NEW1']);
    });

    it('adds nothing when the text changes again, or nothing is found', async () => {
      const { added, answer } = slow();
      await screen.findAllByRole('option');
      scan('NEW1');
      fireEvent.change(box(), { target: { value: 'NEW2' } });
      await answer('NEW1');
      await answer('NEW2');
      expect(added).toEqual([]);
      scan('none');
      await answer('none');
      expect(added).toEqual([]);
      // The next one is added as usual.
      scan('NEW3');
      await answer('NEW3');
      expect(added).toEqual(['id-NEW3']);
    });

    it('adds nothing once the screen is closed', async () => {
      const { added, answer } = slow();
      await screen.findAllByRole('option');
      scan('NEW1');
      cleanup();
      await answer('NEW1');
      expect(added).toEqual([]);
    });

    it('right after opening it adds the counter’s item, not the first of the list', async () => {
      let go = () => {};
      const { added } = open({
        initialItemId: 'id-BRPD003',
        position: () => new Promise((done) => (go = () => done({ items: RESULTS, total: RESULTS.length }))),
      });
      fireEvent.keyDown(box(), { key: 'Enter' });
      await act(async () => {
        go();
        await new Promise((done) => setTimeout(done, 0));
      });
      expect(added).toEqual(['id-BRPD003']);
    });
  });

  describe('sorted by a column (D-179)', () => {
    const heading = (name: string) => screen.getByRole('columnheader', { name });
    const press = (name: string) => fireEvent.click(within(heading(name)).getByRole('button'));
    const orders = (searched: [string, Sort | null][]) => searched.map(([, sort]) => sort);
    const label = () => screen.queryByTestId('sorted-by')?.textContent ?? null;
    const sorts = en.position.sorts;
    const last = () => cell(rows()[0]!, 'code').textContent === 'HOSE001';

    it('a press sorts, the next reverses, the third goes back to the best match', async () => {
      const { searched } = open();
      await screen.findAllByRole('option');
      expect(label()).toBeNull();
      press(en.position.sale);
      await waitFor(() => expect(last()).toBe(true));
      expect(heading(en.position.sale).getAttribute('aria-sort')).toBe('ascending');
      expect(label()).toBe(sorts.saleUp);
      press(en.position.sale);
      expect(heading(en.position.sale).getAttribute('aria-sort')).toBe('descending');
      expect(label()).toBe(sorts.saleDown);
      press(en.position.sale);
      await waitFor(() => expect(last()).toBe(false));
      expect(heading(en.position.sale).getAttribute('aria-sort')).toBe('none');
      expect(label()).toBeNull();
      expect(orders(searched)).toEqual([null, { by: 'sale', up: true }, { by: 'sale', up: false }, null]);
    });

    it('Stock starts with the most; another heading starts afresh', async () => {
      const { searched } = open();
      await screen.findAllByRole('option');
      press(en.position.stock);
      expect(label()).toBe(sorts.stockDown);
      press(en.position.rack);
      expect(label()).toBe(sorts.rackUp);
      expect(heading(en.position.stock).getAttribute('aria-sort')).toBe('none');
      await waitFor(() =>
        expect(orders(searched)).toEqual([null, { by: 'stock', up: false }, { by: 'rack', up: true }]),
      );
    });

    it('selects the first row and gives the table the keys, so Enter adds what stands first', async () => {
      const { added } = open({ initialItemId: 'id-BRPD003' });
      await waitFor(() => expect(rows()[2]!.getAttribute('aria-selected')).toBe('true'));
      press(en.position.item);
      await waitFor(() => expect(last()).toBe(true));
      expect(rows()[0]!.getAttribute('aria-selected')).toBe('true');
      key('Enter');
      expect(added).toEqual(['id-HOSE001']);
    });

    it('← → go through the columns and the best match, S reverses; in the search box they do nothing', async () => {
      const { searched } = open();
      await screen.findAllByRole('option');
      for (const k of ['ArrowRight', 'ArrowLeft', 's']) fireEvent.keyDown(box(), { key: k });
      expect(label()).toBeNull();
      key('ArrowDown');
      // S has nothing to reverse yet.
      key('s');
      expect(label()).toBeNull();
      const seen: (string | null)[] = [];
      for (let i = 0; i < 8; i++) {
        key('ArrowRight');
        seen.push(label());
      }
      // The hidden cost price is passed over.
      expect(seen).toEqual([
        sorts.itemUp,
        sorts.stockDown,
        sorts.saleUp,
        sorts.rackUp,
        sorts.brandUp,
        sorts.categoryUp,
        sorts.fitsUp,
        null,
      ]);
      key('ArrowLeft');
      expect(label()).toBe(sorts.fitsUp);
      key('S');
      expect(label()).toBe(sorts.fitsDown);
      await waitFor(() => expect(orders(searched).at(-1)).toEqual({ by: 'fits', up: false }));
    });

    it('the × of the label goes back to the best match', async () => {
      open();
      await screen.findAllByRole('option');
      press(en.position.brand);
      await waitFor(() => expect(last()).toBe(true));
      fireEvent.click(screen.getByRole('button', { name: en.position.bestMatch }));
      expect(label()).toBeNull();
      await waitFor(() => expect(last()).toBe(false));
      // The table has the keys, not a button that is gone.
      key('ArrowDown');
      expect(rows()[1]!.getAttribute('aria-selected')).toBe('true');
    });

    it('a new search text goes back to the best match, in one search', async () => {
      const { searched } = open();
      await screen.findAllByRole('option');
      press(en.position.item);
      await waitFor(() => expect(last()).toBe(true));
      fireEvent.change(box(), { target: { value: 'hose' } });
      expect(label()).toBeNull();
      await waitFor(() => expect(last()).toBe(false));
      expect(searched).toEqual([
        ['brpd', null],
        ['brpd', { by: 'item', up: true }],
        ['hose', null],
      ]);
    });

    it('the cost price can be sorted only while it is shown; the order stays when it hides', async () => {
      open();
      await screen.findAllByRole('option');
      expect(within(heading(en.position.cost)).queryByRole('button')).toBeNull();
      key('ArrowDown');
      key('c');
      press(en.position.cost);
      expect(label()).toBe(sorts.costUp);
      await waitFor(() => expect(last()).toBe(true));
      key('c');
      expect(cell(rows()[0]!, 'cost').textContent).toBe('•••');
      expect(label()).toBe(sorts.costUp);
      expect(last()).toBe(true);
      expect(within(heading(en.position.cost)).queryByRole('button')).toBeNull();
      // From here the keys go on to the next column, and don't come back to it.
      key('ArrowRight');
      expect(label()).toBe(sorts.saleUp);
      key('ArrowLeft');
      expect(label()).toBe(sorts.stockDown);
    });

    it('with more found than shown, the count says how many of how many', async () => {
      open({ position: () => Promise.resolve({ items: RESULTS, total: 1312 }) });
      expect(await screen.findByText('4 of 1,312 items')).toBeDefined();
    });

    it('with nothing found there is nothing to sort', async () => {
      open({ position: () => Promise.resolve({ items: [], total: 0 }), initialText: 'xyz' });
      await screen.findByText(en.search.none.replace('{{text}}', 'xyz'));
      expect(within(heading(en.position.item)).queryByRole('button')).toBeNull();
      expect(screen.queryByText(en.position.reverse)).toBeNull();
    });
  });
});
