import type { Page } from '@playwright/test';
import pg from 'pg';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { signInAsOwner as signIn } from './backoffice';
import { expect, test } from './counter-test';
import { BACKOFFICE_PORT, OWN_PIN, OWNER, POS_PORT, SALESMAN } from './fixtures';

// W2-74 part B (D-183): Print on Bill details prints the counter's own bill. One of each kind of bill the counter has
// made is printed on the counter and in the back office: the two pages are the same but for the REPRINT line. Named z-
// to run late, once the earlier flows have made returns, an exchange, Labour Charges and corrected bills.

const BACKOFFICE = `http://localhost:${BACKOFFICE_PORT}`;
const POS = `http://localhost:${POS_PORT}`;
const REPRINT = /<p class="bill-reprint"[^>]*>([^<]*)<\/p>/;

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

/** Keeps the page each print would put on paper, in place of the browser's print dialog. */
const recordPrints = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { papers: string[] };
    w.papers = [];
    window.print = () => void w.papers.push(document.querySelector('body > div .bill-page')?.outerHTML ?? '');
  });
const papers = (page: Page) => page.evaluate(() => (window as unknown as { papers: string[] }).papers);

test('the back office prints the bill the counter prints', async ({ page, browser }) => {
  test.setTimeout(180_000);
  // One of each: sale, return or exchange; voided or not; with a discount; with Labour Charges; corrected; with a note.
  const bills = await sql<{
    id: string;
    number: string;
    kind: string;
    labour: boolean;
    corrected: boolean;
    noted: boolean;
  }>(
    `SELECT DISTINCT ON (kind, status, off, labour, corrected, noted) id, number, kind, labour, corrected, noted FROM (
       SELECT d.id, d.number, d.kind, d.status, d.received_at, d.replaces_id IS NOT NULL AS corrected,
         d.note IS NOT NULL AS noted,
         d.bill_discount > 0 OR EXISTS (SELECT 1 FROM erp.sales_lines l
           WHERE l.document_id = d.id AND l.line_discount > 0) AS off,
         EXISTS (SELECT 1 FROM erp.sales_labour_lines l WHERE l.document_id = d.id) AS labour
       FROM erp.sales_documents d JOIN erp.devices v ON v.id = d.device_id
       WHERE v.code = 'C01' AND d.status IN ('finalized', 'voided')) b
     ORDER BY kind, status, off, labour, corrected, noted, received_at`,
  );
  expect(new Set(bills.map((b) => b.kind))).toEqual(new Set(['sale', 'return', 'exchange']));
  expect(bills.some((b) => b.labour)).toBe(true);
  expect(bills.some((b) => b.corrected)).toBe(true);
  // The note on it, as made and as corrected (W2-75).
  expect(new Set(bills.filter((b) => b.noted).map((b) => b.corrected))).toEqual(new Set([false, true]));

  await recordPrints(page);
  await page.goto(POS);
  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  await page.getByLabel(pos.unlock.pin).fill(OWN_PIN);
  await page.getByRole('button', { name: pos.unlock.submit }).click();
  await expect(page.getByRole('combobox')).toBeVisible();

  const office = await browser.newContext();
  const desk = await office.newPage();
  await recordPrints(desk);
  await signIn(desk);

  for (const [i, bill] of bills.entries()) {
    await page.keyboard.press('Alt+P');
    const find = page.getByRole('dialog', { name: pos.findBill.title });
    await find.getByLabel(pos.findBill.search).fill(bill.number);
    await expect(find.getByRole('option')).toHaveCount(1);
    await find.getByLabel(pos.findBill.search).press('Enter');
    await expect(page.getByTestId('bill-sheet')).toHaveAccessibleName(bill.number);
    await page.keyboard.press('p');
    await expect.poll(async () => (await papers(page)).length).toBe(i + 1);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    await desk.goto(`${BACKOFFICE}/#/sales/bills/${bill.number}`);
    await expect(desk.getByRole('heading', { level: 1 })).toContainText(bill.number);
    // The button for one, Ctrl+P for the next.
    const print = desk.getByRole('button', { name: bo.billDetails.print, exact: true });
    await expect(print).toBeEnabled();
    if (i % 2 === 0) await print.click();
    else await desk.keyboard.press('Control+p');
    await expect.poll(async () => (await papers(desk)).length).toBe(i + 1);

    const counter = (await papers(page))[i]!;
    const backOffice = (await papers(desk))[i]!;
    expect(counter).toMatch(REPRINT);
    expect(REPRINT.exec(backOffice)?.[1]).toMatch(
      new RegExp(`^REPRINT · .+ · ${OWNER.fullName} · printed in the back office$`),
    );
    // Soft: a run says every kind of bill that differs, not only the first.
    expect.soft(backOffice.replace(REPRINT, ''), bill.number).toBe(counter.replace(REPRINT, ''));
    // Logged as the counter's copies are, with no counter on it.
    const logged = await sql(
      `SELECT 1 FROM erp.audit_log WHERE action = 'bill.reprinted' AND entity_id = $1 AND device_id IS NULL`,
      [bill.id],
    );
    expect(logged).toHaveLength(1);
  }
  await office.close();
});
