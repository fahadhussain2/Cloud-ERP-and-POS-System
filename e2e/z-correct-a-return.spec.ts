import type { ReturnCorrectionView } from '@erp/contracts';
import pg from 'pg';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import { choose, signInAsOwner as signIn } from './backoffice';
import { expect, test } from './counter-test';
import { BACKOFFICE_PORT, SHOP } from './fixtures';

// W2-54 part B (D-164): the owner corrects a return the cash desk has paid out, in the back office. Named z- to run
// after z-correct-a-bill: it needs a return refunded at the desk (till.spec), and the version it makes changes the
// day's figures. Bill details offers Correct this return; the page opens as the return is, with the bill's lines;
// Cancel this return takes everything back, and the bar says the desk collects the refund; the new version opens
// with its banner and band, and the old one is Not current with no Correct.

const BACKOFFICE = `http://localhost:${BACKOFFICE_PORT}`;
const c = bo.correctBill;
const r = bo.correctReturn;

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

test('the owner cancels a return refunded at the desk: the desk collects the refund back, the old one is Not current', async ({
  page,
}) => {
  await signIn(page);
  // A cash return from a bill, its refund paid out at the desk, with no Labour Charges refunded.
  const candidates = await sql<{ number: string }>(
    `SELECT d.number FROM erp.sales_documents d JOIN erp.tenant_directory x ON x.tenant_id = d.tenant_id
     WHERE x.code = $1 AND d.kind = 'return' AND d.status = 'finalized' AND d.replaces_id IS NULL
       AND d.return_of_id IS NOT NULL AND d.handover_status = 'paid_out'
     ORDER BY d.created_at DESC`,
    [SHOP],
  );
  let view: ReturnCorrectionView | null = null;
  for (const { number } of candidates) {
    const res = await page.request.get(`${BACKOFFICE}/api/sales/bills/${number}/correction`);
    if (!res.ok()) continue;
    const v = (await res.json()) as ReturnCorrectionView;
    if (
      v.kind === 'return' &&
      v.problems.length === 0 &&
      v.document.labour.every((l) => !l.refunded) &&
      v.document.payments.length > 0 &&
      v.document.payments.every((p) => p.method === 'cash')
    ) {
      view = v;
      break;
    }
  }
  expect(view, 'a return refunded in cash at the desk').not.toBeNull();
  const doc = view!.document;
  const refund = -doc.total;

  await page.goto(`${BACKOFFICE}/#/sales/bills/${doc.number}`);
  await page.getByRole('link', { name: bo.billDetails.correctReturn }).click();
  await expect(page).toHaveURL(new RegExp(`#/sales/bills/${doc.number}/correct$`));
  await expect(page.getByText(`Becomes ${doc.nextNumber}`)).toBeVisible();
  // The bill's lines, with what was sold and returned before.
  const table = page.getByRole('table', { name: r.returned });
  await expect(table.getByRole('row')).toHaveCount(
    1 + Math.max(doc.originalLines.length, doc.returned.length),
  );
  const save = page.getByRole('button', { name: r.save });
  await save.click();
  await expect(page.getByText(c.blockers.unchanged)).toBeVisible();

  await page.getByRole('button', { name: r.cancelReturn }).click();
  await choose(page, c.reason, c.reasons.other);
  await page.getByRole('textbox', { name: c.note }).fill('Customer kept the parts');
  const bar = page.getByRole('region', { name: c.bar });
  await expect(bar).toContainText(/Collect Rs/);
  await save.click();

  await expect(page).toHaveURL(new RegExp(`#/sales/bills/${doc.nextNumber}$`));
  const banner = page.getByRole('status').filter({ hasText: bo.billDetails.correctionOf });
  await expect(banner).toContainText('Customer kept the parts');
  await expect(page.getByText(bo.billDetails.sheet.correctedReturnBand)).toBeVisible();
  await banner.getByRole('link', { name: doc.number }).click();
  await expect(page.getByText(bo.billDetails.status.replaced, { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: bo.billDetails.correctReturn })).toHaveCount(0);

  const [row] = await sql<{ status: string; cash_due: string; total: string }>(
    `SELECT d.status, n.cash_due::text, n.total::text FROM erp.sales_documents d
     JOIN erp.sales_documents n ON n.replaces_id = d.id
     JOIN erp.tenant_directory x ON x.tenant_id = d.tenant_id WHERE x.code = $1 AND d.number = $2`,
    [SHOP, doc.number],
  );
  expect(row).toEqual({ status: 'replaced', cash_due: String(refund), total: '0' });
});
