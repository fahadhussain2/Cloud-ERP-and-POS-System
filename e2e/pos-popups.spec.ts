import type { Page } from '@playwright/test';

import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { expect, test } from './counter-test';
import { OWN_PIN, POS_PORT, SALESMAN } from './fixtures';

// W2-59 part C (D-169, POS spec §11): a pop-up never moves or changes size while somebody uses it, whether they type, a
// message comes or more rows show, and it fits the shop's screens. After counter.spec (the salesman's PIN, the
// customers). It finishes no bill and leaves none.

const POS = `http://localhost:${POS_PORT}`;
/** The counters' screens: 1366 × 768, and what is left of it in a browser window. */
const SCREENS = [
  { width: 1366, height: 768 },
  { width: 1366, height: 690 },
];

const dialog = (page: Page) => page.getByRole('dialog');
/** Where the open pop-up is, once it has stopped moving. */
const place = async (page: Page) => {
  await expect(dialog(page)).toBeVisible();
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  return dialog(page).boundingBox();
};

/** Opens a pop-up, goes through what can happen in it, and says when it isn't where it was. */
const stays = async (
  page: Page,
  name: string,
  open: () => Promise<void>,
  steps: Record<string, () => Promise<void>>,
) => {
  await open();
  const first = await place(page);
  const screen = page.viewportSize()!;
  expect.soft(first!.y, `${name} fits`).toBeGreaterThanOrEqual(0);
  expect.soft(first!.y + first!.height, `${name} fits`).toBeLessThanOrEqual(screen.height);
  for (const [step, run] of Object.entries(steps)) {
    await run();
    expect.soft(await place(page), `${name}: ${step}`).toEqual(first);
  }
  // The counter under it: its total and its payment block on the screen, and the page itself never scrolls.
  for (const part of [page.getByTestId('bill-total'), page.locator(`[aria-label="${pos.pay.pad}"]`)]) {
    const box = (await part.boundingBox())!;
    expect.soft(box.y >= 0 && box.y + box.height <= screen.height, `${name}: ${String(part)}`).toBe(true);
  }
  const scrolls = await page.evaluate(() => document.documentElement.scrollHeight > innerHeight);
  expect.soft(scrolls, name).toBe(false);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
};

for (const size of SCREENS)
  test(`the pop-ups for selling keep their size and place at ${size.width} × ${size.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.goto(POS);
    await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
    await page.getByLabel(pos.unlock.pin).fill(OWN_PIN);
    await page.getByRole('button', { name: pos.unlock.submit }).click();
    const search = page.getByRole('combobox');
    await search.fill('brpd001');
    await expect(
      page.getByRole('listbox', { name: pos.search.results }).getByRole('option').first(),
    ).toBeVisible();
    await search.press('Enter');
    await expect(search).toHaveValue('');
    const key = (k: string) => () => page.keyboard.press(k);
    const type = (label: string, text: string) => () =>
      dialog(page).getByLabel(label, { exact: true }).fill(text);
    const pad = page.getByRole('group', { name: pos.pay.pad });

    await stays(page, 'Cash', key('F9'), {
      'a short amount': type(pos.pay.cashReceived, '400'),
      refused: key('Enter'),
      'with change': type(pos.pay.cashReceived, '50000'),
    });
    await stays(page, 'JazzCash', () => pad.getByRole('button', { name: 'JazzCash' }).click(), {
      'no reference': key('Enter'),
      'a long one': type(pos.pay.reference.jazzcash, '1234567890'.repeat(4)),
    });
    await stays(page, 'Split payment', key('Shift+F9'), {
      'less cash': type('Cash amount', '1000'),
      refused: key('Enter'),
      'every method': async () => {
        const unused = dialog(page).locator('button[aria-pressed="false"]');
        while ((await unused.count()) > 0) await unused.first().click();
      },
      'too much': async () => {
        await dialog(page).getByLabel('Cash amount', { exact: true }).fill('90000');
        await page.keyboard.press('Enter');
      },
    });
    await stays(page, 'Customer', key('F4'), {
      'one match': type(pos.customer.search, 'khan'),
      'no match': type(pos.customer.search, 'nobody by this name'),
      'a wrong phone': async () => {
        await dialog(page).getByLabel(pos.customer.walkinPhone).fill('12');
        await page.keyboard.press('Enter');
      },
    });
    await stays(
      page,
      'Bill discount',
      () => page.getByRole('group', { name: pos.bill.actions }).getByRole('button').first().click(),
      {
        'a percent': type(pos.discount.label, '5%'),
        'not a number': async () => {
          await dialog(page).getByLabel(pos.discount.label).fill('5 5');
          await page.keyboard.press('Enter');
        },
      },
    );
    await stays(page, 'Labour charges', key('Alt+B'), { refused: key('Enter') });
    await stays(page, 'Price tier', key('F7'), { down: key('ArrowDown') });

    // Clear starts on its main button (W2-61), and Enter clears.
    await page.keyboard.press('Alt+C');
    await expect(
      dialog(page).getByRole('button', { name: new RegExp(`^${pos.clear.action}`) }),
    ).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText(pos.bill.empty)).toBeVisible();
  });
