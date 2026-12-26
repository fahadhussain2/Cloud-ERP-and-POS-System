import type { Locator, Page } from '@playwright/test';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import { menu, report, settled, signInAsOwner } from './backoffice';
import { expect, test } from './counter-test';

// W2-45 plan (D-156): the table view. The heading row has a light fill and semibold names, and with the row lines it
// runs to the edges of the table's box; Download CSV and Print are icons at the end of the search and filters row; the
// page is white (in dark, the panel's colour). On paper the heading is plain. Measured on the screen as drawn, in both
// themes. Reads only.

const style = (l: Locator, property: string) =>
  l.evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), property);

/** The theme the back office shows now. */
const theme = (page: Page) => page.evaluate(() => document.documentElement.getAttribute('data-theme'));

async function openBills(page: Page): Promise<Locator> {
  await signInAsOwner(page);
  await menu(page, bo.nav.bills);
  await settled(page);
  const table = page.getByRole('table', { name: bo.nav.bills });
  await expect(table).toBeVisible();
  return table;
}

/** The heading fills the box from border to border, and the page behind is the panel's colour. */
async function expectTableView(
  page: Page,
  table: Locator,
  colours: { tint: string; page: string },
  top = true,
) {
  const heads = table.getByRole('columnheader');
  for (const head of [heads.first(), heads.last()]) {
    expect(await style(head, 'background-color')).toBe(colours.tint);
    expect(await style(head, 'font-weight')).toBe('600');
  }
  const box = table.locator('xpath=ancestor::*[@data-slot="table-box"][1]');
  const b = (await box.boundingBox())!;
  const first = (await heads.first().boundingBox())!;
  const last = (await heads.last().boundingBox())!;
  // Inside the box's 1 px border, to the pixel.
  expect(Math.abs(first.x - (b.x + 1))).toBeLessThanOrEqual(1);
  expect(Math.abs(last.x + last.width - (b.x + b.width - 1))).toBeLessThanOrEqual(1);
  // At the top of its box, the heading's end cells take its rounded corners; under a title or a search bar, none.
  if (top) {
    expect(await style(heads.first(), 'clip-path')).toMatch(/round 9px/);
    expect(await style(heads.last(), 'clip-path')).toMatch(/round 0(px)? 9px/);
  } else {
    expect(await style(heads.first(), 'clip-path')).toBe('none');
  }
  // W2-46: nothing paints over the box's rounded corners: the heading row, the totals row and the rows have no
  // background of their own, only their cells (the owner saw the border vanish at the corners on staging).
  const clear = 'rgba(0, 0, 0, 0)';
  expect(await style(table.locator('thead'), 'background-color')).toBe(clear);
  expect(await style(table.locator('thead tr'), 'background-color')).toBe(clear);
  const foot = table.locator('tfoot');
  if ((await foot.count()) > 0) expect(await style(foot, 'background-color')).toBe(clear);
  // The page behind the boxes: main's frame, under the menu and the top bar.
  expect(await style(page.locator('main').locator('xpath=../..'), 'background-color')).toBe(colours.page);
}

test('Bills: a filled heading to the edges, CSV and Print as icons at the end of the filter row, a white page', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  const table = await openBills(page);
  expect(await theme(page)).toBe('light');
  await expectTableView(page, table, { tint: 'rgb(238, 242, 245)', page: 'rgb(255, 255, 255)' });

  // The search and the filters as before; the two icons after them, at the row's end, on the same line.
  const row = page.getByRole('search', { name: bo.reports.frame.filters });
  const status = (await row.getByRole('combobox', { name: bo.salesDocuments.filter.status }).boundingBox())!;
  const csv = row.getByRole('link', { name: bo.reports.csv });
  const print = row.getByRole('button', { name: bo.reports.frame.print });
  await expect(csv).toHaveText('');
  await expect(print).toHaveText('');
  const c = (await csv.boundingBox())!;
  const p = (await print.boundingBox())!;
  const r = (await row.boundingBox())!;
  expect(c.x).toBeGreaterThan(status.x + status.width);
  expect(Math.abs(c.y + c.height / 2 - (status.y + status.height / 2))).toBeLessThanOrEqual(2);
  expect(p.x).toBeGreaterThan(c.x);
  expect(Math.abs(p.x + p.width - (r.x + r.width))).toBeLessThanOrEqual(1);
  await expect(page.locator('main header').getByRole('link', { name: bo.reports.csv })).toHaveCount(0);

  // Hovering an icon names it.
  await csv.hover();
  await expect(page.getByRole('tooltip')).toHaveText(bo.reports.csv);

  // Paper: the heading has no fill.
  await page.emulateMedia({ media: 'print' });
  expect(await style(table.getByRole('columnheader').first(), 'background-color')).toBe('rgba(0, 0, 0, 0)');
  await page.emulateMedia({ media: 'screen' });
});

test('Bills in dark: the heading takes the dark fill, and the page the panel colour', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const table = await openBills(page);
  // The owner's theme is System (theme.spec sets Dark and goes back to System, after this flow).
  expect(await theme(page)).toBe('dark');
  await expectTableView(page, table, { tint: 'rgb(34, 45, 56)', page: 'rgb(22, 30, 38)' });
  await page.emulateMedia({ colorScheme: 'light' });
});

// W2-45 part B: every other screen's tables. Customers (a list under its search bar) and a new goods receipt's lines
// (a table under its title, its item picker inside), in both themes.
const LIGHT = { tint: 'rgb(238, 242, 245)', page: 'rgb(255, 255, 255)' };
const DARK = { tint: 'rgb(34, 45, 56)', page: 'rgb(22, 30, 38)' };

