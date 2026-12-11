import pg from 'pg';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import { account, signOut } from './backoffice';
import { expect, test } from './counter-test';
import { BACKOFFICE_PORT, OWNER, OWNER_PASSWORD, SHOP } from './fixtures';

// W1-28 plan: the owner lands on the Dashboard (W2-06, D-118; Customers before it), opens Stock and then Accounting,
// which closes Stock (one group at a time, W2-26, D-138), folds the menu into a rail, opens
// Stock → Transfers from it, finds the rail again after a reload, reaches Trace a bill by the search (Ctrl K), and signs
// out from the account menu; signing in again opens the Dashboard, not Trace still in the address. Back office only, in
// a browser context of its own so the folded menu stays out of the other flows; after counter.spec, which gives the
// owner their own password.

const BACKOFFICE = `http://localhost:${BACKOFFICE_PORT}`;

test('the owner folds the menu into a rail, opens a screen from it, and finds another by the search', async ({
  browser,
}) => {
  const office = await browser.newContext();
  const page = await office.newPage();
  await page.goto(BACKOFFICE);
  await page.getByLabel(bo.login.shopCode).fill(SHOP);
  await page.getByLabel(bo.login.username).fill(OWNER.username);
  await page.getByLabel(bo.login.password).fill(OWNER_PASSWORD);
  await page.getByRole('button', { name: bo.login.submit }).click();

  const nav = page.getByRole('navigation', { name: bo.nav.menu });
  await expect(nav.getByRole('link', { name: bo.nav.dashboard })).toHaveAttribute('aria-current', 'page');
  await expect(account(page)).toContainText(OWNER.fullName);

  // One group open at a time (W2-26, D-138): Accounting slides open as Stock slides shut.
  await nav.getByRole('button', { name: bo.nav.groups.stock }).click();
  await expect(nav.getByRole('link', { name: bo.nav.adjustments })).toBeVisible();
  await nav.getByRole('button', { name: bo.nav.groups.accounting }).click();
  await expect(nav.getByRole('link', { name: bo.nav.bankAccounts })).toBeVisible();
  await expect(nav.getByRole('link', { name: bo.nav.adjustments })).toHaveCount(0);
  await expect(nav.locator('button[aria-expanded="true"]')).toHaveCount(1);

  await page.getByRole('button', { name: bo.nav.collapse }).click();
  await expect(nav.getByRole('link', { name: bo.nav.items })).toHaveCount(0);
  await nav.getByRole('button', { name: bo.nav.groups.stock }).click();
  await page.getByRole('menuitem', { name: bo.nav.transfers }).click();
  await expect(page).toHaveURL(/#\/stock\/transfers$/);
  await expect(page.getByRole('heading', { name: bo.inventory.transfers.title })).toBeVisible();
  await expect(page.getByRole('banner')).toContainText(bo.nav.groups.stock);

  await page.reload();
  await expect(page.getByRole('button', { name: bo.nav.expand })).toBeVisible();

  await page.keyboard.press('Control+K');
  await page.getByRole('combobox', { name: bo.nav.searchLabel }).fill('trace');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/support\/trace$/);
  await expect(page.getByRole('heading', { name: bo.support.trace.title })).toBeVisible();

  await signOut(page);
  await expect(page).toHaveURL(/#\/support\/trace$/);
  await page.getByLabel(bo.login.shopCode).fill(SHOP);
  await page.getByLabel(bo.login.username).fill(OWNER.username);
  await page.getByLabel(bo.login.password).fill(OWNER_PASSWORD);
  await page.getByRole('button', { name: bo.login.submit }).click();
  await expect(nav.getByRole('link', { name: bo.nav.dashboard })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: bo.dashboard.title, level: 1 })).toBeVisible();
  await signOut(page);
  await office.close();
});

// D-154: a session that ends while a screen is open (here revoked in the database, as a password change elsewhere would)
// takes the next request to the sign-in screen with a message; signing in again returns to the same screen.
test('an ended session goes back to sign-in, then to the same screen', async ({ browser }) => {
  const office = await browser.newContext();
  const page = await office.newPage();
  const signIn = async () => {
    await page.getByLabel(bo.login.shopCode).fill(SHOP);
    await page.getByLabel(bo.login.username).fill(OWNER.username);
    await page.getByLabel(bo.login.password).fill(OWNER_PASSWORD);
    await page.getByRole('button', { name: bo.login.submit }).click();
  };
  await page.goto(BACKOFFICE);
  await signIn();
  const nav = page.getByRole('navigation', { name: bo.nav.menu });
  await expect(nav.getByRole('link', { name: bo.nav.dashboard })).toHaveAttribute('aria-current', 'page');
  await page.goto(`${BACKOFFICE}/#/stock/transfers`);
  await expect(page.getByRole('heading', { name: bo.inventory.transfers.title })).toBeVisible();

  const url = new URL(process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@127.0.0.1:54329/postgres');
  url.pathname = '/erp_e2e';
  const c = new pg.Client({ connectionString: url.toString() });
  await c.connect();
  try {
    // One worker (playwright.config.ts): this context's sign-in is the owner's newest open session.
    await c.query(
      `UPDATE erp.sessions SET revoked_at = now() WHERE id = (
         SELECT s.id FROM erp.sessions s JOIN erp.users u ON u.id = s.user_id
         WHERE u.username = $1 AND s.revoked_at IS NULL ORDER BY s.created_at DESC LIMIT 1)`,
      [OWNER.username],
    );
  } finally {
    await c.end();
  }

  // Transfers opened the Stock group already.
  await nav.getByRole('link', { name: bo.nav.adjustments }).click();
  await expect(page.getByRole('heading', { name: bo.login.title })).toBeVisible();
  await expect(page.getByText(bo.login.sessionEnded)).toBeVisible();
  await expect(page).toHaveURL(/#\/stock\/adjustments$/);
  await signIn();
  await expect(page.getByRole('heading', { name: bo.inventory.adjustments.title })).toBeVisible();
  await expect(page).toHaveURL(/#\/stock\/adjustments$/);
  await office.close();
});
