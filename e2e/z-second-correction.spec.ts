import { join } from 'node:path';

import type { SaleCorrectionView } from '@erp/contracts';
import type { Page } from '@playwright/test';
import pg from 'pg';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import { choose, signInAsOwner } from './backoffice';
import { expect, test } from './counter-test';
import { BACKOFFICE_PORT, SHOP } from './fixtures';

// A bill paid by transfer is corrected to cash; the bank had the transfer after all, so it is given back in cash at the
// desk. Opened for correction again, the bill is paid in cash alone: the settled transfer is neither shown nor asked
// about, and a change of its note is saved (W2-50, D-159). Named z- to run last: it needs a bill of the earlier flows
// paid by transfer, and the versions it makes are in nobody's figures.

const BACKOFFICE = `http://localhost:${BACKOFFICE_PORT}`;
const c = bo.correctBill;

/** The shop's bills, the newest first. */
async function bills(): Promise<string[]> {
  const url = new URL(process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@127.0.0.1:54329/postgres');
  url.pathname = '/erp_e2e';
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    const { rows } = await client.query<{ number: string }>(
      `SELECT d.number FROM erp.sales_documents d JOIN erp.tenant_directory x ON x.tenant_id = d.tenant_id
       WHERE x.code = $1 AND d.kind = 'sale' AND d.status = 'finalized' ORDER BY d.created_at DESC`,
      [SHOP],
    );
    return rows.map((r) => r.number);
  } finally {
    await client.end();
  }
}

const viewOf = async (page: Page, number: string) =>
  (await (
    await page.request.get(`${BACKOFFICE}/api/sales/bills/${number}/correction`)
  ).json()) as SaleCorrectionView;

test('a bill corrected again after its transfer was given back in cash shows one payment', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await signInAsOwner(page);
  let bill: SaleCorrectionView['bill'] | null = null;
  for (const number of await bills()) {
    const v = await viewOf(page, number);
    const by = v.bill.payments;
    if (v.problems.length > 0 || by.length !== 1 || v.bill.note !== null) continue;
    if (by[0]!.method === 'cash' || by[0]!.method === 'on_account' || v.bill.total % 100 !== 0) continue;
    bill = v.bill;
    break;
  }
  expect(bill, 'a bill paid by a transfer alone').not.toBeNull();
  const { number, nextNumber, total } = bill!;

  const save = page.getByRole('button', { name: c.save });
  await page.goto(`${BACKOFFICE}/#/sales/bills/${number}/correct`);
  await choose(page, 'Method of payment 1', 'Cash');
  await page.getByRole('button', { name: c.yesArrived }).click();
  await page.getByRole('button', { name: c.viaCash }).click();
  await choose(page, c.reason, c.reasons.wrong_payment);
  await save.click();
  await expect(page).toHaveURL(new RegExp(`#/sales/bills/${nextNumber}$`));
  expect((await viewOf(page, nextNumber)).bill.payments.map((p) => p.amount)).toEqual([total, total, -total]);

  await page.getByRole('link', { name: bo.billDetails.correct }).click();
  await expect(page).toHaveURL(new RegExp(`#/sales/bills/${nextNumber}/correct$`));
  const payment = page.getByRole('region', { name: c.payment });
  await expect(payment.getByRole('combobox', { name: 'Method of payment 1' })).toContainText('Cash');
  await expect(payment.getByRole('textbox', { name: 'Amount of payment 1' })).toHaveValue(
    String(total / 100),
  );
  await expect(payment.getByRole('combobox', { name: 'Method of payment 2' })).toHaveCount(0);
  await expect(page.getByText(c.matched)).toBeVisible();
  await page.screenshot({ path: join(import.meta.dirname, 'test-results', 'second-correction.png') });
  await save.click();
  await expect(page.getByText(c.blockers.unchanged)).toBeVisible();

  await page.getByRole('button', { name: c.addNote }).click();
  await page.getByRole('textbox', { name: c.billNote, exact: true }).fill('Call before coming');
  await choose(page, c.reason, c.reasons.other);
  await page.getByRole('textbox', { name: c.note, exact: true }).fill('The note was missing');
  await expect(page.getByRole('button', { name: c.yesArrived })).toHaveCount(0);
  await save.click();
  const last = nextNumber.replace(/\d+$/, (n) => String(Number(n) + 1));
  await expect(page).toHaveURL(new RegExp(`#/sales/bills/${last}$`));
  const v2 = (await viewOf(page, last)).bill;
  expect([v2.note, v2.cashDue, v2.payments.map((p) => p.amount)]).toEqual([
    'Call before coming',
    0,
    [total, total, -total],
  ]);
});
