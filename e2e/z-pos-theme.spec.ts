import type { Page } from '@playwright/test';

import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { clearSaved, expect, test } from './counter-test';
import { THEME_SWITCH } from './dark';
import { OWN_PIN, POS_PORT, SALESMAN } from './fixtures';
import { SCREENS } from './popup-size';

// W2-70 (D-178, PLT-13): the counter's light and dark switch. How each screen looks in dark is measured where the look
// tests visit it (dark.ts). Named z- to run last; the counter is light again at the end, and its bill is cleared.

const POS = `http://localhost:${POS_PORT}`;
/** The theme on the page, and the grey its small words have there. */
const shown = (page: Page) =>
  page.evaluate(() => [
    document.documentElement.getAttribute('data-theme'),
    getComputedStyle(document.documentElement).getPropertyValue('--muted').trim(),
  ]);
const LIGHT = ['light', '#586572'];
const DARK = ['dark', '#94a1ad'];

const unlock = async (page: Page) => {
  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  await page.getByLabel(pos.unlock.pin).fill(OWN_PIN);
  await page.getByRole('button', { name: pos.unlock.submit }).click();
  await expect(page.getByRole('combobox')).toBeFocused();
};

test('dark at a press, the next scan arrives, and it stays after a restart without the internet', async ({
  page,
  context,
}) => {
  await page.goto(POS);
  await unlock(page);
  const theSwitch = page.getByRole('switch', { name: pos.status.darkTheme });
  await expect(theSwitch).not.toBeChecked();
  expect(await shown(page)).toEqual(LIGHT);

  await theSwitch.click();
  await expect(theSwitch).toBeChecked();
  expect(await shown(page)).toEqual(DARK);
  // A scan right after it: the code's letters and Enter, wherever the keys are.
  await page.keyboard.type('brpd001');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('bill-total')).toHaveText(/Rs\s4,500/);

  // Paper has the light colours, from a dark counter too.
  await page.emulateMedia({ media: 'print' });
  expect(await shown(page)).toEqual(['dark', LIGHT[1]]);
  await page.emulateMedia({ media: 'screen' });

  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  // The lock screen is always light.
  await expect(page.getByRole('button', { name: new RegExp(SALESMAN.fullName) })).toBeVisible();
  expect(await shown(page)).toEqual(LIGHT);
  await expect(page.locator(THEME_SWITCH)).toHaveCount(0);
  await unlock(page);
  expect(await shown(page)).toEqual(DARK);
  await context.setOffline(false);

  await theSwitch.click();
  expect(await shown(page)).toEqual(LIGHT);
  await page.keyboard.press('Alt+C');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: new RegExp(`^${pos.clear.action}`) })
    .click();
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
  await clearSaved(page);
});

test('the top bar has room for the switch with everything it can say', async ({ page, context }) => {
  await page.goto(POS);
  await unlock(page);
  await context.setOffline(true);
  await expect(page.locator('.status-bar .offline')).toBeVisible();
  // The longest it can be: bills the server refused, and many that wait.
  await page.locator('.sync-area').evaluate(
    (area, attention) => {
      const waiting = area.querySelector('.waiting')!;
      waiting.children[1]!.textContent = '1,234 pending';
      const pill = waiting.cloneNode() as HTMLElement;
      pill.textContent = attention;
      area.prepend(pill);
    },
    pos.status.attention_other.replace('{{count}}', '12'),
  );
  for (const size of SCREENS) {
    await page.setViewportSize(size);
    const cut = await page.locator('.status-bar').evaluate((bar) =>
      [bar, ...bar.querySelectorAll('*')]
        .filter((e) => !e.closest('svg'))
        .filter((e) => {
          const box = e.getBoundingClientRect();
          return box.right > window.innerWidth || (e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1);
        })
        .map((e) => e.textContent),
    );
    expect(cut).toEqual([]);
  }
  await context.setOffline(false);
});
