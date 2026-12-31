import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { chromium, type Browser, type Page } from '@playwright/test';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { menu, signInAsOwner } from './backoffice';
import { deleteHeld, expect, test } from './counter-test';
import { readableInDark } from './dark';
import { MANAGER, OWN_PIN, POS_PORT, SALESMAN, SHOP } from './fixtures';

// W2-12 plan, "Keeping the POS exactly as it is": the counter's look, pixel for pixel. The back office's restyle
// (W2-12 to W2-15) must not change a single pixel of the POS (owner, 2026-11-27), so this compares the counter's
// screens with pictures taken from staging before the restyle began. A difference fails CI.
//
// The counter's own redesign (W2-59, D-169) changes them on purpose: each of its parts re-takes the pictures it changes
// from its CI run and names them in its pull request.
//
// After counter.spec (the salesman's own PIN, the customers). It sets up a counter of its own in a fresh profile, so
// the shared counter the other flows build on is untouched, and it finishes no bill. The pictures are Linux Chromium's
// (CI's); fonts render differently elsewhere, so other platforms walk through the screens and compare none. A new
// baseline is only ever taken from staging, in a PR of its own (plan, Risks).
//
// Each screen is also measured in dark (W2-70, D-178), and a few have a picture of it too.

const POS = `http://localhost:${POS_PORT}`;
const SCREEN = { width: 1366, height: 768 };

/** The screens with a picture in dark: between them they have every colour of the counter's own. */
const IN_DARK = ['counter-bargained', 'counter-return', 'cash-popup', 'approval-popup', 'stock-position'];
/** The screens measured in dark: all but the setup and the lock screen, which are always light. */
let measured: string[] = [];

const look = async (page: Page, name: string) => {
  // The mouse rests on the top corner, over nothing that reacts to it: a button under a resting pointer may or may not
  // show its hover by the time the picture is taken (CI, 2026-11-27: Rs 7,000 in the Cash popup).
  await page.mouse.move(1, 1);
  await compare(page, name);
  const dark = IN_DARK.includes(name) ? () => compare(page, `${name}-dark`) : undefined;
  if (await readableInDark(page, name, dark)) measured.push(name);
};

const compare = async (page: Page, name: string) => {
  if (process.platform !== 'linux') {
    // To look at, not to compare.
    await page.screenshot({ path: join(import.meta.dirname, 'test-results', `${name}.png`) });
    return;
  }
  // Soft: every picture is compared and, when different, written, so one run shows them all; any difference still
  // fails the test (a key bar change took one CI run per picture, W2-49, 15 Dec).
  await expect.soft(page).toHaveScreenshot(`${name}.png`, {
    maxDiffPixels: 0,
    // Strict on colours too: at the usual 0.2 a light blue row that became light orange passed as the same (W2-66).
    threshold: 0.05,
    animations: 'disabled',
    caret: 'hide',
    stylePath: join(import.meta.dirname, 'pos-look.css'),
  });
};

// One test, so a first run without a baseline writes every picture (a failed test restarts the worker).
test("the counter's screens look as before: setup, unlock, the counter, a bill, its popups", async ({
  browser,
  channel,
}) => {
  test.setTimeout(120_000);
  measured = [];
  const dir = await mkdtemp(join(tmpdir(), 'erp-look-'));
  const counter = await chromium.launchPersistentContext(dir, {
    ...(channel ? { channel } : {}),
    reducedMotion: 'reduce',
    viewport: SCREEN,
    colorScheme: 'light',
    locale: 'en-US',
  });
  try {
    await counter.addInitScript(() => {
      navigator.storage.persisted = () => Promise.resolve(true);
      navigator.storage.persist = () => Promise.resolve(true);
      window.print = () => undefined;
    });
    await screens(await counter.newPage(), browser);
  } finally {
    await counter.close();
    await rm(dir, { recursive: true, force: true });
  }
});

