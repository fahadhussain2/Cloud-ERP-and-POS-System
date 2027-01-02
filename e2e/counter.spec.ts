import type { Page } from '@playwright/test';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import billWords from '../packages/print/src/bill/en.json' with { type: 'json' };
import { choose, field, menu, pick } from './backoffice';
import { clearSaved, deleteHeld, expect, lineKey, test } from './counter-test';
import {
  BACKOFFICE_PORT,
  MANAGER,
  NEWCOMER,
  OWN_PIN,
  OWNER,
  OWNER_FIRST_PASSWORD,
  OWNER_PASSWORD,
  OWNER_PIN,
  OWNER_TEMPORARY_PIN,
  POS_PORT,
  SALESMAN,
  SHOP,
  TEMPORARY_PIN,
} from './fixtures';

// W1-02 plan scope 5: enroll a counter, give a temporary PIN, choose your own at first unlock, unlock, reload
// offline and still unlock, lock after 5 wrong PINs. W1-03 plan scope 6: search by code, scan, OEM number, words in
// any order, car and year, also offline. W1-04 plan scope 7: the owner adds people with roles, a manager unlocks a
// locked salesman offline, a deactivated person leaves the counter, a manager's back office has the PIN action only.
// W1-06 plan scope 6: pay by cash, Raast and split, refusals, numbering across a reload, offline printing, reprint.
// W1-09 plan scope 6: customers by phone and their tier, on account, the limit and the offline cap, a walk-in phone.
// W1-12 plan scope 7: hold and recall.

const BACKOFFICE = `http://localhost:${BACKOFFICE_PORT}`;
const POS = `http://localhost:${POS_PORT}`;

test.describe.configure({ mode: 'serial' });

let code = '';

const enterPin = async (page: Page, pin: string) => {
  await page.getByLabel(pos.unlock.pin).fill(pin);
  await page.getByRole('button', { name: pos.unlock.submit }).click();
};

const signIn = async (page: Page, username: string, password: string) => {
  await page.goto(BACKOFFICE);
  await page.getByLabel(bo.login.shopCode).fill(SHOP);
  await page.getByLabel(bo.login.username).fill(username);
  await page.getByLabel(bo.login.password).fill(password);
  await page.getByRole('button', { name: bo.login.submit }).click();
};

const changePassword = async (page: Page, current: string, next: string) => {
  await expect(page.getByRole('heading', { name: bo.password.title })).toBeVisible();
  await page.getByLabel(bo.password.current).fill(current);
  await page.getByLabel(bo.password.new, { exact: true }).fill(next);
  await page.getByLabel(bo.password.repeat).fill(next);
  await page.getByRole('button', { name: bo.password.submit }).click();
};

const giveTemporaryPin = async (page: Page, fullName: string, pin: string) => {
  const row = page.getByRole('row', { name: new RegExp(fullName) });
  await row.getByRole('button', { name: bo.staff.give }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(bo.staff.temporaryPin).fill(pin);
  await dialog.getByRole('button', { name: bo.staff.save }).click();
  await expect(row).toContainText(bo.staff.pin.temporary);
};

const addPerson = async (
  page: Page,
  p: { fullName: string; username: string; shortCode: string; temporaryPassword?: string },
  role: string,
) => {
  await page.getByRole('button', { name: bo.staff.add }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(bo.staff.fullName).fill(p.fullName);
  await dialog.getByLabel(bo.staff.username).fill(p.username);
  await dialog.getByLabel(bo.staff.shortCodeField).fill(p.shortCode);
  if (p.temporaryPassword) await dialog.getByLabel(bo.staff.password.optional).fill(p.temporaryPassword);
  await dialog.getByRole('checkbox', { name: role }).click();
  await dialog.getByRole('button', { name: bo.staff.create }).click();
  // A toast, found by its words: another may still be showing (W2-15).
  await expect(page.getByRole('status').filter({ hasText: p.fullName })).toBeVisible();
};

test('the owner signs in, adds a manager and a salesman, gives temporary PINs and a one-time counter code', async ({
  page,
}) => {
  await signIn(page, OWNER.username, OWNER_FIRST_PASSWORD);
  await changePassword(page, OWNER_FIRST_PASSWORD, OWNER_PASSWORD);

  // An owner lands on Customers, the menu's first entry (W1-28); Staff is under Settings.
  await menu(page, bo.nav.staff);
  await expect(page.getByRole('heading', { name: bo.staff.title })).toBeVisible();
  await addPerson(page, MANAGER, 'Manager');
  await addPerson(page, NEWCOMER, 'Salesman');
  const newcomer = page.getByRole('row', { name: new RegExp(NEWCOMER.fullName) });
  await expect(newcomer).toContainText('Salesman');
  await expect(newcomer).toContainText(bo.staff.backOfficeNo);
  await expect(page.getByRole('row', { name: new RegExp(MANAGER.fullName) })).toContainText(
    bo.staff.backOfficeYes,
  );

  await expect(page.getByRole('row', { name: new RegExp(SALESMAN.fullName) })).toContainText(
    bo.staff.pin.none,
  );
  await giveTemporaryPin(page, SALESMAN.fullName, TEMPORARY_PIN);
  await giveTemporaryPin(page, MANAGER.fullName, MANAGER.temporaryPin);
  await giveTemporaryPin(page, NEWCOMER.fullName, NEWCOMER.temporaryPin);
  // An owner's PIN deletes held bills at a counter (W2-71).
  await giveTemporaryPin(page, OWNER.fullName, OWNER_TEMPORARY_PIN);

  await menu(page, bo.nav.counters);
  await page.getByRole('button', { name: bo.counters.create }).click();
  code = (await page.getByRole('status').locator('strong').textContent()) ?? '';
  expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
});

test('the counter is set up, and the salesman chooses their own PIN at first unlock', async ({ page }) => {
  await page.goto(POS);
  await page.getByLabel(pos.setup.shopCode).fill(SHOP);
  await page.getByLabel(pos.setup.code).fill(code);
  await page.getByRole('button', { name: pos.setup.submit }).click();

  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  await enterPin(page, TEMPORARY_PIN);
  await page.getByLabel(pos.choosePin.newPin, { exact: true }).fill(OWN_PIN);
  await page.getByLabel(pos.choosePin.repeat).fill(OWN_PIN);
  await page.getByRole('button', { name: pos.choosePin.submit }).click();

  await expect(page.getByRole('combobox')).toBeVisible();
  await expect(page.locator('.status-bar')).toContainText(SALESMAN.fullName);
  await expect(page.locator('.status-bar')).toContainText('C01');
  await expect(page.locator('.status-bar')).toContainText(pos.status.online);
});

test('the owner chooses their own PIN at the counter too', async ({ page }) => {
  await page.goto(POS);
  await page.getByRole('button', { name: new RegExp(OWNER.fullName) }).click();
  await enterPin(page, OWNER_TEMPORARY_PIN);
  await page.getByLabel(pos.choosePin.newPin, { exact: true }).fill(OWNER_PIN);
  await page.getByLabel(pos.choosePin.repeat).fill(OWNER_PIN);
  await page.getByRole('button', { name: pos.choosePin.submit }).click();
  await expect(page.locator('.status-bar')).toContainText(OWNER.fullName);
});

const searchFor = async (page: Page, text: string) => {
  await page.getByRole('combobox').fill(text);
  return page.getByRole('listbox', { name: pos.search.results }).getByRole('option');
};

test('the salesman finds parts by code, scan, OEM number, words in any order, and car and year', async ({
  page,
}) => {
  await page.goto(POS);
  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  await enterPin(page, OWN_PIN);
  await expect(page.getByRole('combobox')).toBeVisible();

  let options = await searchFor(page, 'brpd001');
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText('BRAKE PADS FRONT COROLLA');
  await expect(options.first()).toContainText(/Rs\s4,500/);
  await expect(options.first()).toContainText('OEM 04465-02220');
  await expect(options.first()).toContainText('Bin R3-B2');

  // A scanned label: the code typed fast, ending in Enter, puts the item on the bill (W1-05). Cleared again after, so
  // the bill flows below start empty.
  const box = page.getByRole('combobox');
  await box.fill('');
  await box.pressSequentially('FNBL001', { delay: 5 });
  await box.press('Enter');
  await expect(
    page.getByRole('grid', { name: pos.keys.lines }).locator('tr[aria-selected]').first(),
  ).toContainText('FAN BELT CULTUS');
  await page.keyboard.press('Alt+C');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: new RegExp(`^${pos.clear.action}`) })
    .click();
  await expect(page.getByText(pos.bill.empty)).toBeVisible();

  for (const oem of ['04465-02220', '0446502220', '04465 02220']) {
    options = await searchFor(page, oem);
    await expect(options).toHaveCount(1);
    await expect(options.first()).toContainText('BRPD001');
  }

  options = await searchFor(page, 'corolla pads');
  await expect(options).toHaveCount(2);
  await expect(options.nth(0)).toContainText('BRPD001');
  await expect(options.nth(1)).toContainText(pos.item.status.dormant);

  // The letters of a code list its items by code; a word narrows them (W2-57, D-168).
  options = await searchFor(page, 'fnbl');
  await expect(options).toHaveCount(2);
  await expect(options.nth(0)).toContainText('FNBL001');
  await expect(options.nth(1)).toContainText('FNBL002');
  options = await searchFor(page, 'fnbl mehran');
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText('FNBL002');

  options = await searchFor(page, 'brake pads corolla 2012');
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText('BRPD001');

  await page.keyboard.press('Escape');
  await expect(page.getByRole('combobox')).toHaveValue('');
});

