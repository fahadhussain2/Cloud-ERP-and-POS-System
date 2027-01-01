import { join } from 'node:path';

import type { Locator, Page } from '@playwright/test';

import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { expect, test } from './counter-test';
import { readableInDark } from './dark';
import { OWN_PIN, POS_PORT, SALESMAN } from './fixtures';
import { cut, SCREENS } from './popup-size';
import { sellYesterday } from './yesterday';

// W2-76 part B (D-185, POS spec §21), the owner, 1 Jan: yesterday's bills in Find bill, on the real counter. Another
// counter's busy yesterday is written straight to the test's database, as the server would have it after that day's
// sync, since no flow can sell in the past. Named z- to run late: nothing after it counts yesterday's bills.

const POS = `http://localhost:${POS_PORT}`;
const f = pos.findBill;
/** More than the counter reads at once. */
const SOLD = 130;

const unlock = async (page: Page) => {
  await page.goto(POS);
  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  await page.getByLabel(pos.unlock.pin).fill(OWN_PIN);
  await page.getByRole('button', { name: pos.unlock.submit }).click();
  await expect(page.getByRole('combobox')).toBeVisible();
};
const numbers = async (find: Locator) =>
  (await find.getByRole('option').allInnerTexts()).map((t) => /\w+-S\d{6}(-\d+)?/.exec(t)![0]);

test("yesterday's bills, sorted, and a return that leaves them as they were", async ({ page }) => {
  test.setTimeout(120_000);
  await sellYesterday(SOLD);
  await page.setViewportSize(SCREENS[0]!);
  await unlock(page);
  const find = page.getByRole('dialog', { name: f.title });
  const found = find.getByTestId('found');
  /** To look at, not to compare. */
  const picture = async (name: string) =>
    void (await page.screenshot({
      path: join(import.meta.dirname, 'test-results', `find-bill-yesterday-${name}.png`),
    }));
  const period = (name: string) => find.getByRole('button', { name, exact: true });
  // The counter pulls them soon after they are written.
  await expect(async () => {
    await page.keyboard.press('Alt+P');
    await expect(find.getByRole('option').first()).toBeVisible();
    await page.keyboard.press('Alt+2');
    await expect(found)
      .toContainText(`${SOLD} bills`, { timeout: 2_000 })
      .catch(async (e: unknown) => {
        await page.keyboard.press('Escape');
        throw e;
      });
  }).toPass({ timeout: 30_000 });
  await expect(period(f.periods.yesterday)).toHaveAttribute('aria-pressed', 'true');

  // Newest first, each bill once: the corrected one on the day it was sold, under its new number.
  expect((await numbers(find)).slice(0, 4)).toEqual([
    'C77-S000130',
    'C77-S000129-1',
    'C77-S000128',
    'C77-S000127',
  ]);
  const row = (number: string) => find.getByRole('option', { name: new RegExp(`${number}\\b`) });
  await expect(row('C77-S000129-1').getByTestId('status')).toHaveText(f.status.corrected);
  await expect(row('C77-S000129-1').getByTestId('status')).toHaveAttribute('title', 'Replaces C77-S000129');

  // Fifteen bills at 1366 × 768, thirteen at 1280 × 720, and no heading or button cut short.
  const rowsSeen = () =>
    find.getByRole('option').evaluateAll((rows) => {
      const list = rows[0]!.closest('.overflow-auto')!.getBoundingClientRect();
      return rows.filter((r) => r.getBoundingClientRect().bottom <= list.bottom + 1).length;
    });
  for (const [size, fit] of [
    [SCREENS[0]!, 15],
    [SCREENS[1]!, 13],
    [{ width: 1280, height: 720 }, 13],
  ] as const) {
    await page.setViewportSize(size);
    expect(await rowsSeen(), `${size.width} × ${size.height}`).toBeGreaterThanOrEqual(fit);
    expect(await cut(page), `${size.width} × ${size.height}`).toEqual([]);
    const wide = await find
      .getByRole('button')
      .evaluateAll((all) => all.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent));
    expect(wide, `${size.width} × ${size.height}`).toEqual([]);
    await picture(`${size.width}x${size.height}`);
  }
  await page.setViewportSize(SCREENS[0]!);

  // The highest first, over all of them, and the rest is read as the list is scrolled.
  await find.getByRole('columnheader', { name: f.col.total }).getByRole('button').click();
  await expect(find.getByRole('columnheader', { name: f.col.total })).toHaveAttribute(
    'aria-sort',
    'descending',
  );
  const totals = () =>
    find
      .getByRole('option')
      .evaluateAll((rows) =>
        rows.map((r) => Number(/Rs\s([\d,]+)/.exec(r.textContent)![1]!.replaceAll(',', ''))),
      );
  await expect.poll(async () => (await totals())[0]).toBe(13_100);
  await expect(find.getByRole('option')).toHaveCount(100);
  const scroller = find.locator('[aria-keyshortcuts^="ArrowUp"]');
  await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(find.getByRole('option')).toHaveCount(SOLD);
  const all = await totals();
  expect(all).toEqual([...all].sort((a, b) => b - a));
  // What was added didn't move the list back to the chosen bill at the top.
  expect(await scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(2_000);

  // A return of one of them, and back: the same day, order, place and bill.
  await find
    .getByRole('option')
    .nth(SOLD - 3)
    .click();
  const chosen = (await numbers(find))[SOLD - 3]!;
  const place = await scroller.evaluate((el) => el.scrollTop);
  await page.keyboard.press('F3');
  const back = page.getByRole('dialog', { name: new RegExp(`Return from ${chosen}`) });
  await expect(back).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(back).toHaveCount(0);
  await expect(find.getByRole('option', { selected: true })).toContainText(chosen);
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(place);
  await expect(period(f.periods.yesterday)).toHaveAttribute('aria-pressed', 'true');

  // The keys: the order by ← → and S, a period by Alt and its number. Each is readable in dark too.
  await page.keyboard.press('ArrowRight');
  await expect(find.getByRole('columnheader', { name: f.col.number })).toHaveAttribute(
    'aria-sort',
    'ascending',
  );
  await page.keyboard.press('s');
  await expect.poll(async () => (await numbers(find))[0]).toBe('C77-S000130');
  await readableInDark(page, 'find-bill-yesterday', () => picture('dark'));

  // A name nobody has: nothing that day, and the words say where it looked. (A period without bills is in pos-popups:
  // on the first of a month yesterday is in Last month.)
  await page.keyboard.press('F2');
  await page.keyboard.type('zzzz');
  await expect(find.getByTestId('nothing')).toContainText('No bill for “zzzz” yesterday');
  await picture('nothing');

  // A scanned bill of yesterday while another period is chosen: found all the same, and 90 days lights up.
  await page.keyboard.press('Alt+1');
  await expect(period(f.periods.today)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('F2');
  await page.keyboard.type('C77-S000129');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('bill-sheet')).toHaveAttribute('aria-label', 'C77-S000129-1');
  await page.keyboard.press('Escape');
  await expect(period(f.periods.last90)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('F2');
  await page.keyboard.type('C77-S999999');
  await expect(find.getByTestId('nothing')).toContainText('No bill found for “C77-S999999”');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('bill-sheet')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(find).toHaveCount(0);
});
