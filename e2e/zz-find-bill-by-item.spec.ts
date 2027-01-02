import { join } from 'node:path';

import type { Page } from '@playwright/test';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { signInAsOwner } from './backoffice';
import { expect, test } from './counter-test';
import { readableInDark } from './dark';
import { BACKOFFICE_PORT, MANAGER, OWN_PIN, POS_PORT, SALESMAN } from './fixtures';
import { cut, SCREENS } from './popup-size';

// W2-77 part B (D-186, POS spec §21), the owner, 2 Jan: somebody comes back with a part and no bill. On the real counter
// its label finds every bill it is on, and a return from one of them takes a manager's PIN, which the back office shows.
// Named zz- to run last: it returns one of the bills z-find-bill-periods sold yesterday.

const POS = `http://localhost:${POS_PORT}`;
const BACKOFFICE = `http://localhost:${BACKOFFICE_PORT}`;
const f = pos.findBill;
/** What yesterday's bills are of: two of it on the last one. */
const PADS = { code: 'BRPD001', name: 'BRAKE PADS FRONT COROLLA' };
const BILL = 'C77-S000130';

const unlock = async (page: Page) => {
  await page.goto(POS);
  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  await page.getByLabel(pos.unlock.pin).fill(OWN_PIN);
  await page.getByRole('button', { name: pos.unlock.submit }).click();
  await expect(page.getByRole('combobox')).toBeVisible();
};