test('offline, the counter still starts and the salesman still unlocks', async ({ page, context }) => {
  await page.goto(POS);
  // The service worker must control the page before the network goes.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  await enterPin(page, OWN_PIN);
  await expect(page.getByRole('combobox')).toBeVisible();
  await expect(page.locator('.status-bar')).toContainText('Offline since');
  // The catalog is on the counter: search works without the internet.
  const options = await searchFor(page, '17521');
  await expect(options).toHaveCount(2);
  await expect(options.first()).toContainText('FNBL002');
  await context.setOffline(false);
});

test('the manager and the new salesman choose their own PINs at first unlock', async ({ page }) => {
  await page.goto(POS);
  for (const p of [MANAGER, NEWCOMER]) {
    await page.getByRole('button', { name: new RegExp(p.fullName) }).click();
    await enterPin(page, p.temporaryPin);
    await page.getByLabel(pos.choosePin.newPin, { exact: true }).fill(p.pin);
    await page.getByLabel(pos.choosePin.repeat).fill(p.pin);
    await page.getByRole('button', { name: pos.choosePin.submit }).click();
    await expect(page.getByRole('combobox')).toBeVisible();
    await page.keyboard.press('Alt+L');
    await expect(page.getByText(pos.unlock.title)).toBeVisible();
  }
});

test('5 wrong PINs lock the salesman on this counter, and the lock survives a reload', async ({ page }) => {
  await page.goto(POS);
  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  for (let left = 4; left >= 1; left--) {
    await enterPin(page, '0000');
    await expect(page.getByRole('alert')).toContainText(`${left} tr`);
  }
  await enterPin(page, '0000');
  await expect(page.getByRole('alert')).toHaveText(pos.unlock.locked);

  await page.reload();
  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  // Said at once, before any PIN (W2-67).
  await expect(page.getByRole('alert')).toHaveText(pos.unlock.locked);
});

test('offline, a manager unlocks the locked salesman with their own PIN, then the salesman unlocks', async ({
  page,
  context,
}) => {
  await page.goto(POS);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  // Said at once, before any PIN (W2-67).
  await expect(page.getByRole('alert')).toHaveText(pos.unlock.locked);

  // Only who may unlock is offered (W2-22): the manager, not a salesman.
  await expect(page.getByRole('button', { name: new RegExp(MANAGER.fullName) })).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(NEWCOMER.fullName) })).toHaveCount(0);
  await page.getByRole('button', { name: new RegExp(MANAGER.fullName) }).click();
  await page.getByLabel(pos.approval.pin, { exact: true }).fill(MANAGER.pin);
  await page
    .getByRole('button', { name: pos.unlock.managerSubmit.replace('{{name}}', SALESMAN.fullName) })
    .click();
  await expect(page.getByText(pos.unlock.managerDone.replace('{{name}}', SALESMAN.fullName))).toBeVisible();
  await enterPin(page, OWN_PIN);
  await expect(page.getByRole('combobox')).toBeVisible();
  await expect(page.locator('.status-bar')).toContainText(SALESMAN.fullName);
  await context.setOffline(false);
});

test('the owner deactivates the new salesman in the back office', async ({ browser }) => {
  // The back office in its own browser context; the counter keeps its profile.
  const office = await browser.newContext();
  const page = await office.newPage();
  await signIn(page, OWNER.username, OWNER_PASSWORD);
  await menu(page, bo.nav.staff);
  await page.getByRole('link', { name: NEWCOMER.fullName }).click();
  await expect(page.getByRole('heading', { name: NEWCOMER.fullName })).toBeVisible();
  // W2-41 (D-151): details and a role saved with one Save; the bar says what is unsaved until then.
  await page.getByLabel(bo.staff.email).fill('newcomer@example.test');
  await page.getByRole('checkbox', { name: 'Cashier' }).click();
  const unsaved = page.getByRole('region', { name: bo.staff.form.bar });
  await expect(unsaved).toContainText('Email, Cashier role');
  await unsaved.getByRole('button', { name: bo.staff.form.save }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Counters pick up the new roles' })).toBeVisible();
  await expect(unsaved).toBeHidden();
  await expect(page.getByRole('checkbox', { name: 'Cashier' })).toBeChecked();
  await expect(page.getByLabel(bo.staff.email)).toHaveValue('newcomer@example.test');
  await page.getByRole('button', { name: bo.staff.deactivate }).click();
  await page.getByRole('dialog').getByRole('button', { name: bo.staff.deactivate }).click();
  // A toast, found by its words: another may still be showing (W2-15), the Save's with the same name in it too (CI,
  // 15 Dec, #339), so by the whole sentence.
  await expect(
    page.getByRole('status').filter({ hasText: `${NEWCOMER.fullName} is deactivated.` }),
  ).toBeVisible();
  await office.close();
});

test('the counter drops the deactivated salesman at its next sync', async ({ page }) => {
  await page.goto(POS);
  await expect(page.locator('.status-bar')).toContainText(pos.status.online);
  await expect(page.getByRole('button', { name: new RegExp(SALESMAN.fullName) })).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(NEWCOMER.fullName) })).toHaveCount(0);
});

test('the manager signs in to the back office and can only give temporary PINs', async ({ browser }) => {
  const office = await browser.newContext();
  const page = await office.newPage();
  await signIn(page, MANAGER.username, MANAGER.temporaryPassword);
  await changePassword(page, MANAGER.temporaryPassword, MANAGER.password);
  await menu(page, bo.nav.staff);
  await expect(page.getByRole('heading', { name: bo.staff.title })).toBeVisible();
  const nav = page.getByRole('navigation', { name: bo.nav.menu });
  await expect(nav.getByRole('link', { name: bo.nav.staff })).toBeVisible();
  await expect(nav.getByRole('link', { name: bo.nav.counters })).toBeVisible();
  await expect(page.getByRole('button', { name: bo.staff.add })).toHaveCount(0);
  const row = page.getByRole('row', { name: new RegExp(SALESMAN.fullName) });
  await expect(row.getByRole('button', { name: bo.staff.give })).toBeVisible();
  await page.getByRole('link', { name: SALESMAN.fullName }).click();
  await expect(page.getByRole('heading', { name: SALESMAN.fullName })).toBeVisible();
  await expect(page.getByRole('button', { name: bo.staff.deactivate })).toHaveCount(0);
  await office.close();
});

// W1-05 plan scope 4: the bill from the keyboard, bargaining and an approval by PIN (offline), the tier, the bill
// discount, and the bill kept across lock and reload.

const total = (page: Page) => page.getByTestId('bill-total');
/** The bottom bar: its buttons, and what the last key came to (W2-59). */
const actions = (page: Page) => page.getByRole('contentinfo', { name: pos.keys.actions });
const billLines = (page: Page) =>
  page.getByRole('grid', { name: pos.keys.lines }).locator('tr[aria-selected]');
/** A line's quantity, price or discount box (W2-59 part B). */
const lineBox = (page: Page, line: number, field: 'qty' | 'price' | 'discount') =>
  billLines(page)
    .nth(line)
    .getByRole('textbox', { name: new RegExp(`^${pos.line[field].replace('{{item}}', '')}`) });