for (const [scheme, colours] of [
  ['light', LIGHT],
  ['dark', DARK],
] as const) {
  test(`Customers and a new goods receipt's lines, ${scheme}: the heading filled to the box's edges`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await signInAsOwner(page);
    expect(await theme(page)).toBe(scheme);

    await menu(page, bo.nav.customers);
    await settled(page);
    const customers = page.getByRole('table', { name: bo.customers.title });
    await expect(customers).toBeVisible();
    // W2-46: its search sits above the box, so the heading is the box's top and rounds with it.
    await expectTableView(page, customers, colours);

    // The lines table is at least 980 px wide (W2-16), so at 1280 px with the menu open it scrolls sideways a little,
    // as it did before; measured on a window it fits.
    await page.setViewportSize({ width: 1440, height: 900 });
    await menu(page, bo.nav.receipts);
    await page.getByRole('link', { name: bo.purchasing.receipts.add }).click();
    await expect(
      page.getByRole('heading', { name: bo.purchasing.receipts.new, level: 1, exact: true }),
    ).toBeVisible();
    const lines = page.getByRole('table', { name: bo.purchasing.receipts.lines });
    await expect(lines).toBeVisible();
    await expectTableView(page, lines, colours, false);
    // The title stays where it was: 14 px in from the box's border.
    const box = (await lines.locator('xpath=ancestor::*[@data-slot="table-box"][1]').boundingBox())!;
    const title = (await page
      .getByRole('region', { name: bo.purchasing.receipts.lines })
      .getByRole('heading', { name: bo.purchasing.receipts.lines })
      .boundingBox())!;
    expect(Math.abs(title.x - (box.x + 1 + 14))).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.emulateMedia({ colorScheme: 'light' });
  });
}

// W2-46 (the owner, on staging): Customers laid out as Bills (as are Fitters and Suppliers, from the same pieces), and
// no line under an open menu group.
test('Customers as Bills: the search above the box, the count at the bottom, rows as tall as a line of text', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await signInAsOwner(page);
  await menu(page, bo.nav.customers);
  await settled(page);
  const table = page.getByRole('table', { name: bo.customers.title });
  await expect(table).toBeVisible();
  const box = table.locator('xpath=ancestor::*[@data-slot="table-box"][1]');
  await expect(box.getByRole('searchbox')).toHaveCount(0);
  const search = (await page.getByRole('searchbox', { name: bo.customers.search }).boundingBox())!;
  const b = (await box.boundingBox())!;
  expect(search.y + search.height).toBeLessThan(b.y);

  // The count in the totals row, as Bills: "Customers 2".
  const listed = await table.locator('tbody tr').count();
  await expect(table.locator('tfoot')).toHaveText(`${bo.customers.title}${listed}`);

  // A row with its Edit, Deactivate and Delete icons is as tall as a row of text: 20 px of text, 8 px above and below,
  // and its line.
  const row = (await table.locator('tbody tr').first().boundingBox())!;
  expect(Math.abs(row.height - 37)).toBeLessThanOrEqual(1);

  // The open group in the menu (Sales) has no line down its side; its entries keep their indent.
  const group = page.locator('[data-slot="menu-panel"][data-state="open"] ul').first();
  expect(await style(group, 'border-inline-start-width')).toBe('0px');
  expect(await style(group, 'padding-inline-start')).toBe('10px');
});

// W2-47 (the owner, on staging): loading again, Customers shows its thin bar just above the box, as Bills does; W2-46's
// move of the search left it outside the box's edge, where the box cut it off. Its next answer is held back so the bar
// stays; the point at the bar's middle must be the bar itself.
test('Customers loading again shows its bar above the box, not cut off', async ({ page }) => {
  await signInAsOwner(page);
  await menu(page, bo.nav.customers);
  await settled(page);
  const table = page.getByRole('table', { name: bo.customers.title });
  await expect(table).toBeVisible();
  await page.route(/\/api\/customers\?q=/, () => {}); // never answered
  await page.getByRole('searchbox', { name: bo.customers.search }).fill('zz');
  const bar = page.locator('[data-slot="busy-bar"]');
  await expect(bar).toHaveCount(1);
  const box = (await table.locator('xpath=ancestor::*[@data-slot="table-box"][1]').boundingBox())!;
  const b = (await bar.boundingBox())!;
  expect(b.width).toBeGreaterThan(100);
  expect(b.y + b.height).toBeLessThanOrEqual(box.y);
  const seen = await bar.evaluate((e) => {
    const r = e.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit === e || e.contains(hit);
  });
  expect(seen).toBe(true);
});

// W2-47 (the owner, on staging): on Stock ledger the item field, with its name above it, sat lower than the search and
// the dates beside it. Its box and the search box end on one line.
test("a report's filter fields line up, the named item field too", async ({ page }) => {
  await signInAsOwner(page);
  await report(page, bo.nav.stockLedger);
  const row = page.getByRole('search', { name: bo.reports.frame.filters });
  await expect(row).toBeVisible();
  // The page still moves while the report comes, and the two boxes are measured one after the other: measure again.
  const bottom = async (field: Locator) => {
    const box = (await field.boundingBox())!;
    return box.y + box.height;
  };
  await expect(async () => {
    const search = await bottom(row.getByRole('searchbox').first());
    const item = await bottom(row.getByRole('button', { name: bo.reports.stockReports.item }));
    expect(Math.abs(search - item)).toBeLessThanOrEqual(1);
  }).toPass({ timeout: 5_000 });
});
