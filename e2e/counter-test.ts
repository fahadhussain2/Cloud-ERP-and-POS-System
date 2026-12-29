import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { chromium, expect, test as base, type BrowserContext, type Page } from '@playwright/test';

import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { OWNER, OWNER_PIN } from './fixtures';

// A counter is a normal browser profile, not an off-the-record one. One profile for the whole run, so the flows build
// on the same counter, as on a shop PC.

export const test = base.extend<{ page: Page; context: BrowserContext }, { profile: BrowserContext }>({
  profile: [
    async ({ channel }, use) => {
      const dir = await mkdtemp(join(tmpdir(), 'erp-e2e-'));
      const context = await chromium.launchPersistentContext(dir, {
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
      await use(context);
      await context.close();
      await rm(dir, { recursive: true, force: true });
    },
    { scope: 'worker' },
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