const phoneBox = (page: Page) => billPanel(page).getByRole('textbox', { name: pos.bill.phone });
const billPanel = (page: Page) => page.getByRole('region', { name: pos.bill.title });
const unlockAs = async (page: Page, fullName: string, pin: string) => {
  await page.getByRole('button', { name: new RegExp(fullName) }).click();
  await enterPin(page, pin);
  await expect(page.getByRole('combobox')).toBeVisible();
};
const addToBill = async (page: Page, text: string) => {
  const box = page.getByRole('combobox');
  await box.fill(text);
  await expect(
    page.getByRole('listbox', { name: pos.search.results }).getByRole('option').first(),
  ).toBeVisible();
  await box.press('Enter');
  await expect(box).toHaveValue('');
};
/** Types into the open dialog's field and presses Enter, as a salesman would. */
const answer = async (page: Page, label: string, value: string) => {
  const field = page.getByRole('dialog').getByLabel(label);
  await field.fill(value);
  await field.press('Enter');
};

test('the salesman builds a bill from the keyboard: Enter, a scan, 1.5*, + −, Q and Del', async ({
  page,
}) => {
  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await expect(page.getByText(pos.bill.empty)).toBeVisible();

  await addToBill(page, 'brpd001');
  await expect(total(page)).toHaveText(/Rs\s4,500/);
  // A scanned label: the code typed fast, then Enter at once.
  const box = page.getByRole('combobox');
  await box.pressSequentially('FNBL001', { delay: 5 });
  await box.press('Enter');
  await expect(total(page)).toHaveText(/Rs\s5,800/);
  await addToBill(page, '1.5*hose');
  await expect(billLines(page)).toHaveCount(3);
  await expect(lineBox(page, 2, 'qty')).toHaveValue('1.5');
  await expect(total(page)).toHaveText(/Rs\s6,100/);

  // The lines take the keyboard; the line just added is selected.
  await box.press('Tab');
  await expect(billPanel(page)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('+');
  await expect(lineBox(page, 0, 'qty')).toHaveValue('2');
  await expect(total(page)).toHaveText(/Rs\s10,600/);
  await page.keyboard.press('-');
  await expect(total(page)).toHaveText(/Rs\s6,100/);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Delete');
  await expect(billLines(page)).toHaveCount(2);
  await expect(total(page)).toHaveText(/Rs\s4,800/);
  await lineKey(page, 'q');
  await expect(lineBox(page, 1, 'qty')).toBeFocused();
  await page.keyboard.type('2.5');
  await page.keyboard.press('Enter');
  await expect(lineBox(page, 1, 'qty')).toHaveValue('2.5');
  await expect(total(page)).toHaveText(/Rs\s5,000/);

  // End as a salesman does: lock. The bill is saved in the background; unlocking goes through the same database
  // worker after that save, so the next flow (which reloads) finds this bill, not an earlier one (CI race, 2026-10-27).
  await page.keyboard.press('Alt+L');
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await expect(total(page)).toHaveText(/Rs\s5,000/);
});

test('offline, a price within the floor needs nobody; below it, a manager approves with their own PIN', async ({
  page,
  context,
}) => {
  await page.goto(POS);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  // The bill from before the reload is still there.
  await expect(total(page)).toHaveText(/Rs\s5,000/);

  await page.getByRole('combobox').press('Tab');
  await expect(billPanel(page)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await lineKey(page, 'p');
  await page.keyboard.type('4200');
  await page.keyboard.press('Enter');
  await expect(lineBox(page, 0, 'price')).toHaveValue('4,200');
  // A lower price is no discount (W2-79, D-188).
  await expect(lineBox(page, 0, 'discount')).toHaveValue('');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await expect(billPanel(page)).toBeFocused();
  await lineKey(page, 'p');
  await page.keyboard.type('3800');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: pos.approval.title });
  await expect(dialog).toContainText(pos.approval.below_floor);
  await expect(dialog).toContainText(/Rs\s4,000/);

  // Only who may approve is offered (W2-22): the manager, not the salesman.
  await expect(dialog.getByRole('button', { name: new RegExp(MANAGER.fullName) })).toBeVisible();
  await expect(dialog.getByRole('button', { name: new RegExp(SALESMAN.fullName) })).toHaveCount(0);

  await expect(dialog.getByTestId('approval-amount')).toHaveText(/Rs\s3,800/);

  // The manager, by short code: a wrong PIN first, then theirs. Nobody is picked before (W2-59 part D).
  await expect(dialog.locator('button[aria-pressed="false"]').first()).toBeFocused();
  await page.keyboard.type(MANAGER.shortCode);
  await expect(dialog.getByLabel(pos.approval.pin, { exact: true })).toBeFocused();
  await answer(page, pos.approval.pin, '0000');
  await expect(dialog.getByRole('alert')).toContainText('4 tries');
  await answer(page, pos.approval.pin, MANAGER.pin);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(billLines(page).first()).toContainText(`Approved by ${MANAGER.fullName} · Customer bargain`);
  await expect(total(page)).toHaveText(/Rs\s4,300/);
  await context.setOffline(false);
});

test('F7 changes the price tier, D gives a bill discount, and one below the floor needs an approval', async ({
  page,
}) => {
  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await page.keyboard.press('Alt+C');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: new RegExp(`^${pos.clear.action}`) })
    .click();
  await expect(page.getByText(pos.bill.empty)).toBeVisible();

  await addToBill(page, 'brpd001');
  await page.keyboard.press('F7');
  // Its number picks it at once (W2-59 part C).
  await page
    .getByRole('dialog')
    .getByRole('radio', { name: /Retail/, checked: true })
    .waitFor();
  await page.keyboard.press('2');
  await expect(total(page)).toHaveText(/Rs\s4,275/);
  await expect(billPanel(page)).toContainText('Mechanic prices');

  await page.getByRole('combobox').press('Tab');
  await page.keyboard.press('Shift+D');
  await answer(page, pos.discount.label, '5%');
  // 5% of Rs 4,275 is Rs 213.75: rounded down to Rs 213, still above the Rs 4,000 floor.
  await expect(total(page)).toHaveText(/Rs\s4,062/);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await expect(billPanel(page)).toBeFocused();
  await page.keyboard.press('Shift+D');
  await answer(page, pos.discount.label, '300');
  await expect(page.getByRole('dialog', { name: pos.approval.title })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(billPanel(page).getByRole('button', { name: pos.bill.billNeedsApproval })).toBeVisible();
  await expect(total(page)).toHaveText(/Rs\s3,975/);

  // The bill shows each change at once and is saved a moment later. The next flow opens a new page and expects this
  // bill, so this one ends only once a lock and an unlock have read it back from the counter's database: the database
  // worker handles one request at a time, so that read comes after every save. Without this, a slow CI machine closed
  // the page before the last saves and the next flow found Rs 4,062 or Rs 4,500 (CI, 2026-11-13 and 2026-11-14).
  await page.keyboard.press('Alt+L');
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await expect(total(page)).toHaveText(/Rs\s3,975/);
});

test('F5 does not reload; the bill waits for the same person after a lock, and another person has their own', async ({
  page,
}) => {
  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await expect(total(page)).toHaveText(/Rs\s3,975/);
  await page.evaluate(() => ((window as unknown as { stay: number }).stay = 1));
  await page.keyboard.press('F5');
  expect(await page.evaluate(() => (window as unknown as { stay?: number }).stay)).toBe(1);

  await page.keyboard.press('Alt+L');
  await unlockAs(page, MANAGER.fullName, MANAGER.pin);
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
  await page.keyboard.press('Alt+L');
  await page.reload();
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await expect(total(page)).toHaveText(/Rs\s3,975/);
  await expect(billPanel(page)).toContainText('Mechanic prices');
});

