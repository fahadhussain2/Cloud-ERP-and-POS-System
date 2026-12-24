import type { Page } from '@playwright/test';
import pg from 'pg';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import { choose, dayFirst, menu, pick, signInAsOwner } from './backoffice';
import { expect, test } from './counter-test';
import { BACKOFFICE_PORT, OWNER, OWNER_PASSWORD, SHOP } from './fixtures';

// W1-19 plan (D-108): the owner keeps the books in the back office. A Rs 25,000 bank receipt from Rehman Autos lowers
// what they owe; an electricity bill paid from a bank; a journal voucher for partners' drawings; the bill reversed,
// once; last month locked after its checklist, and a receipt and a goods receipt dated in it refused. Back office only; after counter.spec,
// which gives the owner their own password. Rehman Autos is used by no other flow.

const BACKOFFICE = `http://localhost:${BACKOFFICE_PORT}`;
const a = bo.accounting;

test.describe.configure({ mode: 'serial' });

async function sql<T extends pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const url = new URL(process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@127.0.0.1:54329/postgres');
  url.pathname = '/erp_e2e';
  const c = new pg.Client({ connectionString: url.toString() });
  await c.connect();
  try {
    return (await c.query<T>(text, params)).rows;
  } finally {
    await c.end();
  }
}

const signIn = async (page: Page) => {
  await page.goto(BACKOFFICE);
  await page.getByLabel(bo.login.shopCode).fill(SHOP);
  await page.getByLabel(bo.login.username).fill(OWNER.username);
  await page.getByLabel(bo.login.password).fill(OWNER_PASSWORD);
  await page.getByRole('button', { name: bo.login.submit }).click();
  await expect(page.getByRole('navigation', { name: bo.nav.menu })).toBeVisible();
};
const owes = async () =>
  Number(
    (
      await sql<{ b: string }>(
        `SELECT coalesce((SELECT b.balance FROM erp.party_balances b JOIN erp.parties p ON p.id = b.party_id
                          WHERE p.code = 'C0077' AND b.role = 'customer'), 0)::text AS b`,
      )
    )[0]!.b,
  );