async function screens(page: Page, browser: Browser) {
  await page.goto(POS);
  await expect(page.getByRole('heading', { name: pos.setup.title })).toBeVisible();
  await look(page, 'setup');

  // A one-time code from the back office, in a window of its own.
  const office = await (await browser.newContext()).newPage();
  await signInAsOwner(office);
  await menu(office, bo.nav.counters);
  await office.getByRole('button', { name: bo.counters.create }).click();
  const code = (await office.getByRole('status').locator('strong').textContent()) ?? '';
  expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  await office.context().close();

  await page.getByLabel(pos.setup.shopCode).fill(SHOP);
  await page.getByLabel(pos.setup.code).fill(code);
  await page.getByRole('button', { name: pos.setup.submit }).click();
  await expect(page.getByRole('button', { name: new RegExp(SALESMAN.fullName) })).toBeVisible();
  await expect(page.locator('.status-bar .online')).toBeVisible();
  await look(page, 'unlock');

  // W2-67: one person and their PIN, and the manager's card after 5 wrong ones.
  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  await expect(page.getByText(pos.unlock.yourPin)).toBeVisible();
  await look(page, 'unlock-pin');
  for (let left = 4; left >= 0; left--) {
    await page.getByLabel(pos.unlock.pin).fill('0000');
    await page.getByRole('button', { name: pos.unlock.submit }).click();
    await expect(page.getByRole('alert')).toContainText(left > 0 ? `${left} tr` : pos.unlock.locked);
  }
  await expect(page.getByRole('button', { name: new RegExp(MANAGER.fullName) })).toBeFocused();
  await look(page, 'unlock-locked');
  await page.getByRole('button', { name: new RegExp(MANAGER.fullName) }).click();
  await page.getByLabel(pos.approval.pin, { exact: true }).fill(MANAGER.pin);
  await page.keyboard.press('Enter');
  await expect(page.getByText(pos.unlock.managerDone.replace('{{name}}', SALESMAN.fullName))).toBeVisible();
  await page.getByLabel(pos.unlock.pin).fill(OWN_PIN);
  await page.getByRole('button', { name: pos.unlock.submit }).click();
  const box = page.getByRole('combobox');
  await expect(box).toBeVisible();
  await expect(page.locator('.status-bar .online')).toBeVisible();
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
  await look(page, 'counter-empty');

  const lines = page.getByRole('grid', { name: pos.keys.lines }).locator('tr[aria-selected]');
  for (const [i, text] of ['brpd001', 'fnbl001', '1.5*hose'].entries()) {
    await box.fill(text);
    await expect(
      page.getByRole('listbox', { name: pos.search.results }).getByRole('option').first(),
    ).toBeVisible();
    await box.press('Enter');
    await expect(lines).toHaveCount(i + 1);
  }
  await expect(page.getByTestId('bill-total')).toHaveText(/Rs\s6,100/);
  // Out of the light a new line shows for a moment (W2-59 part B).
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  await look(page, 'counter-bill');

  // W2-59 part B: a line's price typed on it, below its list price.
  await box.press('Tab');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('p');
  await page.keyboard.type('4200');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('bill-total')).toHaveText(/Rs\s5,800/);
  await look(page, 'counter-bargained');
  await page.keyboard.press('Escape');

  // W2-59 part A: More, over the bottom bar.
  await page.keyboard.press('F1');
  await expect(page.getByRole('group', { name: pos.more.title })).toBeVisible();
  await look(page, 'counter-more');
  await page.keyboard.press('Escape');

  await page.keyboard.press('F9');
  await expect(page.getByRole('dialog').getByLabel(pos.pay.cashReceived)).toBeVisible();
  await look(page, 'cash-popup');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // W2-59 part C: part in cash, the rest filled in for JazzCash.
  await page.keyboard.press('Shift+F9');
  await page.getByRole('dialog').getByLabel('Cash amount', { exact: true }).fill('2000');
  await page.getByRole('dialog').getByRole('button', { name: 'JazzCash' }).click();
  await expect(page.getByRole('dialog').getByLabel('JazzCash amount', { exact: true })).toHaveValue('3,800');
  await look(page, 'split-popup');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.keyboard.press('F4');
  await expect(page.getByRole('dialog', { name: pos.customer.title })).toBeVisible();
  await look(page, 'customer-popup');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // W2-59 part D: a price below the floor, the manager picked; Esc, and the price as it was.
  await box.press('Tab');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('p');
  await page.keyboard.type('3800');
  await page.keyboard.press('Enter');
  const approval = page.getByRole('dialog', { name: pos.approval.title });
  await approval.getByRole('button', { name: MANAGER.fullName }).click();
  await expect(approval.getByLabel(pos.approval.pin)).toBeFocused();
  await look(page, 'approval-popup');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.keyboard.press('p');
  await page.keyboard.type('4200');
  await page.keyboard.press('Enter');

  // The bill held, another open: the recall list, its times hidden (pos-look.css).
  await page.keyboard.press('F8');
  await page.getByRole('dialog').getByLabel(pos.hold.label).fill('Blue Suzuki');
  await page.keyboard.press('Enter');
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
  await box.fill('fnbl001');
  await expect(
    page.getByRole('listbox', { name: pos.search.results }).getByRole('option').first(),
  ).toBeVisible();
  await box.press('Enter');
  await expect(lines).toHaveCount(1);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  await page.keyboard.press('Shift+F8');
  await expect(page.getByRole('dialog').getByRole('option')).toHaveCount(1);
  await look(page, 'recall-popup');
  await deleteHeld(page);
  await expect(page.getByRole('dialog')).toContainText(pos.recall.empty);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Leave nothing behind: the bill is cleared, never paid.
  const clear = async () => {
    await page.keyboard.press('Alt+C');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: new RegExp(`^${pos.clear.action}`) })
      .click();
    await expect(page.getByText(pos.bill.empty)).toBeVisible();
  };
  await clear();

  // W2-59 part E: a return without a receipt, one item's quantity wrong; then a bill of counter.spec paid by Raast, its
  // line back and a new item: what comes back and what goes out on one bill. Days don't show in either.
  const top = page.getByRole('dialog');
  await page.keyboard.press('F3');
  await top.getByRole('option', { name: new RegExp(pos.return.noReceipt) }).click();
  for (const code of ['BRPD001', 'FNBL001']) {
    await top.getByLabel(pos.return.itemSearch).fill(code);
    await expect(top.getByRole('option').first()).toContainText(code);
    await page.keyboard.press('Enter');
    await expect(top.getByTestId('return-line').filter({ hasText: code })).toHaveCount(1);
  }
  // The line is there a moment before the cursor is in its quantity: typed at once, the 1 went to the search (W2-75, CI).
  await expect(top.getByRole('textbox', { name: pos.return.qtyBack }).last()).toBeFocused();
  await page.keyboard.type('1.5');
  await expect(top.getByRole('status')).toHaveText(pos.return.whole);
  // Not with a message one time and without it the next: *Bill held* and *Held bill deleted* go by themselves after 4
  // seconds.
  await expect(page.getByText(/^(Bill held|Held bill deleted)/)).toHaveCount(0);
  await look(page, 'return-popup');
  await page.keyboard.press('Escape');
  await expect(async () => {
    await top.getByLabel(pos.return.search).fill('');
    await top.getByLabel(pos.return.search).fill('S000004');
    await expect(top.getByRole('option', { name: /S000004/ })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await page.keyboard.press('Enter');
  await top.getByRole('button', { name: pos.return.everything }).click();
  await page.keyboard.press('Enter');
  await expect(top).toHaveCount(0);
  await box.fill('fnbl001');
  await expect(
    page.getByRole('listbox', { name: pos.search.results }).getByRole('option').first(),
  ).toBeVisible();
  await box.press('Enter');
  // The returned item is a line one can stand on too, to delete it (W2-66).
  await expect(lines).toHaveCount(2);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  await look(page, 'counter-return');
  await clear();

  // W2-59 part F: the two screens that take the whole window. Today's bills of the shared counter, one of them open as
  // the server answers it, and the stock of a search. The days and times are hidden.
  await page.keyboard.press('Alt+P');
  await expect(top.getByRole('option', { name: /S000004/ })).toBeVisible();
  await look(page, 'find-bill');
  await top.getByLabel(pos.findBill.search).fill('S000004');
  await expect(top.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(top.getByTestId('sheet-source')).toHaveText(pos.findBill.sheet.source.server);
  await look(page, 'find-bill-open');
  await page.keyboard.press('Escape');
  await expect(top.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(top).toHaveCount(0);
  await page.keyboard.press('Alt+I');
  await top.getByLabel(pos.position.search).fill('b');
  await expect(top.getByRole('option').nth(2)).toBeVisible();
  // Nothing is bought yet in this run: no item has a cost price to hide.
  await expect(top.getByTestId('cost').first()).toHaveText('—');
  await look(page, 'stock-position');
  // Sorted by a column (D-179): the arrow and the label, in light and measured in dark.
  await top.getByRole('columnheader', { name: pos.position.sale }).getByRole('button').click();
  await expect(top.getByTestId('sorted-by')).toHaveText(pos.position.sorts.saleUp);
  await expect(top.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await look(page, 'stock-position-sorted');
  await page.keyboard.press('Escape');
  await expect(top).toHaveCount(0);
  expect(measured).toHaveLength(15);
}