// W1-12 plan scope 7: hold a bill, sell another, recall the first as it was; recall over a bill with lines swaps them;
// the held bill waits for the same person after a lock. The salesman's bill is left as the next flow expects it.
test('F8 holds the bill and Shift+F8 recalls it; recalling over a bill with lines swaps the two', async ({
  page,
}) => {
  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await expect(total(page)).toHaveText(/Rs\s3,975/);
  await page.keyboard.press('F8');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(pos.hold.label).fill('Blue Suzuki');
  await dialog.getByLabel(pos.hold.label).press('Enter');
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
  await expect(actions(page)).toContainText('Bill held: Blue Suzuki');

  // Another customer meanwhile, then the first comes back: one Enter holds this bill and recalls that one (W2-59).
  await addToBill(page, 'brpd001');
  await page.keyboard.press('Shift+F8');
  await expect(dialog.getByRole('listbox')).toContainText('Blue Suzuki');
  await expect(dialog).toContainText(pos.recall.holdsFirst);
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(actions(page)).toContainText(pos.recall.held);
  await expect(total(page)).toHaveText(/Rs\s3,975/);
  await expect(billPanel(page)).toContainText('Mechanic prices');

  // The bill set aside by the swap waits after a lock; Del asks for an owner's PIN, which deletes it (W2-71).
  await page.keyboard.press('Alt+L');
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await expect(page.getByRole('button', { name: /^Recall\s*1/ })).toBeVisible();
  await page.keyboard.press('Shift+F8');
  // The recalled bill is there too, marked as the one on the screen.
  const waiting = dialog.getByRole('option').filter({ hasText: /Rs\s4,500/ });
  await expect(waiting).toHaveCount(1);
  await expect(dialog.getByRole('option').filter({ hasText: 'Blue Suzuki' })).toContainText(
    pos.recall.onScreen,
  );
  // The newest is chosen first.
  await deleteHeld(page);
  await expect(waiting).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(total(page)).toHaveText(/Rs\s3,975/);
});

// W1-06 plan scope 6: paying and printing. window.print() is replaced by a recorder of what the print container shows
// at that moment, as the counter's kiosk printing would send it to the printer.
const recordPrints = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { printed: string[] };
    w.printed = [];
    window.print = () => void w.printed.push(document.getElementById('print-root')?.innerText ?? '');
  });
const printed = (page: Page) => page.evaluate(() => (window as unknown as { printed: string[] }).printed);
/** The bill just printed, in the empty cart (W2-59). */
const notice = (page: Page) => billPanel(page).getByRole('status');
const payDialog = (page: Page) => page.getByRole('dialog');

// W2-28 (D-140): a bill held for a fitting prints a pick list for the shopkeeper: the rack, code, part and quantity. The
// recall list says it was printed and Alt+K prints it again. The bill is recalled as it was, for the next flow. Its
// discount still waits for an approval, so no price prints and the counter says why (W2-73, D-182); the list with prices
// is in z-held-bills.spec.ts.
test('F8 with Print a pick list prints the parts by rack, without a price nobody approved; Alt+K reprints it', async ({
  page,
}) => {
  await recordPrints(page);
  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await expect(total(page)).toHaveText(/Rs\s3,975/);
  await page.keyboard.press('F8');
  const dialog = page.getByRole('dialog');
  const tick = dialog.getByRole('checkbox', { name: pos.hold.pickList });
  await expect(tick).not.toBeChecked();
  await dialog.getByLabel(pos.hold.label).fill('White Corolla, bay 2');
  await dialog.getByLabel(pos.hold.label).press('Tab');
  await expect(tick).toBeFocused();
  await expect(dialog).toContainText(pos.hold.kept);
  await page.keyboard.press('Space');
  await expect(tick).toBeChecked();
  await expect(dialog.getByRole('button', { name: new RegExp(`^${pos.hold.actionPickList}`) })).toBeVisible();
  const prices = dialog.getByRole('checkbox', { name: pos.hold.showPrices });
  await expect(prices).toBeDisabled();
  await expect(prices).not.toBeChecked();
  await expect(dialog).toContainText(pos.hold.pricesWait);
  await page.keyboard.press('Enter');
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
  await expect(actions(page)).toContainText('White Corolla, bay 2 · pick list printed');

  const [list] = await printed(page);
  expect(list).toContain(pos.pickList.title);
  expect(list).toContain(pos.pickList.notABill);
  expect(list).toContain('White Corolla, bay 2');
  expect(list).toContain(SALESMAN.fullName);
  // The print container is hidden on screen, so its text has no breaks between the cells.
  expect(list).toMatch(/R3-B2\s*BRPD001\s*BRAKE PADS FRONT COROLLA · FRONT\s*1 PCS/);
  expect(list).not.toMatch(/Rs|4,275|3,975/);

  await page.keyboard.press('Shift+F8');
  await expect(dialog.getByRole('listbox')).toContainText('White Corolla, bay 2');
  await expect(dialog.getByRole('listbox')).toContainText(/Pick list \d/);
  await page.keyboard.press('Alt+K');
  await expect(dialog).toContainText(pos.pickList.withoutPrices);
  await expect.poll(async () => (await printed(page)).length).toBe(2);
  expect((await printed(page))[1]).toContain('R3-B2');
  expect((await printed(page))[1]).not.toMatch(/Rs|4,275|3,975/);
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(total(page)).toHaveText(/Rs\s3,975/);
  await expect(billPanel(page)).toContainText('Mechanic prices');
  // Paper only: nothing was sold.
  expect(await printed(page)).toHaveLength(2);
  // Read back as the next flow will, after every save (see the F7 flow).
  await page.keyboard.press('Alt+L');
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await expect(total(page)).toHaveText(/Rs\s3,975/);
});

test('pay is refused while a price waits for an approval; exact cash prints S000001 and reaches the server', async ({
  page,
}) => {
  await recordPrints(page);
  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  // The bill from the last flow still has a bill discount waiting for an approval.
  await expect(billPanel(page).getByRole('button', { name: pos.bill.billNeedsApproval })).toBeVisible();
  await page.keyboard.press('F9');
  await expect(actions(page).getByRole('alert')).toHaveText(pos.pay.approveFirst);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // It was recalled, so Clear puts it back with the held ones (W2-71); an owner deletes it there.
  await page.keyboard.press('Alt+C');
  await page
    .getByRole('dialog', { name: pos.clear.putBack.title })
    .getByRole('button', { name: new RegExp(`^${pos.clear.putBack.action}`) })
    .click();
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
  await page.keyboard.press('Shift+F8');
  await expect(page.getByRole('dialog').getByRole('option')).toContainText('White Corolla, bay 2');
  await deleteHeld(page);
  await expect(page.getByRole('dialog')).toContainText(pos.recall.empty);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await addToBill(page, 'brpd001');
  await page.keyboard.press('F9');
  await expect(payDialog(page).getByTestId('pay-total')).toHaveText(/Rs\s4,500/);
  // Enter with the field empty: the exact amount.
  await payDialog(page).getByLabel(pos.pay.cashReceived).press('Enter');
  await expect(notice(page)).toHaveText(/^Bill C\d+-S000001 printed\s*Bring to the cash desk\s*Rs\s4,500$/);
  await expect(page.getByRole('combobox')).toBeFocused();
  const [bill] = await printed(page);
  expect(bill).toContain(billWords.print.saleBill);
  expect(bill).toContain('BRPD001');
  expect(bill).toContain(SALESMAN.fullName);
  expect(bill).toMatch(/C\d+-S000001 4500/);
  // Online, a finalized bill is pushed at once (SYN-02, W1-07): nothing is left waiting within seconds.
  await expect(page.getByText('0 pending', { exact: true })).toBeVisible({ timeout: 5000 });
});

/** BRPD001's Shop quantity as the search result shows it (W1-27), the search then cleared. */
const shopStock = async (page: Page) => {
  const box = page.getByRole('combobox');
  await box.fill('brpd001');
  const cell = page
    .getByRole('listbox', { name: pos.search.results })
    .getByRole('option')
    .first()
    .getByTestId('stock');
  await expect(cell).toBeVisible();
  const text = (await cell.textContent()) ?? '';
  await box.fill('');
  return Number(text.replace('−', '-'));
};

