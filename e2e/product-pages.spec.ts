import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import { choose, field, menu, pick, signInAsOwner } from './backoffice';
import { expect, test } from './counter-test';
import { OWNER } from './fixtures';

// W2-24 plan (D-136): the owner adds an item with a size picked from the list (W2-25), an OEM number and a vehicle,
// and its page shows them; Edit, a new name and a lower Retail price (with why) in one Save, and the page and its
// price history show both; Deactivate as dormant shows the banner, and Make active again takes it away. After counter.spec, which sets the owner's password,
// and after pos-look.spec, whose picture of the counter shows how many items it has (CI, 2026-12-04: 9, not 8): the
// flows run in file-name order, hence this file's name.
// AFLT090 is sold and searched by no flow (till.spec sells AFLT001 by its code), and it ends active, with no stock.

const f = bo.catalog.form;
const p = bo.catalog.page;

test('add an item with a number and a vehicle, edit it in one Save, deactivate it and make it active again', async ({
  page,
}) => {
  await signInAsOwner(page);
  await menu(page, bo.nav.items);
  await page.getByRole('link', { name: bo.catalog.items.add }).click();
  await expect(page.getByRole('heading', { name: bo.catalog.newItem.title, level: 1 })).toBeVisible();

  await page.getByRole('textbox', { name: field(bo.catalog.fields.code) }).fill('aflt090');
  await page.getByRole('textbox', { name: field(bo.catalog.fields.name) }).fill('AIR FILTER YARIS');
  await pick(page, bo.catalog.fields.category, 'AFLT');
  await choose(page, bo.catalog.fields.unit, 'PCS');
  // W2-25 (D-137): the size is picked from the sizes the shop's items have.
  await pick(page, bo.catalog.fields.variant, 'FRONT');
  await page.getByLabel('Retail', { exact: true }).fill('1800');
  await expect(page.getByLabel('Mechanic', { exact: true })).toHaveValue('1710');

  // Row 1 is the item's own code, locked; the added row is an OEM number.
  await expect(page.getByLabel(f.numberOf.replace('{{n}}', '1'), { exact: true })).toHaveValue('AFLT090');
  await page.getByRole('button', { name: f.addNumber }).click();
  await page.getByLabel(f.numberOf.replace('{{n}}', '2'), { exact: true }).fill('17801-21050');
  await page.getByRole('button', { name: f.addVehicle }).click();
  await pick(page, f.makeOf.replace('{{n}}', '1'), 'TOYOTA');
  await page.getByLabel(f.modelOf.replace('{{n}}', '1')).fill('YARIS');
  await page.getByLabel(f.yearFromOf.replace('{{n}}', '1')).fill('2006');
  await expect(page.getByText(f.unsaved)).toBeVisible();
  await page.getByRole('button', { name: f.create, exact: true }).click();

  // Its page: read-only, with the numbers and the vehicle.
  await expect(page.getByRole('status').filter({ hasText: 'AFLT090 added.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /AFLT090.*AIR FILTER YARIS/, level: 1 })).toBeVisible();
  const numbers = page.getByRole('table', { name: p.numbers });
  await expect(numbers).toContainText('AFLT090');
  await expect(numbers).toContainText('17801-21050');
  await expect(page.getByRole('table', { name: p.vehicles })).toContainText(/TOYOTA.*YARIS.*2006/);
  await expect(page.getByRole('region', { name: p.retail })).toContainText(/Rs\s?1,800/);
  await expect(page.getByRole('region', { name: p.details })).toContainText(
    new RegExp(`${bo.catalog.fields.variant}\\s*FRONT`),
  );

  // Edit: a new name and a lower Retail price, one Save (the lost edit, D-136).
  await page.getByRole('link', { name: p.edit, exact: true }).click();
  await expect(page.getByRole('heading', { name: /AFLT090/, level: 1 })).toContainText(f.editTitle);
  await page.getByRole('textbox', { name: field(bo.catalog.fields.name) }).fill('AIR FILTER YARIS 1.3');
  await page.getByLabel('Retail', { exact: true }).fill('1650');
  await choose(page, bo.catalog.item.reason, bo.catalog.reasons.market_price);
  await page.getByRole('button', { name: f.save, exact: true }).click();

  await expect(page.getByRole('status').filter({ hasText: 'AFLT090 saved.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /AIR FILTER YARIS 1\.3/, level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: p.retail })).toContainText(/Rs\s?1,650/);
  const history = page.getByRole('list', { name: bo.catalog.item.history });
  await expect(history).toContainText(/Rs\s?1,800 → Rs\s?1,650/);
  await expect(history).toContainText(bo.catalog.reasons.market_price);

  // Deactivate as dormant: nothing deleted, a banner says since when and by whom.
  await page.getByRole('button', { name: p.deactivate, exact: true }).click();
  const dialog = page.getByRole('dialog', {
    name: bo.catalog.deactivate.title.replace('{{code}}', 'AFLT090'),
  });
  await expect(
    dialog.getByRole('radio', { name: new RegExp(`^${bo.catalog.status.dormant}`) }),
  ).toBeChecked();
  await dialog.getByRole('button', { name: bo.catalog.deactivate.action }).click();
  await expect(page.getByRole('status').filter({ hasText: 'AFLT090 is dormant now.' })).toBeVisible();
  await expect(page.getByText(new RegExp(`^Dormant since .*, by ${OWNER.fullName}\\.$`))).toBeVisible();
  await expect(page.getByText(p.dormantText)).toBeVisible();

  await page.getByRole('button', { name: p.activate }).first().click();
  await expect(page.getByRole('status').filter({ hasText: 'AFLT090 is active again.' })).toBeVisible();
  await expect(page.getByText(p.dormantText)).toHaveCount(0);
  await expect(page.getByRole('button', { name: p.deactivate, exact: true })).toBeVisible();
});

// W2-55 (D-166): a kind of product the shop never had. The category is added from the item form, in its own window,
// without saving the item; the item is saved in it; renamed on the Categories screen, the item's page has the new name.
test('add a category from the item form, save the item in it, then rename the category', async ({ page }) => {
  const c = bo.catalog.categories;
  await signInAsOwner(page);
  await menu(page, bo.nav.items);
  await page.getByRole('link', { name: bo.catalog.items.add }).click();
  await page.getByRole('textbox', { name: field(bo.catalog.fields.code) }).fill('dcam001');
  await page.getByRole('textbox', { name: field(bo.catalog.fields.name) }).fill('DASH CAMERA 1080P');
  const category = page.getByRole('combobox', { name: bo.catalog.fields.category, exact: true });
  await pick(page, bo.catalog.fields.category, 'DASH CAMERA');

  const dialog = page.getByRole('dialog', { name: c.new });
  await expect(dialog.getByRole('textbox', { name: field(bo.catalog.fields.name) })).toHaveValue(
    'DASH CAMERA',
  );
  // The window has the focus, on its first field.
  const code = dialog.getByRole('textbox', { name: field(bo.catalog.fields.code) });
  await expect(code).toBeFocused();
  await page.keyboard.type('dcam');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'DCAM DASH CAMERA added.' })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(category).toHaveValue('DCAM · DASH CAMERA');

  // Still the item form, with what was typed.
  await expect(page.getByRole('heading', { name: bo.catalog.newItem.title, level: 1 })).toBeVisible();
  await expect(page.getByRole('textbox', { name: field(bo.catalog.fields.code) })).toHaveValue('dcam001');
  await choose(page, bo.catalog.fields.unit, 'PCS');
  await page.getByLabel('Retail', { exact: true }).fill('9500');
  await page.getByRole('button', { name: f.create, exact: true }).click();
  await expect(page.getByRole('heading', { name: /DCAM001.*DASH CAMERA 1080P/, level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: p.details })).toContainText('DASH CAMERA');

  await menu(page, bo.nav.categories);
  await page.getByRole('searchbox', { name: c.search }).fill('dash');
  await page.getByRole('button', { name: c.editOf.replace('{{code}}', 'DCAM') }).click();
  const edit = page.getByRole('dialog', { name: c.editTitle });
  await expect(edit.getByRole('textbox', { name: field(bo.catalog.fields.code) })).toBeDisabled();
  await edit.getByRole('textbox', { name: field(bo.catalog.fields.name) }).fill('CAR CAMERA');
  await edit.getByRole('button', { name: c.save, exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'DCAM saved.' })).toBeVisible();
  await page.getByRole('searchbox', { name: c.search }).fill('car camera');
  await expect(page.getByRole('row', { name: /DCAM.*CAR CAMERA.*5 %/ })).toBeVisible();

  await menu(page, bo.nav.items);
  await page.getByRole('searchbox', { name: bo.catalog.items.search, exact: true }).fill('dcam001');
  await page.getByRole('link', { name: 'DCAM001' }).click();
  await expect(page.getByRole('region', { name: p.details })).toContainText('CAR CAMERA');
});
