import { join } from 'node:path';

import type { Page } from '@playwright/test';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import billWords from '../packages/print/src/bill/en.json' with { type: 'json' };
import { choose, signInAsOwner } from './backoffice';
import { clearSaved, expect, test } from './counter-test';
import { BACKOFFICE_PORT, OWN_PIN, POS_PORT, SALESMAN } from './fixtures';

// A note on the bill (POS-09, W2-75, D-184): typed beside the totals, where it takes nothing from the cart on any of the
// shop's screens; a scan in it goes on the bill; it prints under the lines and is in Find bill; the back office changes
// it with a correction, whose own Details never print. Held on one counter and paid on another: z-held-bills.spec. The
// two papers, compared: z-print-a-bill.spec, which runs after this.

const SIZES = [
  { width: 1366, height: 768 },
  { width: 1366, height: 690 },
  { width: 1280, height: 720 },
];
const LONG = `${'Deliver to House 14-B, Block 5, Gulshan-e-Iqbal, behind the big mosque. '.repeat(3)}`.slice(
  0,
  200,
);
const SHORT = 'Deliver to House 14-B, Block 5. Call before coming.';
const c = bo.correctBill;

const total = (page: Page) => page.getByTestId('bill-total');
const note = (page: Page) => page.getByRole('textbox', { name: pos.bill.note });
const panel = (page: Page) => page.getByRole('region', { name: pos.bill.title });
const lines = (page: Page) => page.getByRole('grid', { name: pos.keys.lines }).locator('tr[aria-selected]');
const add = async (page: Page, text: string) => {
  const box = page.getByRole('combobox');
  await box.fill(text);
  await expect(
    page.getByRole('listbox', { name: pos.search.results }).getByRole('option').first(),
  ).toBeVisible();
  await box.press('Enter');
  await expect(box).toHaveValue('');
};
/** The heights that count: of the part the lines scroll in, and of the totals with the note beside them. */
const heights = (page: Page) =>
  note(page).evaluate((box) => {
    const block = box.parentElement!.parentElement!;
    const grid = document.querySelector('[role="grid"]')!;
    let lines = grid.parentElement!;
    while (getComputedStyle(lines).overflowY !== 'auto') lines = lines.parentElement!;
    const read = () => ({ lines: lines.clientHeight, totals: block.offsetHeight });
    const now = read();
    // As the counter was before there was a note.
    box.parentElement!.style.display = 'none';
    const without = read();
    box.parentElement!.style.display = '';
    return { now, without, screen: document.documentElement.scrollHeight > window.innerHeight };
  });

/** By Raast, so nothing waits for the cash desk; the bill's number. */
const payByRaast = async (page: Page, reference: string) => {
  await panel(page).getByRole('group', { name: pos.pay.pad }).getByRole('button', { name: 'Raast' }).click();
  await page.getByRole('dialog').getByLabel(pos.pay.reference.raast).fill(reference);
  await page.keyboard.press('Enter');
  const printed = panel(page).getByRole('status').filter({ hasText: 'printed' });
  await expect(printed).toBeVisible();
  return /C\d+-S\d+/.exec((await printed.textContent()) ?? '')![0];
};