test('cash with change, typed and by quick cash; less than the total is refused', async ({ page }) => {
  await recordPrints(page);
  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  // W1-27: each result shows the Shop's stock; a sale here comes off it at once.
  const before = await shopStock(page);
  await addToBill(page, 'fnbl001');
  await page.keyboard.press('F9');
  await answer(page, pos.pay.cashReceived, '1000');
  await expect(payDialog(page).getByRole('alert')).toHaveText(pos.pay.lessThanTotal);
  await payDialog(page).getByLabel(pos.pay.cashReceived).fill('2000');
  await expect(payDialog(page).getByTestId('pay-change')).toHaveText(/Rs\s700/);
  await payDialog(page).getByLabel(pos.pay.cashReceived).press('Enter');
  await expect(notice(page)).toHaveText(
    /S000002 printed\s*Bring to the cash desk\s*Rs\s1,300\s*Change for the customer\s*Rs\s700$/,
  );

  await addToBill(page, 'brpd001');
  await page.keyboard.press('F9');
  await payDialog(page)
    .getByRole('group', { name: pos.pay.quickCash })
    .getByRole('button', { name: /Rs\s5,000/ })
    .click();
  await expect(notice(page)).toHaveText(
    /S000003 printed\s*Bring to the cash desk\s*Rs\s4,500\s*Change for the customer\s*Rs\s500$/,
  );
  expect(await printed(page)).toHaveLength(2);
  // Online, both bills reach the server at once (SYN-02, W1-07).
  await expect(page.getByText('0 pending', { exact: true })).toBeVisible({ timeout: 5000 });
  // One BRPD001 sold: one fewer in the Shop, before and after the server has it.
  await expect.poll(() => shopStock(page)).toBe(before - 1);
});

// W2-59 part A: the counter fits the shop's screens, full and with a title bar and the taskbar: the page never scrolls,
// the total and the payment are always in view, and a message or More moves nothing.
/** The longest texts said beside the bottom buttons (W2-64: six buttons leave them less room). */
const LONGEST_MESSAGES = [
  pos.error.invalid_quantity,
  pos.error.too_many_decimals,
  pos.error.return_over_quantity,
  pos.labour.approveFirst,
  pos.labour.noFitters,
  pos.bill.saveFailed,
  pos.pay.notReady,
  pos.void.moneyArrived.replace('{{number}}', 'C01-S000412'),
  pos.void.paymentMissing.replace('{{amount}}', 'Rs 1,250,000').replace('{{method}}', 'Bank transfer'),
  pos.void.failed,
  pos.void.error.corrected,
  pos.void.error.payment_missing,
];

/** Which of `texts` would be cut in the message on screen, with the room a Recall badge takes (28 px) left free. */
const cutTexts = (message: Element, texts: string[]) => {
  const span = message.querySelector('span')!;
  const { style } = message as HTMLElement;
  const shown = span.textContent;
  style.marginInlineStart = '28px';
  const cut = texts.filter((text) => {
    span.textContent = text;
    return span.scrollHeight > span.clientHeight + 1;
  });
  span.textContent = shown;
  style.marginInlineStart = '';
  return cut;
};

test('the counter fits 1366 × 768 and 1366 × 690; a message and More move nothing', async ({ page }) => {
  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  for (const item of ['brpd001', 'fnbl001', '1.5*hose']) await addToBill(page, item);
  const parts = [
    total(page),
    billPanel(page).getByRole('group', { name: pos.pay.pad }),
    page.getByRole('combobox'),
    actions(page),
  ];
  const places = () => Promise.all(parts.map((p) => p.boundingBox()));
  const before = page.viewportSize();
  try {
    for (const height of [768, 690]) {
      await page.setViewportSize({ width: 1366, height });
      for (const p of parts) await expect(p).toBeInViewport({ ratio: 1 });
      const scrolls = await page.evaluate(() =>
        [document.documentElement, document.body, ...document.querySelectorAll('.frame, .frame-work')]
          .filter((el) => el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth)
          .map((el) => el.className || el.tagName),
      );
      expect(scrolls).toEqual([]);
      const still = await places();
      await page.keyboard.press('F3');
      const said = actions(page).getByRole('alert');
      await expect(said).toHaveText(pos.return.holdFirst);
      expect(await places()).toEqual(still);
      expect(await said.evaluate(cutTexts, LONGEST_MESSAGES)).toEqual([]);
      await page.keyboard.press('F1');
      const more = page.getByRole('group', { name: pos.more.title });
      await expect(more).toBeInViewport({ ratio: 1 });
      expect(await places()).toEqual(still);
      await page.keyboard.press('F1');
      await expect(more).toHaveCount(0);
    }
    // With the mouse, too, the keys stay in the search: a pop-up opened from More gives them back to it.
    await actions(page)
      .getByRole('button', { name: new RegExp(`^${pos.keys.more}`) })
      .click();
    await page
      .getByRole('group', { name: pos.more.title })
      .getByRole('button', { name: new RegExp(`^${pos.keys.tier}`) })
      .click();
    await expect(page.getByRole('dialog', { name: pos.tier.title })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('combobox')).toBeFocused();
  } finally {
    if (before) await page.setViewportSize(before);
  }
  await page.keyboard.press('Alt+C');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: new RegExp(`^${pos.clear.action}`) })
    .click();
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
  await clearSaved(page);
});

// W2-59 part B: prices and discounts typed on the line with real keys, a scan while the cursor is in a box, and a long
// bill, where the line just added is brought into view and lit.
test('prices and discounts are typed on the line; a scan never lands in one; a long bill shows the line just added', async ({
  page,
}) => {
  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await addToBill(page, 'brpd001');
  await expect(lineBox(page, 0, 'price')).toHaveValue('4,500');

  // Over 4,500, as fast as the keys go: what was typed, not joined to the old number. By key, then with the mouse.
  await page.getByRole('combobox').press('Tab');
  await lineKey(page, 'p');
  await page.keyboard.type('4250');
  await page.keyboard.press('Enter');
  await expect(lineBox(page, 0, 'price')).toHaveValue('4,250');
  await expect(billPanel(page)).toBeFocused();
  await lineBox(page, 0, 'price').click();
  await page.keyboard.type('4200');
  await expect(total(page)).toHaveText(/Rs\s4,200/);
  await page.keyboard.press('Escape');
  await expect(lineBox(page, 0, 'price')).toHaveValue('4,250');

  // P then Tab: the line's discount, as a percent of the price in its box, which stays (W2-79, D-188); Tab again goes on
  // to the search.
  await page.keyboard.press('p');
  await page.keyboard.press('Tab');
  await expect(lineBox(page, 0, 'discount')).toBeFocused();
  await page.keyboard.type('2%');
  await expect(lineBox(page, 0, 'price')).toHaveValue('4,250');
  await expect(total(page)).toHaveText(/Rs\s4,165/);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('combobox')).toBeFocused();
  await expect(lineBox(page, 0, 'discount')).toHaveValue('85');

  // A label scanned with the cursor in the price: its item is added and the price stays.
  await lineBox(page, 0, 'price').click();
  await page.keyboard.type('HOSE001', { delay: 5 });
  await page.keyboard.press('Enter');
  await expect(billLines(page)).toHaveCount(2);
  await expect(lineBox(page, 1, 'price')).toHaveValue('200');
  await expect(lineBox(page, 0, 'price')).toHaveValue('4,250');
  await expect(page.getByRole('combobox')).toBeFocused();

  // More lines than fit: a priced one starts a line of its own each time. Every line has the same height.
  for (let n = 3; n <= 8; n++) {
    await addToBill(page, 'brpd001');
    await expect(billLines(page)).toHaveCount(n);
    await expect(billLines(page).nth(n - 1)).toBeInViewport({ ratio: 1 });
    await page.getByRole('combobox').press('Tab');
    await lineKey(page, 'p');
    await page.keyboard.type('4400');
    await page.keyboard.press('Enter');
    await expect(lineBox(page, n - 1, 'price')).toHaveValue('4,400');
  }
  const heights = await billLines(page).evaluateAll((rows) =>
    rows.map((r) => r.getBoundingClientRect().height),
  );
  expect(new Set(heights).size).toBe(1);
  await expect(billLines(page).first()).not.toBeInViewport();
  // HOSE001 joins its line near the top: brought into view under the head, whole, and lit; the cursor stays.
  await addToBill(page, 'hose001');
  await expect(lineBox(page, 1, 'qty')).toHaveValue('2');
  await expect(billLines(page).nth(1)).toHaveAttribute('data-lit', /./);
  await expect(async () => {
    const [head, row] = await Promise.all([
      page.getByRole('grid', { name: pos.keys.lines }).locator('th').first().boundingBox(),
      billLines(page).nth(1).boundingBox(),
    ]);
    expect(row!.y).toBeGreaterThanOrEqual(head!.y + head!.height - 1);
  }).toPass({ timeout: 2000 });
  await expect(page.getByRole('combobox')).toBeFocused();
  for (const part of [total(page), billPanel(page).getByRole('group', { name: pos.pay.pad })])
    await expect(part).toBeInViewport({ ratio: 1 });

  // W2-80 (D-189): from box to box by key, with what was typed kept, and ↑ to the same box of the line above.
  await lineBox(page, 1, 'price').click();
  await page.keyboard.type('190');
  await lineKey(page, 'd');
  await expect(lineBox(page, 1, 'discount')).toBeFocused();
  await expect(lineBox(page, 1, 'discount')).toHaveValue('');
  // Over the whole of it, though it was drawn a moment ago.
  await page.keyboard.type('40');
  await lineKey(page, 'q');
  await expect(lineBox(page, 1, 'qty')).toBeFocused();
  await expect(lineBox(page, 1, 'price')).toHaveValue('190');
  await page.keyboard.type('3');
  await page.keyboard.press('ArrowUp');
  await expect(lineBox(page, 0, 'qty')).toBeFocused();
  await expect(lineBox(page, 1, 'qty')).toHaveValue('3');
  // Rs 20 off a piece, as it was for two.
  await expect(lineBox(page, 1, 'discount')).toHaveValue('60');
  // A label that starts with one of the keys, while the lines have them: whole in the search, and nothing opens.
  await page.keyboard.press('Escape');
  await expect(billPanel(page)).toBeFocused();
  for (const code of ['PLUG001', 'DOOR001']) {
    await page.keyboard.type(code, { delay: 5 });
    await expect(page.getByRole('combobox')).toBeFocused();
    await expect(page.getByRole('combobox')).toHaveValue(code);
    await expect(page.getByText(pos.search.none.replace('{{text}}', code))).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByRole('combobox').press('Tab');
    await expect(billPanel(page)).toBeFocused();
  }
  // The small buttons stay on one row at the shop's sizes, now that the first one's key is longer.
  const before = page.viewportSize()!;
  const small = billPanel(page).getByRole('group', { name: pos.bill.actions });
  for (const size of [
    { width: 1366, height: 768 },
    { width: 1366, height: 690 },
    { width: 1280, height: 720 },
  ]) {
    await page.setViewportSize(size);
    await expect(small.getByRole('button')).toHaveCount(4);
    expect(await small.evaluate((row) => row.scrollWidth - row.clientWidth)).toBe(0);
    const tops = await small
      .getByRole('button')
      .evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top));
    expect(new Set(tops).size).toBe(1);
  }
  await page.setViewportSize(before);

  await page.keyboard.press('Alt+C');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: new RegExp(`^${pos.clear.action}`) })
    .click();
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
  await page.keyboard.press('Alt+L');
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
});

