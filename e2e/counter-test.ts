import { chromium, expect, test as base, type BrowserContext, type Page } from '@playwright/test';

import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { counterProfile } from './counter-profile';
import { MANAGER, OWN_PIN, OWNER, OWNER_PIN, POS_PORT, SALESMAN } from './fixtures';

// A counter is a normal browser profile, not an off-the-record one. One profile for the whole run, so the flows build
// on the same counter, as on a shop PC. It outlives a failed flow (counter-profile.ts).

/**
 * `Q`, `P` or `D` on the bill lines as a person presses it: with another key right before or behind it, it would be part
 * of a scan (W2-80).
 */
export async function lineKey(page: Page, key: 'q' | 'p' | 'd') {
  await page.waitForTimeout(70);
  await page.keyboard.press(key);
  await page.waitForTimeout(70);
}

/**
 * After a failed flow: a counter keeps a person's open bill, so what that flow had on it would be sold by the next one.
 * It is cleared, or put back if it was a held one. As far as it goes: a flow that failed before the counter had its
 * staff left nothing to clear, and nothing here may hide the failure itself.
 */
async function clearLeftBills(context: BrowserContext) {
  for (const { fullName, pin } of [{ ...SALESMAN, pin: OWN_PIN }, MANAGER]) {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    try {
      await page.goto(`http://localhost:${POS_PORT}`);
      await page.getByRole('button', { name: new RegExp(fullName) }).click();
      await page.getByLabel(pos.unlock.pin).fill(pin);
      await page.getByRole('button', { name: pos.unlock.submit }).click();
      // The tier's name shows once the saved bill has loaded.
      const bill = page.getByRole('region', { name: pos.bill.title });
      await expect(bill).toContainText(/\S prices/);
      if (!(await bill.getByText(pos.bill.empty).isVisible())) {
        await page.keyboard.press('Alt+C');
        const ask = page.getByRole('dialog');
        await expect(ask).toBeVisible();
        await page.keyboard.press('Enter');
        await expect(bill.getByText(pos.bill.empty)).toBeVisible();
        await clearSaved(page);
      }
    } catch (e) {
      console.warn(`The counter was not tidied for ${fullName}: ${String(e).split('\n')[0]}`);
    } finally {
      await page.close();
    }
  }
}

export const test = base.extend<{ page: Page; context: BrowserContext }, { profile: BrowserContext }>({
  profile: [
    async ({ channel }, use, { workerIndex }) => {
      const context = await chromium.launchPersistentContext(counterProfile(), {
        ...(channel ? { channel } : {}),
        // The counter is there at once after a PIN: these flows measure where things stand. How it opens has a test of its
        // own (z-lock-screen.spec, W2-67).
        reducedMotion: 'reduce',
      });
      // Chrome grants permanent storage to the installed POS (infra/counter-setup.md), which automation cannot do.
      // The flows run as on such a counter; the refusal itself is covered by storage/checks.test.ts and checked on
      // staging (W1-02 plan, Verify 2).
      await context.addInitScript(() => {
        navigator.storage.persisted = () => Promise.resolve(true);
        navigator.storage.persist = () => Promise.resolve(true);
      });
      // Only a failed flow brings a second worker.
      if (workerIndex > 0) await clearLeftBills(context);
      await use(context);
      await context.close();
    },
    { scope: 'worker', timeout: 60_000 },
  ],
  context: async ({ profile }, use) => use(profile),
  page: async ({ profile }, use, testInfo) => {
    const page = await profile.newPage();
    await use(page);
    // A persistent profile records no trace: keep what the counter showed when a flow fails.
    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach('page.txt', {
        body: await page.locator('body').innerText(),
        contentType: 'text/plain',
      });
      await testInfo.attach('page.png', { body: await page.screenshot(), contentType: 'image/png' });
    }
    await page.close();
  },
});

/**
 * After a bill is cleared, before the flow ends: the screen empties at once and the clear is saved a moment later, so a
 * page closed first brings the bill back in the next flow (CI, 17 and 25 Dec). The database worker answers in order: a
 * search that has its answer comes after the clear.
 */
export async function clearSaved(page: Page) {
  const box = page.getByRole('combobox');
  await box.fill('brpd');
  await expect(
    page.getByRole('listbox', { name: pos.search.results }).getByRole('option').first(),
  ).toBeVisible();
  await box.fill('');
}

/** `Del` in the recall list: the selected bill goes from every counter, with the owner's own PIN (W2-71). */
export async function deleteHeld(page: Page) {
  await page.keyboard.press('Delete');
  const ask = page.getByRole('dialog', { name: pos.heldDelete.title });
  await ask.getByRole('button', { name: OWNER.fullName }).click();
  await ask.getByLabel(pos.approval.pin).fill(OWNER_PIN);
  await page.keyboard.press('Enter');
  await expect(ask).toHaveCount(0);
}

export { expect } from '@playwright/test';
