import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';

import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { expect, test } from './counter-test';
import { OWN_PIN, POS_PORT, SALESMAN } from './fixtures';

// W2-65 (D-173, POS spec §8): a new version is put up while the counter is open. The counter finds it by itself and
// loads it only once nobody is unlocked. After counter.spec (the salesman's PIN). It finishes no bill and leaves none.

const POS = `http://localhost:${POS_PORT}`;
const built = (file: string) => fileURLToPath(new URL(`../apps/pos/dist/${file}`, import.meta.url));

/** The built counter as another release would replace it: a page that says so, and an update file that lists it. */
async function secondVersion() {
  const [page, list] = await Promise.all([
    readFile(built('index.html'), 'utf8'),
    readFile(built('sw.js'), 'utf8'),
  ]);
  const newPage = page.replace('<head>', '<head><meta name="second-version" />');
  const newList = list.replace(/(url:\s*"index\.html",\s*revision:\s*")[^"]*/, '$1second');
  expect(newPage).not.toBe(page);
  expect(newList).not.toBe(list);
  // The page first, the list last: a list never names a page that isn't there yet.
  const put = async (p: string, l: string) => {
    await writeFile(built('index.html'), p);
    await writeFile(built('sw.js'), l);
  };
  return { up: () => put(newPage, newList), down: () => put(page, list) };
}

const isSecond = (page: Page) => page.locator('meta[name="second-version"]');
/** The connection goes and comes back: the counter then looks for a new version. */
const reconnect = async (page: Page) => {
  await page.context().setOffline(true);
  await page.context().setOffline(false);
};
const waits = (page: Page) =>
  page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting));

test('an open counter gets a new version by itself, but not while someone is unlocked', async ({ page }) => {
  test.setTimeout(120_000);
  const release = await secondVersion();
  try {
    await page.goto(POS);
    const salesman = page.getByRole('button', { name: new RegExp(SALESMAN.fullName) });
    await expect(salesman).toBeVisible();
    await salesman.click();
    await page.getByLabel(pos.unlock.pin).fill(OWN_PIN);
    await page.getByRole('button', { name: pos.unlock.submit }).click();
    await expect(page.getByText(pos.bill.empty)).toBeVisible();

    await release.up();
    await reconnect(page);
    await expect.poll(() => waits(page), { timeout: 15_000 }).toBe(true);
    // Nothing on the bill, but someone is unlocked: they may be in a return or counting the drawer.
    await page.waitForTimeout(7_000);
    await expect(page.getByText(pos.bill.empty)).toBeVisible();
    await expect(isSecond(page)).toHaveCount(0);

    // Locked, and left alone for half a minute.
    await page.keyboard.press('Alt+L');
    await expect(page.getByText(pos.unlock.title)).toBeVisible();
    await expect(isSecond(page)).toHaveCount(1, { timeout: 50_000 });
    await expect(page.getByText(pos.unlock.title)).toBeVisible();
  } finally {
    await release.down();
  }
  // The next release, on a page nobody has touched yet: at once.
  await reconnect(page);
  await expect(isSecond(page)).toHaveCount(0, { timeout: 25_000 });
  await expect(page.getByText(pos.unlock.title)).toBeVisible();
});
