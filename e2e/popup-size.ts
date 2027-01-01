import type { Locator, Page } from '@playwright/test';

import { expect } from './counter-test';

// W2-59 parts C to F, W2-66 (D-169, D-174, POS spec §11): a pop-up never moves or changes size while somebody uses it,
// whether they type, a message comes or more rows show, and it fits the shop's screens.

/** The shop's screens: 1366 × 768, and what is left of it in a browser window. */
export const SCREENS = [
  { width: 1366, height: 768 },
  { width: 1366, height: 690 },
];

export const dialog = (page: Page) => page.getByRole('dialog');
/** Where the open pop-up is, once it has stopped moving. */
const place = async (page: Page) => {
  await expect(dialog(page)).toBeVisible();
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  return dialog(page).boundingBox();
};

/** The words that end in … because their place is too small: on one line, or after the lines they may have. */
export const cut = (page: Page) =>
  dialog(page).evaluate((box) =>
    [...box.querySelectorAll('*')]
      .filter((e) => {
        const style = getComputedStyle(e);
        if (style.textOverflow === 'ellipsis') return e.scrollWidth > e.clientWidth;
        return style.webkitLineClamp !== 'none' && e.scrollHeight > e.clientHeight + 1;
      })
      .map((e) => e.textContent),
  );

/**
 * Opens a pop-up, goes through what can happen in it, and says when it isn't where it was. `under`: what must stay on
 * the screen below it. `whole`: no words may be cut either. `before`: the steps back to a pop-up before this one, before
 * the last Esc closes it.
 */
export const popupStays = async (
  page: Page,
  name: string,
  open: () => Promise<void>,
  steps: Record<string, () => Promise<void>>,
  { under, before = 0, whole = false }: { under: readonly Locator[]; before?: number; whole?: boolean },
) => {
  await open();
  const first = await place(page);
  const screen = page.viewportSize()!;
  expect.soft(first!.y, `${name} fits`).toBeGreaterThanOrEqual(0);
  expect.soft(first!.y + first!.height, `${name} fits`).toBeLessThanOrEqual(screen.height);
  for (const [step, run] of Object.entries(steps)) {
    await run();
    expect.soft(await place(page), `${name}: ${step}`).toEqual(first);
    if (whole) expect.soft(await cut(page), `${name}: ${step}`).toEqual([]);
  }
  // The screen under it stays whole, and the page itself never scrolls.
  for (const part of under) {
    const box = (await part.boundingBox())!;
    expect.soft(box.y >= 0 && box.y + box.height <= screen.height, `${name}: ${String(part)}`).toBe(true);
  }
  const scrolls = await page.evaluate(() => document.documentElement.scrollHeight > innerHeight);
  expect.soft(scrolls, name).toBe(false);
  for (let i = 0; i < before; i++) {
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(1);
  }
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
};
