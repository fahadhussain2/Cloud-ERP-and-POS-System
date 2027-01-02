import { join } from 'node:path';

import type { DashboardView } from '@erp/contracts';
import type { Page } from '@playwright/test';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { choose, signInAsOwner } from './backoffice';
import { clearSaved, expect, lineKey, test } from './counter-test';
import { BACKOFFICE_PORT, OWN_PIN, POS_PORT, SALESMAN } from './fixtures';

// A lower price is not a discount (W2-79, D-188): one bill with both, on the counter, on its paper, in Bill details, in
// Correct a bill and in the owner's figures. Named z- to run after the flows that count today's bills.

const BACKOFFICE = `http://localhost:${BACKOFFICE_PORT}`;
const c = bo.correctBill;
const picture = (page: Page, name: string) =>
  page.screenshot({
    path: join(import.meta.dirname, 'test-results', `lower-price-${name}.png`),
    fullPage: true,
  });

test('a lower price and a discount stand apart, from the counter to the reports', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const office = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const desk = await office.newPage();
  await signInAsOwner(desk);
  await expect(desk.getByRole('navigation', { name: bo.nav.menu })).toBeVisible();
  /** What the owner's dashboard counts today. */
  const leak = async () =>
    ((await (await desk.request.get(`${BACKOFFICE}/api/dashboard?period=today`)).json()) as DashboardView)
      .leak;
  const before = await leak();

  await page.addInitScript(() => {
    const w = window as unknown as { papers: string[] };
    w.papers = [];
    window.print = () => void w.papers.push(document.querySelector('#print-root')?.textContent ?? '');
  });
  await page.goto(`http://localhost:${POS_PORT}`);
  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  await page.getByLabel(pos.unlock.pin).fill(OWN_PIN);
  await page.getByRole('button', { name: pos.unlock.submit }).click();
  const search = page.getByRole('combobox');
  const row = (n: number) =>
    page.getByRole('grid', { name: pos.keys.lines }).locator('tr[aria-selected]').nth(n);
  /** A line of its own, listed at Rs 4,500, with `text` typed in the box that `key` opens. */
  const add = async (n: number, key: 'p' | 'd', text: string) => {
    await search.fill('brpd001');
    await expect(
      page.getByRole('listbox', { name: pos.search.results }).getByRole('option').first(),
    ).toBeVisible();
    await search.press('Enter');
    await expect(row(n)).toBeVisible();
    await search.press('Tab');
    await lineKey(page, key);
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  };
  const boxes = (n: number) =>
    row(n)
      .getByRole('textbox')
      .evaluateAll((all) => all.map((b) => (b as HTMLInputElement).value));
  await add(0, 'p', '4200');
  expect(await boxes(0)).toEqual(['1', '4,200', '']);
  await add(1, 'd', '100');
  expect(await boxes(1)).toEqual(['1', '4,500', '100']);
  await expect(page.getByTestId('bill-line-discounts')).toHaveText(/^-\s?Rs\s?100$|^−\s?Rs\s?100$/);
  await expect(page.getByTestId('bill-total')).toHaveText(/Rs\s8,600/);
  await picture(page, 'counter');

  const panel = page.getByRole('region', { name: pos.bill.title });
  await panel.getByRole('group', { name: pos.pay.pad }).getByRole('button', { name: 'Raast' }).click();
  await page.getByRole('dialog').getByLabel(pos.pay.reference.raast).fill('RST-7901');
  await page.keyboard.press('Enter');
  const printed = panel.getByRole('status').filter({ hasText: 'printed' });
  await expect(printed).toBeVisible();
  const number = /C\d+-S\d+/.exec((await printed.textContent()) ?? '')![0];
  const [paper] = await page.evaluate(() => (window as unknown as { papers: string[] }).papers);
  // The cells run together: the lower price alone, then the discount under the price it came off.
  expect(paper).toMatch(/1PCSRs\s4,200Rs\s4,200/);
  expect(paper).toMatch(/1PCSRs\s4,500Rs\s100Rs\s4,400/);
  await expect(page.getByText('0 pending', { exact: true })).toBeVisible({ timeout: 5000 });
  await clearSaved(page);

  // The owner's figures: Rs 300 of lower prices, Rs 100 given.
  const sold = await leak();
  expect(sold.lowerPrices.amount - before.lowerPrices.amount).toBe(30000);
  expect(sold.discounts.amount - before.discounts.amount).toBe(10000);

  await desk.goto(`${BACKOFFICE}/#/sales/bills/${number}`);
  const sheet = desk.locator('.bill-sheet');
  await expect(sheet).toContainText(/Rs\s4,500\s*Rs\s100\s*Rs\s4,400/);
  await picture(desk, 'bill-details');
  await desk.getByRole('link', { name: bo.billDetails.correct }).click();
  const box = (what: string, n: number) => desk.getByRole('textbox', { name: `${what} of line ${n}` });
  await expect(box('Rate', 1)).toHaveValue('4200');
  await expect(box('Discount', 1)).toHaveValue('');
  await expect(box('Rate', 2)).toHaveValue('4500');
  await expect(box('Discount', 2)).toHaveValue('100');

  // It was a discount after all: the same Rs 4,200, said the other way. Nothing for the desk, and the figures follow.
  await box('Rate', 1).fill('4500');
  await box('Discount', 1).fill('300');
  await expect(box('Rate', 1)).toHaveValue('4500');
  await choose(desk, c.reason, c.reasons.wrong_price);
  await picture(desk, 'correct');
  await desk.getByRole('button', { name: c.save }).click();
  await expect(desk).toHaveURL(new RegExp(`#/sales/bills/${number}-1$`));
  await expect(sheet).toContainText(/Rs\s4,500\s*Rs\s300\s*Rs\s4,200/);
  const corrected = await leak();
  expect(corrected.lowerPrices.amount).toBe(before.lowerPrices.amount);
  expect(corrected.discounts.amount - before.discounts.amount).toBe(40000);

  // Both figures on the screens.
  await desk.goto(`${BACKOFFICE}/#/`);
  await expect(
    desk.getByRole('link', { name: new RegExp(`^${bo.dashboard.leak.lowerPrices} · \\d+ Rs`) }),
  ).toBeVisible();
  await picture(desk, 'dashboard');
  await desk.goto(`${BACKOFFICE}/#/reports/sales-over-time`);
  const bySalesman = desk.getByRole('table', { name: bo.reports.salesReports.overTime.bySalesman });
  await expect(
    bySalesman.getByRole('columnheader', { name: bo.reports.salesReports.lowerPrices }),
  ).toBeVisible();
  await picture(desk, 'sales-over-time');
  await desk.goto(`${BACKOFFICE}/#/reports/sales-profit`);
  await expect(desk.getByRole('table', { name: bo.nav.salesProfit })).toBeVisible();
  await picture(desk, 'sales-profit');
  await office.close();
});