// W2-78 (D-187): the Raast bill has no reference, the JazzCash part has one.
test('Raast without a reference; a split pays cash and JazzCash, with one and cash received', async ({
  page,
  browser,
}) => {
  await recordPrints(page);
  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await addToBill(page, 'brpd001');
  // Sold within the floor, with a discount (W2-27, D-139; W2-79, D-188): the bill prints the list rate and the discount.
  await page.getByRole('combobox').press('Tab');
  await expect(billPanel(page)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await lineKey(page, 'd');
  await page.keyboard.type('300');
  await page.keyboard.press('Enter');
  await expect(total(page)).toHaveText(/Rs\s4,200/);
  await billPanel(page)
    .getByRole('group', { name: pos.pay.pad })
    .getByRole('button', { name: 'Raast' })
    .click();
  // The box says it is optional and has the cursor: Enter in it, empty, finalizes the bill.
  const reference = payDialog(page).getByLabel(
    pos.pay.optional.replace('{{label}}', pos.pay.reference.raast),
    { exact: true },
  );
  await expect(reference).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(notice(page)).toHaveText(/S000004 printed\s*Paid by Raast\s*Rs\s4,200$/);
  const raast = (await printed(page))[0];
  expect(raast).toContain('Raast');
  expect(raast).not.toContain('Raast ·');
  // Every bill: the unit after Qty. This one: Rate is the list price, Disc what came off, Amount what was paid. The
  // print container is hidden on screen, so its text runs the cells together.
  const h = billWords.print.head;
  expect(raast).toContain(`${h.qty}${h.unit}${h.rate}${h.discount}${h.amount}`);
  expect(raast).toMatch(/BRPD001BRAKE PADS FRONT COROLLA FRONT1PCSRs\s4,500Rs\s300Rs\s4,200/);

  await addToBill(page, 'brpd001');
  await page.keyboard.press('Shift+F9');
  const split = payDialog(page);
  await split.getByLabel('Cash amount', { exact: true }).fill('2000');
  await expect(split.getByTestId('split-left')).toHaveText(/Still to cover\s*Rs\s2,500/);
  // A method in use has a row, and the rest of the bill in it (W2-59 part C).
  await split.getByRole('button', { name: 'JazzCash' }).click();
  await expect(split.getByLabel('JazzCash amount', { exact: true })).toHaveValue('2,500');
  await split.getByLabel(`JazzCash: ${pos.pay.reference.jazzcash}`).fill('JC-88123');
  await split.getByLabel(pos.pay.cashReceived).fill('5000');
  await expect(split.getByTestId('split-left')).toHaveText(/Still to cover\s*Rs\s0/);
  await expect(split.getByTestId('pay-change')).toHaveText(/Rs\s3,000/);
  await split.getByLabel(pos.pay.cashReceived).press('Enter');
  await expect(notice(page)).toHaveText(
    /S000005 printed\s*Bring to the cash desk\s*Rs\s2,000\s*Change for the customer\s*Rs\s3,000\s*Paid by JazzCash\s*Rs\s2,500$/,
  );
  const bill = (await printed(page))[1];
  expect(bill).toContain('JazzCash · JC-88123');
  expect(bill).toMatch(/C\d+-S000005 2000/);
  // Both reach the server before the next flow takes the counter offline.
  await expect(page.getByText('0 pending', { exact: true })).toBeVisible({ timeout: 5000 });

  // The back office has the bill, paid by Raast.
  const office = await (await browser.newContext()).newPage();
  await signIn(office, OWNER.username, OWNER_PASSWORD);
  // Signed in first: landing on the dashboard would take the place of the bill's page.
  await expect(office.getByRole('navigation', { name: bo.nav.menu })).toBeVisible();
  const number = /C\d+-S000004/.exec(raast!)![0];
  await office.goto(`${BACKOFFICE}/#/sales/bills/${number}`);
  await expect(office.getByRole('heading', { name: new RegExp(number) }).first()).toBeVisible();
  await expect(office.getByText('Raast', { exact: true }).first()).toBeVisible();
  await office.context().close();
});

test('offline, numbering goes on after a reload, the bill prints, and Alt+P prints a copy marked REPRINT', async ({
  page,
  context,
}) => {
  await recordPrints(page);
  await page.goto(POS);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await addToBill(page, 'fnbl001');
  await page.keyboard.press('F9');
  await payDialog(page).getByLabel(pos.pay.cashReceived).press('Enter');
  await expect(notice(page)).toHaveText(/S000006 printed/);
  // Offline it waits; the five bills before it reached the server while online (W1-07).
  await expect(page.getByText('1 pending', { exact: true })).toBeVisible();

  // Find bill (W2-49): this counter's own bills open and print offline, from its own documents.
  await page.keyboard.press('Alt+P');
  const find = page.getByRole('dialog', { name: pos.findBill.title });
  await expect(find.getByRole('option').first()).toContainText('S000006');
  await find.getByLabel(pos.findBill.search).fill('000002');
  await expect(find.getByRole('option')).toHaveCount(1);
  await find.getByLabel(pos.findBill.search).press('Enter');
  await expect(page.getByTestId('bill-sheet')).toContainText(pos.findBill.sheet.source.counter);
  await page.keyboard.press('p');
  await expect(page.getByRole('dialog').getByText(/Copy of C\d+-S000002 printed$/)).toBeVisible();
  const copy = (await printed(page))[1];
  expect(copy).toMatch(new RegExp(`REPRINT · .* · ${SALESMAN.fullName} · printed on C01`));
  expect(copy).toContain('FAN BELT CULTUS');
  expect(copy).toMatch(/C\d+-S000002 1300/);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await context.setOffline(false);
});

// W1-09 plan scope 6: customers and credit. F4 by phone and the customer's tier, part cash and part on account, on
// account within the limit, over it with the manager's own PIN, and offline the day's cap; a walk-in's phone.
const pickCustomer = async (page: Page, text: string) => {
  await page.keyboard.press('F4');
  const dialog = page.getByRole('dialog', { name: pos.customer.title });
  await dialog.getByLabel(pos.customer.search).fill(text);
  // The best match is selected while typing: Enter picks them (W2-59 part C).
  await expect(
    dialog.getByRole('option', { selected: true }).filter({ hasNotText: pos.customer.walkIn }),
  ).toBeVisible();
  await dialog.getByLabel(pos.customer.search).press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
};
const onAccount = (page: Page) =>
  billPanel(page).getByRole('group', { name: pos.pay.pad }).getByRole('button', { name: 'On account' });

test('F4 finds a customer by phone: their prices, part cash and part on account, then on account within the limit', async ({
  page,
}) => {
  await recordPrints(page);
  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await addToBill(page, 'brpd001');
  await expect(onAccount(page)).toBeDisabled();
  await pickCustomer(page, '4567');
  await expect(billPanel(page)).toContainText('Khan Motors');
  await expect(billPanel(page)).toContainText('C0042');
  await expect(billPanel(page)).toContainText('Mechanic prices');
  await expect(total(page)).toHaveText(/Rs\s4,275/);

  await page.keyboard.press('Shift+F9');
  const split = payDialog(page);
  await split.getByLabel('Cash amount', { exact: true }).fill('2000');
  await split.getByRole('button', { name: 'On account' }).click();
  await expect(split.getByLabel('On account amount', { exact: true })).toHaveValue('2,275');
  await expect(split.getByTestId('split-left')).toHaveText(/Still to cover\s*Rs\s0/);
  await split.getByLabel(pos.pay.cashReceived).press('Enter');
  await expect(notice(page)).toHaveText(/printed\s*Bring to the cash desk\s*Rs\s2,000/);
  const bill = (await printed(page))[0];
  expect(bill).toContain('Khan Motors (C0042)');
  expect(bill).toContain('On account');
  expect(bill).not.toContain('1234567');

  // The next bill starts as a walk-in again.
  await addToBill(page, 'brpd001');
  await expect(total(page)).toHaveText(/Rs\s4,500/);
  await pickCustomer(page, 'khan');
  await onAccount(page).click();
  await expect(payDialog(page).getByTestId('pay-total')).toHaveText(/Rs\s4,275/);
  await payDialog(page)
    .getByRole('button', { name: new RegExp(`^${pos.pay.finalize}`) })
    .click();
  await expect(notice(page)).toHaveText(/printed\s*Added to .+$/);
  await expect(page.getByText('0 pending', { exact: true })).toBeVisible({ timeout: 5000 });
});

test('over the limit, On account needs the manager’s own PIN and a reason', async ({ page }) => {
  await recordPrints(page);
  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await addToBill(page, 'brpd001');
  await pickCustomer(page, 'C0042');
  await onAccount(page).click();
  // Rs 6,550 already on account (both bills before) and Rs 4,275 more: Rs 825 over the Rs 10,000 limit.
  await expect(payDialog(page).getByTestId('credit-left')).toHaveText(/^Rs\s825 over$/);
  await payDialog(page).getByRole('button', { name: pos.pay.askManager }).click();
  const approval = page.getByRole('dialog', { name: pos.approval.title });
  await expect(approval).toContainText(pos.approval.credit_limit);
  // The salesman isn't offered (W2-22); the manager approves, with a credit reason.
  await expect(approval.getByRole('button', { name: new RegExp(MANAGER.fullName) })).toBeVisible();
  await expect(approval.getByRole('button', { name: new RegExp(SALESMAN.fullName) })).toHaveCount(0);
  await expect(approval.getByTestId('approval-amount')).toHaveText(/Rs\s825/);
  await approval.getByRole('button', { name: MANAGER.fullName }).click();
  await approval.getByLabel(pos.approval.reason).selectOption(pos.override.reason.regular_customer);
  await answer(page, pos.approval.pin, MANAGER.pin);
  await expect(notice(page)).toHaveText(/printed\s*Added to .+$/);
  await expect(page.getByText('0 pending', { exact: true })).toBeVisible({ timeout: 5000 });
});

test('offline, a customer buys on account up to the day’s cap without a PIN; past it needs one; a walk-in leaves a phone', async ({
  page,
  context,
}) => {
  await recordPrints(page);
  await page.goto(POS);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await addToBill(page, 'fnbl001');
  await pickCustomer(page, 'rehman');
  await onAccount(page).click();
  await expect(payDialog(page)).toContainText(pos.credit.capToday);
  // Enter finalizes, as its key hint says (W2-61).
  await expect(
    payDialog(page).getByRole('button', { name: new RegExp(`^${pos.pay.finalize}`) }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(notice(page)).toHaveText(/printed\s*Added to .+$/);

  // Rs 1,300 already today offline, Rs 1,300 more: Rs 600 past the Rs 2,000 cap.
  await addToBill(page, 'fnbl001');
  await pickCustomer(page, 'rehman');
  await onAccount(page).click();
  await expect(payDialog(page).getByTestId('credit-cap')).toContainText(/Rs\s600 over/);
  await payDialog(page).getByRole('button', { name: pos.pay.askManager }).click();
  await expect(page.getByRole('dialog', { name: pos.approval.title })).toContainText(
    pos.approval.offline_cap,
  );
  // Esc gives the On account pop-up back, and once more the bill (W2-59 part C).
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: pos.credit.title })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(total(page)).toHaveText(/Rs\s1,300/);

  // Back to walk-in with ×, and a phone on the bill: a wrong one stops payment (W2-59), and it is never printed.
  await billPanel(page).getByRole('button', { name: pos.bill.backToWalkIn }).click();
  await phoneBox(page).fill('0300');
  await phoneBox(page).press('Enter');
  await expect(page.getByRole('combobox')).toBeFocused();
  await page.keyboard.press('F9');
  await expect(actions(page).getByRole('alert')).toHaveText(pos.bill.badPhone);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(phoneBox(page)).toBeFocused();
  await phoneBox(page).fill('0300 111 2222');
  await page.keyboard.press('F9');
  await payDialog(page).getByLabel(pos.pay.cashReceived).press('Enter');
  await expect(notice(page)).toHaveText(/printed\s*Bring to the cash desk\s*Rs\s1,300$/);
  expect((await printed(page))[1]).not.toContain('2222');
  await expect(page.getByText('2 pending', { exact: true })).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText('0 pending', { exact: true })).toBeVisible({ timeout: 15000 });
});

