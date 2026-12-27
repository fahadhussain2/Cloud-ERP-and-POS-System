import { join } from 'node:path';

import type { Page } from '@playwright/test';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { menu, signInAsOwner } from './backoffice';
import { clearSaved, expect, test } from './counter-test';
import { OWN_PIN, POS_PORT, SALESMAN } from './fixtures';
import { SCREENS } from './popup-size';

// W2-69 (D-177): the owner hides Raast and Card on Payment methods; they leave the open counter by themselves, and its
// payment buttons stand in one row, also on a return. A bill is paid by Bank and one by Split. Then both are shown
// again. Named z- to run last: the other flows pay by Raast, and its bills are in nobody's figures.

const POS = `http://localhost:${POS_PORT}`;
const p = bo.accounting.paymentMethods;

const pad = (page: Page) => page.getByRole('group', { name: pos.pay.pad });
const notice = (page: Page) => page.getByRole('region', { name: pos.bill.title }).getByRole('status');
const add = async (page: Page, text: string) => {
  const box = page.getByRole('combobox');
  await box.fill(text);
  await expect(
    page.getByRole('listbox', { name: pos.search.results }).getByRole('option').first(),
  ).toBeVisible();
  await box.press('Enter');
  await expect(box).toHaveValue('');
};
/** The buttons' words, row by row, and the ones whose words are cut. */
const buttons = (page: Page) =>
  pad(page).evaluate((el) => {
    const all = [...el.querySelectorAll('button')];
    const rows = new Map<number, string[]>();
    for (const b of all) {
      const top = Math.round(b.getBoundingClientRect().top);
      rows.set(top, [...(rows.get(top) ?? []), b.innerText.replace(/\s+/g, ' ').trim()]);
    }
    const cut = all
      .filter((b) => [b, ...b.querySelectorAll('span')].some((x) => x.scrollWidth > x.clientWidth + 1))
      .map((b) => b.innerText);
    return { rows: [...rows.values()], cut };
  });
/** On both of the shop's screens: one row with these buttons, no word cut, nothing scrolls. */
const oneRow = async (page: Page, words: string[], picture: string) => {
  const before = page.viewportSize();
  for (const size of SCREENS) {
    await page.setViewportSize(size);
    expect(await buttons(page)).toEqual({ rows: [words], cut: [] });
    await expect(pad(page)).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollHeight > document.documentElement.clientHeight,
      ),
    ).toBe(false);
  }
  await page.setViewportSize(SCREENS[0]!);
  await page.mouse.move(1, 1);
  // The pictures are CI's Linux Chromium's, as in pos-look.spec.
  if (process.platform === 'linux')
    await expect.soft(pad(page)).toHaveScreenshot(`${picture}.png`, {
      maxDiffPixels: 0,
      threshold: 0.05,
      animations: 'disabled',
    });
  else await page.screenshot({ path: join(import.meta.dirname, 'test-results', `${picture}.png`) });
  if (before) await page.setViewportSize(before);
};

test('Raast and Card are hidden in the back office: the counter pays in one row, and shows them again', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const office = await browser.newContext();
  const bop = await office.newPage();
  await signInAsOwner(bop);
  await menu(bop, bo.nav.paymentMethods);
  const at = (name: string) => bop.getByRole('switch', { name: `${name}: ${p.atCounter}` });
  const turn = async (name: string, on: boolean) => {
    await at(name).click();
    const said = (on ? p.shown : p.hidden).replace('{{method}}', name);
    await expect(bop.getByRole('status').filter({ hasText: said })).toBeVisible();
    await expect(at(name)).toHaveAttribute('aria-checked', String(on));
  };

  await page.goto(POS);
  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  await page.getByLabel(pos.unlock.pin).fill(OWN_PIN);
  await page.getByRole('button', { name: pos.unlock.submit }).click();
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
  const seven = ['Cash F9', 'Bank', 'Raast', 'JazzCash', 'Easypaisa', 'Card', 'On account'];
  await expect.poll(async () => (await buttons(page)).rows).toEqual([seven, ['Split payment Shift+F9']]);

  await expect(bop.getByRole('switch')).toHaveCount(5);
  await turn('Raast', false);
  await turn('Card', false);
  await bop.screenshot({ path: join(import.meta.dirname, 'test-results', 'payment-methods-page.png') });

  // The nudge brings it in seconds, with nobody touching the counter.
  const six = ['Cash F9', 'Bank', 'JazzCash', 'Easypaisa', 'On account', 'Split'];
  await expect.poll(async () => (await buttons(page)).rows, { timeout: 15_000 }).toEqual([six]);

  // By bank, on a bill.
  await add(page, 'brpd001');
  await oneRow(page, six, 'pay-one-row');
  await pad(page).getByRole('button', { name: 'Bank transfer' }).click();
  const popup = page.getByRole('dialog');
  await expect(popup.getByRole('radiogroup', { name: pos.pay.bank })).toBeFocused();
  await page.keyboard.press('1');
  await expect(popup.getByLabel(pos.pay.reference.bank_transfer)).toBeFocused();
  await page.keyboard.type('TRF-6901');
  await page.keyboard.press('Enter');
  await expect(notice(page)).toHaveText(/printed\s*Paid by Bank transfer\s*Rs\s4,500$/);
  const number = /C\d+-S\d+/.exec((await notice(page).textContent()) ?? '')![0];

  // By Split, from its button: it offers neither of the two.
  await add(page, 'brpd001');
  await pad(page).getByRole('button', { name: pos.pay.split }).click();
  await expect(popup.getByLabel('Cash amount', { exact: true })).toBeVisible();
  for (const name of ['Raast', 'Card']) await expect(popup.getByRole('button', { name })).toHaveCount(0);
  await popup.getByLabel('Cash amount', { exact: true }).fill('2000');
  await popup.getByRole('button', { name: 'JazzCash' }).click();
  await popup.getByLabel(`JazzCash: ${pos.pay.reference.jazzcash}`).fill('JC-6902');
  await page.keyboard.press('Enter');
  await expect(notice(page)).toContainText('Paid by JazzCash');

  // A return of the bill paid by bank: its three ways in one row too.
  await page.keyboard.press('F3');
  await popup.getByLabel(pos.return.search).fill(number);
  await page.keyboard.press('Enter');
  await expect(popup.getByTestId('return-line').first()).toBeVisible();
  await popup.getByRole('button', { name: pos.return.everything }).click();
  await page.keyboard.press('Enter');
  await expect(popup).toHaveCount(0);
  await oneRow(page, [`${pos.refund.cash} F9`, pos.refund.account, pos.refund.transfer], 'refund-one-row');
  await page.keyboard.press('Alt+C');
  await popup.getByRole('button', { name: new RegExp(`^${pos.clear.action}`) }).click();
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
  await clearSaved(page);

  await turn('Raast', true);
  await turn('Card', true);
  await expect
    .poll(async () => (await buttons(page)).rows, { timeout: 15_000 })
    .toEqual([seven, ['Split payment Shift+F9']]);
  await office.close();
});