test('a note is typed beside the totals, prints under the lines, and is corrected in the back office', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const w = window as unknown as { notes: (string | null)[] };
    w.notes = [];
    window.print = () =>
      void w.notes.push(document.querySelector('#print-root .bill-lines + .bill-note')?.textContent ?? null);
  });
  await page.goto(`http://localhost:${POS_PORT}`);
  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  await page.getByLabel(pos.unlock.pin).fill(OWN_PIN);
  await page.getByRole('button', { name: pos.unlock.submit }).click();
  const search = page.getByRole('combobox');
  await expect(search).toBeFocused();
  await add(page, 'brpd001');

  // The cart is as high with the longest note as with none, and as it was before there was one.
  const before = page.viewportSize();
  for (const text of ['', LONG]) {
    await page.keyboard.press('Alt+n');
    await expect(note(page)).toBeFocused();
    await note(page).fill(text);
    await page.keyboard.press('Enter');
    await expect(search).toBeFocused();
    await expect(note(page)).toHaveValue(text);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      const at = await heights(page);
      expect(at.now, `${size.width} × ${size.height}`).toEqual(at.without);
      expect(at.screen).toBe(false);
      await expect(panel(page).getByRole('group', { name: pos.pay.pad })).toBeInViewport({ ratio: 1 });
      await page.screenshot({
        path: join(
          import.meta.dirname,
          'test-results',
          `note-${text === '' ? 'none' : 'long'}-${size.width}x${size.height}.png`,
        ),
      });
    }
  }
  if (before) await page.setViewportSize(before);

  // Typed by a person, and then a part is scanned with the cursor still in it: the part is on the bill, the note as it was.
  await page.keyboard.press('Alt+n');
  await note(page).fill('');
  await note(page).pressSequentially(SHORT, { delay: 60 });
  await page.waitForTimeout(100);
  await page.keyboard.type('fnbl001');
  await page.keyboard.press('Enter');
  await expect(lines(page)).toHaveCount(2);
  await expect(search).toBeFocused();
  await expect(note(page)).toHaveValue(SHORT);
  const sold = (await total(page).innerText()).replace(/\s/g, ' ');

  const number = await payByRaast(page, 'RST-7501');
  const papers = () => page.evaluate(() => (window as unknown as { notes: (string | null)[] }).notes);
  expect(await papers()).toEqual([`${billWords.print.note} ${SHORT}`]);
  // The next customer's bill has none.
  await expect(note(page)).toHaveValue('');
  await expect(page.getByText('0 pending', { exact: true })).toBeVisible({ timeout: 5000 });

  await page.keyboard.press('Alt+p');
  const find = page.getByRole('dialog', { name: pos.findBill.title });
  await find.getByLabel(pos.findBill.search).fill(number);
  await expect(find.getByRole('option')).toHaveCount(1);
  await find.getByLabel(pos.findBill.search).press('Enter');
  await expect(page.getByTestId('sheet-note')).toContainText(SHORT);
  await page.screenshot({ path: join(import.meta.dirname, 'test-results', 'note-find-bill.png') });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  // In the back office: on the bill's page as on paper, and only the note changed is a correction.
  const office = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const desk = await office.newPage();
  await signInAsOwner(desk);
  await desk.goto(`http://localhost:${BACKOFFICE_PORT}/#/sales/bills/${number}`);
  await expect(desk.locator('.bill-sheet')).toContainText(`${bo.billDetails.sheet.note} ${SHORT}`);
  await desk.screenshot({ path: join(import.meta.dirname, 'test-results', 'note-bill-details.png') });
  await desk.getByRole('link', { name: bo.billDetails.correct }).click();
  const own = desk.getByRole('textbox', { name: c.billNote, exact: true });
  await expect(own).toHaveValue(SHORT);
  await own.fill('Deliver to House 14-C, not 14-B');
  await choose(desk, c.reason, c.reasons.other);
  await desk.getByRole('textbox', { name: c.note, exact: true }).fill('Wrong house on the bill');
  await desk.screenshot({
    path: join(import.meta.dirname, 'test-results', 'note-correct.png'),
    fullPage: true,
  });
  await desk.getByRole('button', { name: c.save }).click();
  await expect(desk).toHaveURL(new RegExp(`#/sales/bills/${number}-1$`));
  const sheet = desk.locator('.bill-sheet');
  await expect(sheet).toContainText('Deliver to House 14-C, not 14-B');
  await expect(sheet).not.toContainText('Wrong house on the bill');
  await expect(desk.getByRole('status').first()).toContainText('Wrong house on the bill');
  expect((await sheet.innerText()).replace(/\s/g, ' ')).toContain(sold);

  // The version before keeps its own.
  await desk.goto(`http://localhost:${BACKOFFICE_PORT}/#/sales/bills/${number}`);
  await expect(desk.locator('.bill-sheet')).toContainText(SHORT);
  await office.close();

  // And one with the longest note, for z-print-a-bill.
  await add(page, 'brpd001');
  await note(page).fill(LONG);
  await payByRaast(page, 'RST-7502');
  expect(await papers()).toEqual([
    `${billWords.print.note} ${SHORT}`,
    `${billWords.print.note} ${LONG.trim()}`,
  ]);
  await expect(page.getByText('0 pending', { exact: true })).toBeVisible({ timeout: 5000 });
  await clearSaved(page);
});