// W1-15 plan: the owner changes an item's Retail price and adds a new item in the back office; the counter has both
// after its next pull (sync spec §3).
test('the owner changes a price and adds an item in the back office; the counter sells both after its next pull', async ({
  page,
  browser,
}) => {
  const office = await browser.newContext();
  const bop = await office.newPage();
  await signIn(bop, OWNER.username, OWNER_PASSWORD);
  await menu(bop, bo.nav.items);
  await expect(bop.getByText(/legacy app/i)).toHaveCount(0); // no go-live notice (D-113)
  await bop.getByLabel(bo.catalog.items.search, { exact: true }).fill('enol001');
  await bop.getByRole('link', { name: 'ENOL001' }).click();
  await bop.getByRole('link', { name: bo.catalog.page.edit, exact: true }).click();
  // Wait for the edit page: until it shows, the item page's "Retail price" tile is there too (CI, 2026-12-04).
  await expect(bop.getByRole('heading', { name: /ENOL001/, level: 1 })).toContainText(
    bo.catalog.form.editTitle,
  );
  await bop.getByLabel('Retail', { exact: true }).fill('7200');
  await bop.getByRole('button', { name: bo.catalog.form.save, exact: true }).click();
  await expect(bop.getByRole('status').filter({ hasText: 'ENOL001 saved.' })).toBeVisible();
  await expect(bop.getByRole('list', { name: bo.catalog.item.history })).toContainText(/Rs\s?7,200/);

  await bop.getByRole('link', { name: `← ${bo.catalog.item.back}` }).click();
  await bop.getByRole('link', { name: bo.catalog.items.add }).click();
  await bop.getByRole('textbox', { name: field(bo.catalog.fields.code) }).fill('abea050');
  await bop.getByRole('textbox', { name: field(bo.catalog.fields.name) }).fill('ADJUSTER BEARING VITZ');
  await pick(bop, bo.catalog.fields.category, 'BRPD');
  await choose(bop, bo.catalog.fields.unit, 'PCS');
  await bop.getByLabel('Retail', { exact: true }).fill('3950');
  await expect(bop.getByLabel('Mechanic', { exact: true })).toHaveValue('3753');
  await bop.getByRole('button', { name: bo.catalog.form.create, exact: true }).click();
  await expect(bop.getByRole('heading', { name: /ABEA050/ })).toBeVisible();
  await office.close();

  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  const results = page.getByRole('listbox', { name: pos.search.results });
  await expect(async () => {
    await page.getByRole('combobox').fill('abea050');
    await expect(results.getByRole('option').first()).toContainText(/Rs\s?3,950/, { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await page.getByRole('combobox').fill('enol001');
  await expect(results.getByRole('option').first()).toContainText(/Rs\s?7,200/);
});

// W1-22 plan (D-109): the owner adds a customer in the back office on the Mechanic tier with a Rs 10,000 limit; a
// counter finds them by phone after its next pull, at Mechanic prices, and sells on account within the limit without
// a PIN; the customer's ledger shows the bill; deactivating them is refused while they owe; with their credit turned
// off, the counter no longer offers On account. Test Motors is used by no other flow.
test('a customer added in the back office buys on account at a counter; credit off stops it', async ({
  page,
  browser,
}) => {
  const c = bo.customers;
  const office = await browser.newContext();
  const bop = await office.newPage();
  await signIn(bop, OWNER.username, OWNER_PASSWORD);
  await menu(bop, bo.nav.customers);
  await bop.getByRole('button', { name: c.add }).click();
  let form = bop.getByRole('dialog');
  await expect(form.getByLabel(c.fields.code)).toHaveValue(/^C\d{4}$/);
  await form.getByLabel(c.fields.name).fill('Test Motors');
  await form.getByLabel(c.fields.phones).fill('0333-5550101');
  await choose(form, c.fields.tier, 'Mechanic');
  await form.getByLabel(c.fields.creditAllowed).check();
  await form.getByLabel(c.fields.limit).fill('10,000');
  await form.getByRole('button', { name: new RegExp(`^${c.create}`) }).click();
  await expect(bop.getByRole('heading', { name: 'Test Motors' })).toBeVisible();

  // The counter has them after its next pull (the nudge makes it seconds).
  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await addToBill(page, 'brpd001');
  const find = async () => {
    await page.keyboard.press('F4');
    const dialog = page.getByRole('dialog', { name: pos.customer.title });
    await dialog.getByLabel(pos.customer.search).fill('5550101');
    try {
      await expect(dialog.getByRole('option', { selected: true })).toContainText('Test Motors', {
        timeout: 1000,
      });
    } catch (err) {
      await page.keyboard.press('Escape');
      throw err;
    }
    await dialog.getByLabel(pos.customer.search).press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  await expect(find).toPass({ timeout: 15_000 });
  await expect(billPanel(page)).toContainText('Mechanic prices');
  await expect(total(page)).toHaveText(/Rs\s4,275/);
  await onAccount(page).click();
  await payDialog(page)
    .getByRole('button', { name: new RegExp(`^${pos.pay.finalize}`) })
    .click();
  await expect(notice(page)).toHaveText(/printed\s*Added to .+$/);
  await expect(page.getByText('0 pending', { exact: true })).toBeVisible({ timeout: 5000 });

  // The bill is on their ledger, and they can't be deactivated while they owe.
  await expect(async () => {
    await bop.reload();
    await expect(bop.getByRole('table', { name: c.ledger.title })).toContainText(/Rs\s?4,275/, {
      timeout: 1000,
    });
  }).toPass({ timeout: 15_000 });
  await bop.getByRole('link', { name: `← ${c.title}` }).click();
  await bop.getByRole('button', { name: `${c.deactivate} Test Motors` }).click();
  form = bop.getByRole('dialog');
  await form.getByRole('button', { name: c.deactivate }).click();
  // The refusal is a toast, and the question stays open (W2-12, owner answer 6).
  await expect(bop.getByRole('alert')).toHaveText(/balance is Rs\s?4,275/);
  await form.getByRole('button', { name: c.cancel }).click();

  // Credit off: the counter stops offering On account after its next pull.
  await bop.getByRole('button', { name: `${c.edit} Test Motors` }).click();
  form = bop.getByRole('dialog');
  await form.getByLabel(c.fields.creditAllowed).uncheck();
  await form.getByRole('button', { name: c.save }).click();
  // A toast, found by its words: another (the customer added) may still be showing.
  await expect(
    bop.getByRole('status').filter({ hasText: c.saved.replace('{{name}}', 'Test Motors') }),
  ).toBeVisible();
  await office.close();

  await addToBill(page, 'brpd001');
  await expect(async () => {
    await find();
    await expect(onAccount(page)).toBeDisabled({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  // Leave no open bill on Asif's counter: the next spec would sell it along with its own lines.
  await page.keyboard.press('Alt+C');
  await page.getByRole('dialog').getByRole('button', { name: pos.clear.action }).click();
  await expect(billLines(page)).toHaveCount(0);
  // The screen empties at once and the clear is saved a moment later; a page closed first brought the bill back
  // (CI, 17 Dec: Meezan 3 got two of these). Locked and unlocked, the bill is read back, and the database worker
  // handles one request at a time, so after the clear (as at the end of the F7 flow above).
  await page.keyboard.press('Alt+L');
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
  await expect(billLines(page)).toHaveCount(0);
});

// W2-23 part B (D-131): the owner gives Bank transfer two Meezan banks after HBL on the Payment methods page; after its
// next pull the counter asks which bank, key 3 picks the third, the receipt names it, and the money is in that bank.
test('the owner gives Bank transfer three banks; the salesman picks Meezan 3 by key and the money lands there', async ({
  page,
  browser,
}) => {
  const p = bo.accounting.paymentMethods;
  const office = await browser.newContext();
  const bop = await office.newPage();
  await signIn(bop, OWNER.username, OWNER_PASSWORD);
  await menu(bop, bo.nav.paymentMethods);
  await bop.getByRole('button', { name: `${p.edit} Bank transfer` }).click();
  const dialog = bop.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'Bank: Meezan 1' }).click();
  await dialog.getByRole('checkbox', { name: 'Bank: Meezan 3' }).click();
  await dialog.getByRole('button', { name: bo.accounting.new.save }).click();
  await expect(bop.getByRole('row', { name: /Bank transfer/ })).toContainText(
    '1. Bank: HBL, 2. Bank: Meezan 1, 3. Bank: Meezan 3',
  );

  await recordPrints(page);
  await page.goto(POS);
  await unlockAs(page, SALESMAN.fullName, OWN_PIN);
  await addToBill(page, 'brpd001');
  const banks = payDialog(page).getByRole('radiogroup', { name: pos.pay.bank });
  // The banks arrive with the next pull (the nudge makes it seconds).
  await expect(async () => {
    await billPanel(page)
      .getByRole('group', { name: pos.pay.pad })
      .getByRole('button', { name: 'Bank transfer' })
      .click();
    try {
      await expect(banks).toBeVisible({ timeout: 1000 });
    } catch (err) {
      await page.keyboard.press('Escape');
      throw err;
    }
  }).toPass({ timeout: 15_000 });
  await expect(banks).toBeFocused();
  await page.keyboard.press('3');
  await expect(banks.getByRole('radio', { name: /Meezan 3/ })).toHaveAttribute('aria-checked', 'true');
  await expect(payDialog(page).getByLabel(pos.pay.reference.bank_transfer)).toBeFocused();
  await page.keyboard.type('TRF-7001');
  await page.keyboard.press('Enter');
  await expect(notice(page)).toHaveText(/printed\s*Paid by Bank transfer\s*Rs\s4,500$/);
  expect((await printed(page))[0]).toContain('Bank transfer · Bank: Meezan 3 · TRF-7001');
  await expect(page.getByText('0 pending', { exact: true })).toBeVisible({ timeout: 5000 });

  // Posted to Meezan 3's account: its balance on Bank accounts.
  await menu(bop, bo.nav.bankAccounts);
  await expect(async () => {
    await bop.reload();
    await expect(bop.getByRole('row', { name: /Bank: Meezan 3/ })).toContainText(/Rs\s?4,500/, {
      timeout: 1000,
    });
  }).toPass({ timeout: 15_000 });
  await office.close();
});