test("an item's label finds its bills, and a return from one takes a manager", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(SCREENS[0]!);
  await unlock(page);
  const find = page.getByRole('dialog', { name: f.title });
  const found = find.getByTestId('found');
  const chip = find.getByTestId('item');
  const headings = () => find.getByRole('columnheader').allInnerTexts();
  /** To look at, not to compare. */
  const picture = async (name: string) =>
    void (await page.screenshot({
      path: join(import.meta.dirname, 'test-results', `find-bill-item-${name}.png`),
    }));
  /** No word, heading or button is cut short at the shop's sizes. */
  const fits = async (name: string) => {
    for (const size of [...SCREENS, { width: 1280, height: 720 }]) {
      await page.setViewportSize(size);
      const at = `${name} at ${size.width} × ${size.height}`;
      expect.soft(await cut(page), at).toEqual([]);
      const wide = await find
        .getByRole('button')
        .evaluateAll((all) => all.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent));
      expect.soft(wide, at).toEqual([]);
      await picture(`${name}-${size.width}x${size.height}`);
    }
    await page.setViewportSize(SCREENS[0]!);
  };

  // A word: the items sold that have it, the most bills first.
  await page.keyboard.press('Alt+P');
  await expect(find.getByLabel(f.search)).toBeFocused();
  await page.keyboard.type('corolla');
  const items = find.getByRole('listbox', { name: f.items.list });
  await expect(items.getByRole('option').first()).toContainText(PADS.name);
  await expect(find.getByRole('button', { name: f.periods.last90, exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.keyboard.press('Alt+2');
  await expect(found).toContainText('1 item');
  await expect(items.getByRole('option')).toContainText(/BRPD001.*130/s);
  await fits('items');
  await readableInDark(page, 'find-bill-item-items', () => picture('items-dark'));

  // Its bills, in the days it was counted in: the corrected one once, with how many of it and at what price.
  await page.keyboard.press('Enter');
  await expect(chip).toContainText(PADS.name);
  await expect(found).toContainText('130 bills');
  expect((await headings()).slice(3, 5).map((h) => h.toLowerCase())).toEqual(['qty', 'price']);
  await expect(find.getByRole('option').first()).toContainText(new RegExp(`${BILL}[\\s\\S]*Rs`));
  await fits('bills');
  await readableInDark(page, 'find-bill-item-bills', () => picture('bills-dark'));
  await find.getByRole('columnheader', { name: f.col.qty }).getByRole('button').click();
  await expect(find.getByRole('columnheader', { name: f.col.qty })).toHaveAttribute(
    'aria-sort',
    'descending',
  );

  // A customer inside them, and back: to the items, as they were looked for.
  await page.keyboard.press('F2');
  await page.keyboard.type('zzzz');
  await expect(find.getByTestId('nothing')).toContainText('No bill for “zzzz” with this item yesterday');
  await picture('nothing');
  await chip.getByRole('button', { name: f.items.leave }).click();
  await expect(items).toBeVisible();
  await expect(find.getByLabel(f.search)).toHaveValue('corolla');
  await expect(find.getByLabel(f.search)).toBeFocused();

  // The label, as a scanner sends it: the item's bills at once. Then a bill's own code: that bill, and no item.
  await page.keyboard.type(PADS.code);
  await page.keyboard.press('Enter');
  await expect(chip).toContainText(PADS.name);
  await page.keyboard.type(BILL);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('bill-sheet')).toHaveAttribute('aria-label', BILL);
  await page.keyboard.press('Escape');
  await expect(chip).toHaveCount(0);

  // A return from the item's bills: the note, on the item's own line, and then the manager. Esc goes back step by step.
  await page.keyboard.press('F2');
  await page.keyboard.type(PADS.code);
  await page.keyboard.press('Enter');
  await expect(chip).toBeVisible();
  const row = find.getByRole('option', { name: new RegExp(BILL) });
  await row.click();
  await page.keyboard.press('F3');
  const marks = page.getByRole('dialog', { name: `Return from ${BILL}` });
  await expect(marks).toContainText(pos.return.foundByItem);
  await expect(marks.getByLabel(`${pos.return.qtyBack} · ${PADS.name}`).first()).toBeFocused();
  await page.keyboard.type('1');
  await picture('return');
  await readableInDark(page, 'find-bill-item-return');
  await page.keyboard.press('Enter');
  const approval = page.getByRole('dialog', { name: pos.approval.title });
  await expect(approval).toContainText(pos.return.need.item_found_return);
  await picture('approval');
  await page.keyboard.press('Escape');
  await expect(approval).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(marks).toHaveCount(0);
  await expect(find.getByRole('option', { selected: true })).toContainText(BILL);
  await page.keyboard.press('F3');
  await expect(marks).toBeVisible();
  await page.keyboard.type('1');
  await page.keyboard.press('Enter');
  await expect(approval).toBeVisible();
  await expect(approval.getByRole('group')).toBeVisible();
  await page.keyboard.type(MANAGER.shortCode);
  await expect(approval.getByLabel(pos.approval.pin, { exact: true })).toBeFocused();
  await page.keyboard.type(MANAGER.pin);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('returned-line')).toContainText(PADS.name);

  await page.keyboard.press('F9');
  await expect(page.getByRole('dialog', { name: pos.refund.title.cash })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(`^${pos.pay.finalize}`) }).press('Enter');
  const notice = page.getByRole('region', { name: pos.bill.title }).getByRole('status');
  await expect(notice).toHaveText(/^Return C\d+-S\d{6} printed/);
  const number = /C\d+-S\d{6}/.exec((await notice.textContent())!)![0];

  // The item's bills have the return too, below zero.
  await page.keyboard.press('Alt+P');
  // Before it is drawn the keys are still the counter's.
  await expect(find.getByLabel(f.search)).toBeFocused();
  await page.keyboard.type(PADS.code);
  await page.keyboard.press('Enter');
  await expect(find.getByRole('option', { name: new RegExp(number) })).toContainText(/-1\s*Rs/);
  await page.keyboard.press('Escape');

  // In the back office: who approved it, for what, and why.
  await signInAsOwner(page);
  const approvals = page.getByRole('region', { name: bo.billDetails.sheet.approvals });
  await expect(async () => {
    await page.goto(`${BACKOFFICE}/#/sales/bills/${number}`);
    await page.reload();
    await expect(approvals).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await expect(approvals).toContainText('Return, bill found by item');
  await expect(approvals).toContainText(MANAGER.fullName);
  await approvals.scrollIntoViewIfNeeded();
  await picture('back-office');
});
