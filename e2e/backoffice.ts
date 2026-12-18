import { expect, type Locator, type Page } from '@playwright/test';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import { BACKOFFICE_PORT, OWNER, OWNER_PASSWORD, SHOP } from './fixtures';

// The back office's frame, shared by the flows (W1-28): the side menu, whose groups open and close, and the account
// menu that holds Sign out.

/**
 * Follows a menu entry by its name. A closed group hides its entries, and only one group is open at a time (W2-26,
 * D-138), so the entry's own group is opened: the one whose button controls the list the entry is in. Two entries
 * share a name (Transfers, under Stock and Accounting): for those, `group` says which. For the expanded menu, as a
 * fresh browser shows it; the rail has its own flow (shell.spec).
 */
export async function menu(page: Page, name: string, group?: string): Promise<void> {
  const nav = page.getByRole('navigation', { name: bo.nav.menu });
  await expect(nav).toBeVisible();
  let link = nav.getByRole('link', { name, exact: true, includeHidden: true });
  if (group !== undefined) {
    const button = nav.getByRole('button', { name: new RegExp(`^${group}`) });
    const list = nav.locator(`[id="${await button.getAttribute('aria-controls')}"]`);
    link = list.getByRole('link', { name, exact: true, includeHidden: true });
  }
  // By the group's own state, not the entry's: an entry stays visible while its group slides shut (arriving at a
  // screen in another group closes it), and a click then lands on the next row.
  const list = await link.locator('xpath=ancestor::ul[1]').getAttribute('id');
  const button = nav.locator(`button[aria-controls="${list}"]`);
  if ((await button.count()) > 0 && (await button.getAttribute('aria-expanded')) !== 'true')
    await button.click();
  // The slide open (0.2 s) only grows the clip around the entries: their boxes don't move, so Playwright finds an
  // entry "stable" at once and clicked it while still hidden (CI, 18 Dec: the address never changed). Wholly on
  // screen, the clip counted, it takes the click.
  await link.scrollIntoViewIfNeeded();
  await expect(link).toBeInViewport({ ratio: 1 });
  await link.click();
}

/** Opens a report from the Reports home, the menu's Reports row (W2-01, owner answer 1), by its name. */
export async function report(page: Page, name: string): Promise<void> {
  await menu(page, bo.nav.reports);
  await expect(page.getByRole('heading', { name: bo.reports.home.title, level: 1 })).toBeVisible();
  await page
    .getByRole('main')
    .getByRole('link', { name: new RegExp(`^${name}`) })
    .click();
}

/**
 * Picks an option in one of the back office's own dropdowns (W2-12): a button and a list, not a native <select>, so
 * `selectOption` doesn't work on it. `scope` is where the box is, e.g. a dialog.
 */
export async function choose(scope: Page | Locator, label: string, option: string): Promise<void> {
  await scope.getByRole('combobox', { name: label }).click();
  const page = 'page' in scope ? scope.page() : scope;
  await page.getByRole('listbox').getByRole('option', { name: option, exact: true }).click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
}

/**
 * Waits until the screen has its data (W2-44, D-153): nothing in it is busy loading. A report keeps its old rows,
 * dimmed, while it loads again, so a flow that changes a filter waits for this before it reads the rows.
 */
export async function settled(page: Page): Promise<void> {
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
}

/**
 * Picks the option whose value is `value` in one of the back office's own dropdowns (W2-15): a report's filter set
 * by value. An empty value is a filter's "all" (`__all`).
 */
export async function chooseValue(scope: Page | Locator, label: string, value: string): Promise<void> {
  await scope.getByRole('combobox', { name: label, exact: true }).click();
  const page = 'page' in scope ? scope.page() : scope;
  await page
    .locator(`[role="listbox"] [role="option"][data-value="${value === '' ? '__all' : value}"]`)
    .click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await settled(page);
}

/**
 * Sets a report's own dates (W2-42, D-152): opens the Dates button (named Period), types From and To day first, and
 * shows them.
 */
export async function chooseDates(page: Page, from: string, to: string): Promise<void> {
  const frame = bo.reports.frame;
  await page.getByRole('combobox', { name: frame.period, exact: true }).click();
  const panel = page.getByRole('dialog', { name: frame.period });
  await panel.getByLabel(frame.from, { exact: true }).fill(from);
  await panel.getByLabel(frame.to, { exact: true }).fill(to);
  await panel.getByRole('button', { name: frame.showDates }).click();
  await expect(panel).toHaveCount(0);
  await settled(page);
}

/**
 * Picks from one of the back office's searchable pickers (W2-14, owner answer 3: the supplier on a receipt): types
 * `text` and takes the first hit with Enter, once a hit containing `text` is shown.
 */
export async function pick(scope: Page | Locator, label: string, text: string): Promise<void> {
  const box = scope.getByRole('combobox', { name: label, exact: true });
  await box.fill(text);
  const page = 'page' in scope ? scope.page() : scope;
  await expect(page.getByRole('listbox', { name: label }).getByRole('option').first()).toContainText(text);
  await box.press('Enter');
}

/**
 * A form field's name, whole: a needed field's label ends in its star ("Code*", W2-24). A plain `getByLabel('Code')`
 * would also find "Barcodes and part numbers".
 */
export const field = (label: string): RegExp => new RegExp(`^${label}\\*?$`);

/** The account's button at the foot of the side menu, whoever is signed in. */
export const account = (page: Page) =>
  page.getByRole('button', { name: new RegExp(`^${bo.nav.account.replace('{{name}}', '')}`) });

export async function signOut(page: Page): Promise<void> {
  await account(page).click();
  await page.getByRole('menuitem', { name: bo.nav.signOut }).click();
  await expect(page.getByLabel(bo.login.shopCode)).toBeVisible();
}

/**
 * The owner, signed in: kept when the shared browser profile already has them, else signed in afresh. The API takes 20
 * sign-ins a minute from one address (auth routes), and every flow signs in from the same one, so the read-only report
 * flows don't spend one per test (CI, 2026-11-19: a full run hit the limit at till.spec).
 */
export async function signInAsOwner(page: Page): Promise<void> {
  await page.goto(`http://localhost:${BACKOFFICE_PORT}`);
  const form = page.getByLabel(bo.login.shopCode);
  const nav = page.getByRole('navigation', { name: bo.nav.menu });
  await expect(form.or(nav)).toBeVisible();
  if (await nav.isVisible()) {
    const owner = page.getByRole('button', { name: bo.nav.account.replace('{{name}}', OWNER.fullName) });
    if (await owner.isVisible()) return;
    await signOut(page);
  }
  await form.fill(SHOP);
  await page.getByLabel(bo.login.username).fill(OWNER.username);
  await page.getByLabel(bo.login.password).fill(OWNER_PASSWORD);
  await page.getByRole('button', { name: bo.login.submit }).click();
  await expect(nav).toBeVisible();
}

/** A stored date (2026-12-05) as the back office's date box takes it, day first: 05/12/2026 (W2-29, D-141). */
export const dayFirst = (iso: string): string => iso.split('-').reverse().join('/');
