import type { SaleCorrectionView } from '@erp/contracts';
import pg from 'pg';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import { choose, signInAsOwner as signIn } from './backoffice';
import { expect, test } from './counter-test';
import { BACKOFFICE_PORT, SHOP } from './fixtures';

// W2-50 part B (D-159): the owner corrects a counter's cash bill in the back office. Named z- to run last: it needs a
// bill the cash desk has settled (till.spec), and the new version it makes changes the day's figures, which no
// earlier flow then sees. Bill details offers Correct this bill; the page opens as the bill is; one more piece of the
// first line, paid in cash, makes the desk collect the difference; the new version opens with its banner, and the old
// one is Not current.

const BACKOFFICE = `http://localhost:${BACKOFFICE_PORT}`;
const c = bo.correctBill;

async function sql<T extends pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const url = new URL(process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@127.0.0.1:54329/postgres');
  url.pathname = '/erp_e2e';
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return (await client.query<T>(text, params)).rows;
  } finally {
    await client.end();
  }
}

/** Rupees as the page's fields take them: 4,500.00 → "4500", 12.50 → "12.5". */
const rupees = (minor: number) => String(minor / 100);

test('the owner corrects a settled cash bill: the desk collects the difference, the old version is Not current', async ({
  page,
}) => {
  await signIn(page);
  // A cash sale the desk has settled, with no return, Labour Charges or bill discount: the page asks nothing more.
  const candidates = await sql<{ number: string }>(
    `SELECT d.number FROM erp.sales_documents d JOIN erp.tenant_directory x ON x.tenant_id = d.tenant_id
     WHERE x.code = $1 AND d.kind = 'sale' AND d.status = 'finalized' AND d.replaces_id IS NULL
       AND d.bill_discount = 0
     ORDER BY d.created_at DESC`,
    [SHOP],
  );
  let view: SaleCorrectionView | null = null;
  for (const { number } of candidates) {
    const res = await page.request.get(`${BACKOFFICE}/api/sales/bills/${number}/correction`);
    if (!res.ok()) continue;
    const v = (await res.json()) as SaleCorrectionView;
    if (
      v.problems.length === 0 &&
      v.bill.labour.length === 0 &&
      v.bill.payments.length > 0 &&
      v.bill.payments.every((p) => p.method === 'cash') &&
      v.bill.lines[0]!.qty % 1000 === 0
    ) {
      view = v;
      break;
    }
  }
  expect(view, 'a settled cash bill to correct').not.toBeNull();
  const bill = view!.bill;
  const first = bill.lines[0]!;

  await page.goto(`${BACKOFFICE}/#/sales/bills/${bill.number}`);
  await page.getByRole('link', { name: bo.billDetails.correct }).click();
  await expect(page).toHaveURL(new RegExp(`#/sales/bills/${bill.number}/correct$`));
  await expect(page.getByText(`Becomes ${bill.nextNumber}`)).toBeVisible();
  const save = page.getByRole('button', { name: c.save });
  await expect(save).toBeDisabled();

  // One more piece of the first line, and the cash paid to match: the desk collects one piece's price.
  await page.getByRole('textbox', { name: 'Quantity of line 1' }).fill(String(first.qty / 1000 + 1));
  await page.getByRole('textbox', { name: 'Amount of payment 1' }).fill(rupees(bill.total + first.unitPrice));
  await choose(page, c.reason, c.reasons.wrong_item);
  const bar = page.getByRole('region', { name: c.bar });
  await expect(bar).toContainText(/Collect Rs/);
  await expect(save).toBeEnabled();
  await save.click();

  // The new version opens: what it corrects, Paid on the old number and To pay now; the old one is Not current.
  await expect(page).toHaveURL(new RegExp(`#/sales/bills/${bill.nextNumber}$`));
  const banner = page.getByRole('status').filter({ hasText: bo.billDetails.correctionOf });
  await expect(banner).toContainText(c.reasons.wrong_item);
  await expect(page.getByText(bo.billDetails.sheet.toPayNow)).toBeVisible();
  await banner.getByRole('link', { name: bill.number }).click();
  await expect(page.getByText(bo.billDetails.status.replaced, { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: bo.billDetails.correct })).toHaveCount(0);

  const [row] = await sql<{ status: string; cash_due: string }>(
    `SELECT d.status, n.cash_due::text FROM erp.sales_documents d
     JOIN erp.sales_documents n ON n.replaces_id = d.id
     JOIN erp.tenant_directory x ON x.tenant_id = d.tenant_id WHERE x.code = $1 AND d.number = $2`,
    [SHOP, bill.number],
  );
  expect(row).toEqual({ status: 'replaced', cash_due: String(first.unitPrice) });
});