test('the owner records money in and out, a voucher and a reversal, and locks last month', async ({
  browser,
}) => {
  // One long flow (eight documents, a reversal and a period lock): it took 27 s, then 33 s on 17 Dec, past the 30 s
  // default; a failure there restarts the worker and empties the counter's profile for every later POS flow.
  test.setTimeout(60_000);
  const office = await browser.newContext();
  const page = await office.newPage();
  await signIn(page);
  // Each money document on its own page (W2-21, D-129): customer payments under Sales.
  await menu(page, bo.nav.customerPayments);
  await expect(page.getByText(/legacy app/i)).toHaveCount(0); // no go-live notice (D-113)

  // A Rs 25,000 bank receipt from Rehman Autos into HBL.
  const before = await owes();
  await page.getByRole('button', { name: a.lists.new.customer_receipt }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: a.fields.customer }).fill('Rehman');
  await dialog.getByRole('option', { name: /Rehman Autos/ }).click();
  await choose(dialog, a.fields.intoBank, 'Bank: HBL');
  await dialog.getByLabel(a.fields.amount).fill('25,000');
  await dialog.getByRole('button', { name: a.new.save }).click();
  // A toast, found by its words: another may still be showing (W2-15).
  await expect(page.getByRole('status').filter({ hasText: 'CR000001 is posted.' })).toBeVisible();
  expect(await owes()).toBe(before - 2_500_000);
  await expect(page.getByRole('table', { name: bo.nav.customerPayments })).toContainText('CR000001');

  // Her name opens her page, whose ledger says where the money went (W2-58).
  await page
    .getByRole('table', { name: bo.nav.customerPayments })
    .getByRole('row', { name: /CR000001/ })
    .getByRole('link', { name: 'Rehman Autos' })
    .click();
  await expect(page.getByRole('heading', { name: 'Rehman Autos', level: 1 })).toBeVisible();
  await expect(
    page.getByRole('table', { name: bo.customers.ledger.title }).getByRole('row', { name: /CR000001/ }),
  ).toContainText('Received into Bank: HBL CR000001');

  // The electricity bill, Rs 18,500 from Soneri.
  await menu(page, bo.nav.expenses);
  await page.getByRole('button', { name: a.lists.new.expense }).click();
  dialog = page.getByRole('dialog');
  await choose(dialog, a.fields.category, 'Utilities');
  await choose(dialog, a.fields.paidFrom, 'Bank: Soneri');
  await dialog.getByLabel(a.fields.amount).fill('18,500');
  await dialog.getByRole('button', { name: a.new.save }).click();
  // A toast, found by its words: another may still be showing (W2-15).
  await expect(page.getByRole('status').filter({ hasText: 'EX000001 is posted.' })).toBeVisible();

  // Partners' drawings by journal voucher: Dr 3110 / Cr HBL Rs 5,000.
  await menu(page, bo.nav.vouchers);
  await page.getByRole('button', { name: a.lists.new.journal_voucher }).click();
  // Nothing typed is nothing to save, and a new voucher has no draft to delete (owner's review of W1-19).
  await expect(page.getByRole('button', { name: a.voucher.delete })).toHaveCount(0);
  await page.getByRole('button', { name: a.voucher.save }).click();
  await expect(page.getByText(a.errors.empty_draft)).toBeVisible();
  await page.getByLabel(a.voucher.narration).fill("Partner's drawings, November");
  // The account is searched by its code (owner answer 3, W2-15).
  await pick(page, 'Account, line 1', '3110');
  await page.getByLabel('Debit, line 1').fill('5,000');
  await pick(page, 'Account, line 2', '1160');
  await page.getByLabel('Credit, line 2').fill('5,000');
  // Each line says what it does: drawings lower equity, and the bank goes down (owner's review of W1-19).
  await expect(page.getByText(/^↓ Partners' drawings goes down Rs\s5,000$/)).toBeVisible();
  await expect(page.getByText(/^↓ Bank: HBL goes down Rs\s5,000$/)).toBeVisible();
  await page.getByRole('button', { name: a.voucher.post }).click();
  await expect(page.getByRole('heading', { name: `${a.types.journal_voucher} JV000001` })).toBeVisible();
  // The posted journal says it too.
  await expect(page.getByText(/^↓ Partners' drawings goes down Rs\s5,000$/)).toBeVisible();
  await expect(page.getByRole('table')).toContainText('3110');

  // The bill was typed on the wrong account: reversed, once.
  await menu(page, bo.nav.expenses);
  await page.getByRole('link', { name: 'EX000001' }).click();
  await page.getByRole('button', { name: a.document.reverse }).click();
  await page.getByRole('dialog').getByRole('button', { name: a.document.reverse }).click();
  await expect(page.getByRole('link', { name: 'Reversed by JV000002' })).toBeVisible();
  await expect(page.getByRole('button', { name: a.document.reverse })).toHaveCount(0);
  const soneri = await sql<{ b: string }>(
    `SELECT coalesce(sum(l.debit - l.credit), 0)::text AS b FROM erp.journal_lines l
     JOIN erp.accounts x ON x.id = l.account_id WHERE x.code = '1150'`,
  );
  expect(Number(soneri[0]!.b)).toBe(0);

  // Last month locked after its checklist; a receipt dated in it is refused.
  await menu(page, bo.nav.periods);
  const lockButton = page.getByRole('button', { name: /^Lock up to / });
  const label = (await lockButton.textContent()) ?? '';
  const lockDate = label.replace('Lock up to ', '').trim();
  await lockButton.click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByText(a.periods.lockHelp)).toBeVisible();
  await dialog.getByRole('button', { name: a.periods.lock }).click();
  await expect
    .poll(async () => (await sql<{ d: string }>('SELECT lock_date::text AS d FROM erp.tenants'))[0]!.d)
    .toBe(lockDate);
  await menu(page, bo.nav.customerPayments);
  await page.getByRole('button', { name: a.lists.new.customer_receipt }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: a.fields.customer }).fill('Rehman');
  await dialog.getByRole('option', { name: /Rehman Autos/ }).click();
  await dialog.getByLabel(a.fields.amount).fill('100');
  await dialog.getByLabel(a.fields.date).fill(dayFirst(lockDate));
  await dialog.getByRole('button', { name: a.new.save }).click();
  await expect(dialog.getByRole('alert')).toHaveText(a.problems.date_locked);
  await dialog.getByRole('button', { name: a.cancel }).click();

  // Goods received in the locked month: Post waits and the date says why; the draft can be saved (owner's staging
  // test and review of W1-19). Its own supplier, and never posted, so the purchasing flow's numbers are untouched.
  await menu(page, bo.nav.suppliers);
  await page.getByRole('button', { name: bo.purchasing.suppliers.add }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel(bo.purchasing.fields.code).fill('S900');
  await form.getByLabel(bo.purchasing.fields.name).fill('Late Bill Traders');
  await form.getByRole('button', { name: new RegExp(`^${bo.purchasing.suppliers.create}`) }).click();
  await expect(page.getByRole('heading', { name: 'Late Bill Traders' })).toBeVisible();
  await menu(page, bo.nav.receipts);
  await page.getByRole('link', { name: bo.purchasing.receipts.add }).click();
  // W2-44 D put a Supplier filter on the list: pick only once the new receipt's form is there.
  await expect(
    page.getByRole('heading', { name: bo.purchasing.receipts.new, level: 1, exact: true }),
  ).toBeVisible();
  await pick(page, bo.purchasing.fields.supplier, 'Late Bill Traders');
  await page.getByLabel(bo.purchasing.fields.billNo).fill('LATE-1');
  // The shop's business date, the form's default (W2-05): not this machine's calendar, which is a day ahead after
  // midnight in Karachi and could be refused as a future date.
  const today = await page.getByLabel(bo.purchasing.fields.receivedOn).inputValue();
  await page.getByLabel(bo.purchasing.fields.receivedOn).fill(dayFirst(lockDate));
  await page.getByRole('button', { name: 'Item of line 1' }).click();
  await page.getByRole('combobox', { name: 'Item of line 1' }).fill('enol001');
  await expect(page.getByRole('listbox', { name: bo.purchasing.line.results })).toContainText('ENOL001');
  await page.getByRole('combobox', { name: 'Item of line 1' }).press('Enter');
  await page.getByLabel('Quantity of line 1').fill('1');
  await page.getByLabel('Unit cost of line 1').fill('100');
  await page.getByLabel(bo.purchasing.fields.billTotal).fill('100');
  // Received on says why it can't post. Post stays clickable but sends nothing and puts the cursor on the date
  // (W2-16); Save draft keeps what was typed (owner's review of W1-19).
  const locked = bo.purchasing.errors.date_locked.replace('{{date}}', lockDate);
  await expect(page.getByText(locked)).toBeVisible();
  await page.getByRole('button', { name: bo.purchasing.post }).click();
  await expect(page.getByLabel(bo.purchasing.fields.receivedOn)).toBeFocused();
  await expect(page).toHaveURL(/#\/purchasing\/receipts\/new$/);
  await page.getByRole('button', { name: bo.purchasing.saveDraft }).click();
  await expect(page).toHaveURL(/#\/purchasing\/receipts\/[0-9a-f-]{36}$/);
  await expect(page.getByText(locked)).toBeVisible();
  await expect(page.getByText(bo.app.error)).toHaveCount(0);
  expect(
    await sql(`SELECT 1 FROM erp.goods_receipts WHERE supplier_bill_no = 'LATE-1' AND status = 'draft'`),
  ).toHaveLength(1);
  // A later date clears it (not posted here: the purchasing flow numbers the first receipt).
  await page.getByLabel(bo.purchasing.fields.receivedOn).fill(today);
  await expect(page.getByText(locked)).toHaveCount(0);
  await office.close();
});

// W2-23 part A (D-131): the owner adds a bank on the Bank accounts page; its account is made with it, and every form
// that takes a bank offers it at once. A bank a method still takes money into can't be stopped, saying which.
test('a bank added on the Bank accounts page is offered in a new transfer; HBL in use is not stopped', async ({
  page,
}) => {
  await signInAsOwner(page);
  await menu(page, bo.nav.bankAccounts);
  await page.getByRole('button', { name: a.banks.new }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(a.banks.name).fill('Meezan · E2E');
  await dialog.getByRole('button', { name: a.new.save }).click();
  await expect(dialog).toBeHidden();
  const table = page.getByRole('table', { name: a.banks.title });
  await expect(table.getByRole('row', { name: /Meezan · E2E/ })).toBeVisible();
  expect(
    await sql(
      `SELECT 1 FROM erp.bank_accounts b JOIN erp.accounts g ON g.id = b.gl_account_id
       JOIN erp.accounts p ON p.id = g.parent_id WHERE b.name = 'Meezan · E2E' AND p.code = '1100'`,
    ),
  ).toHaveLength(1);

  await page.getByRole('button', { name: `${a.banks.deactivate} Bank: HBL` }).click();
  await expect(page.getByText(/still take money into this bank/)).toBeVisible();

  // Stock has its own Transfers in the menu, so by its address.
  await page.goto(`${BACKOFFICE}/#/accounting/transfers`);
  await page.getByRole('button', { name: a.lists.new.fund_transfer }).click();
  await page.getByRole('dialog').getByRole('combobox', { name: a.fields.to, exact: true }).click();
  await expect(page.getByRole('listbox').getByRole('option', { name: 'Meezan · E2E' })).toBeVisible();
  await page.keyboard.press('Escape');
});
