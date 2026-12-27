import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SaleCorrectionView } from '@erp/contracts';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import pg from 'pg';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { choose, menu, signInAsOwner as signIn } from './backoffice';
import { expect, test } from './counter-test';
import { BACKOFFICE_PORT, CASHIER, OWN_PIN, POS_PORT, SALESMAN, SHOP } from './fixtures';

// W2-50 part B (D-159): the owner corrects a counter's cash bill in the back office. Named z- to run last: it needs a
// bill the cash desk has settled (till.spec), and the new version it makes changes the day's figures, which no
// earlier flow then sees. Bill details offers Correct this bill; the page opens as the bill is; one more piece of the
// first line, paid in cash, makes the desk collect the difference; the new version opens with its banner, and the old
// one is Not current. Part C: a second cash desk collects the difference under its salesman, tagged Correction, and
// prints the corrected bill; the counter's Return (F3) on the old number opens the current version.

const BACKOFFICE = `http://localhost:${BACKOFFICE_PORT}`;
const POS = `http://localhost:${POS_PORT}`;

test.describe.configure({ mode: 'serial' });

/** The bill corrected by the first flow, and its new version. */
let corrected: { old: string; next: string; difference: number } | null = null;
let deskDir = '';
let desk: BrowserContext | undefined;

test.afterAll(async () => {
  await desk?.close();
  if (deskDir) await rm(deskDir, { recursive: true, force: true });
});

const unlock = async (page: Page, fullName: string, pin: string) => {
  await page.getByRole('button', { name: new RegExp(fullName) }).click();
  await page.getByLabel(pos.unlock.pin).fill(pin);
  await page.getByRole('button', { name: pos.unlock.submit }).click();
};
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
  // As on goods receipt (W2-52): the button is always there to press; pressed unchanged, it says so and sends nothing.
  await save.click();
  await expect(page.getByText(c.blockers.unchanged)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#/sales/bills/${bill.number}/correct$`));
  // W2-53: how the bill was sold, in one line under the heading.
  await expect(page.getByRole('list', { name: c.asSold })).toContainText(/Counter /);
  // Add a line adds an empty line with the cursor in its item; left empty, it isn't saved (as on goods receipt).
  await page.getByRole('button', { name: c.addLine }).click();
  await expect(page.getByRole('button', { name: `Item of line ${bill.lines.length + 1}` })).toBeFocused();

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
  corrected = { old: bill.number, next: bill.nextNumber, difference: first.unitPrice };
});

test('a cash desk collects the difference, tagged Correction, and prints the corrected bill', async ({
  page,
  channel,
}) => {
  expect(corrected, 'the first flow corrected a bill').not.toBeNull();
  const { old, next, difference } = corrected!;
  // A second desk of the branch (the till flow's has closed): the owner makes its code.
  await signIn(page);
  await menu(page, bo.nav.counters);
  await page.getByRole('combobox', { name: bo.counters.kind }).click();
  await page.getByRole('option', { name: bo.counters.kinds.cash_desk }).click();
  await page.getByRole('button', { name: bo.counters.create }).click();
  const code = (await page.getByRole('status').locator('strong').textContent()) ?? '';
  expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  deskDir = await mkdtemp(join(tmpdir(), 'erp-e2e-desk-'));
  desk = await chromium.launchPersistentContext(deskDir, {
    ...(channel ? { channel } : {}),
    reducedMotion: 'reduce',
  });
  await desk.addInitScript(() => {
    navigator.storage.persisted = () => Promise.resolve(true);
    navigator.storage.persist = () => Promise.resolve(true);
    window.print = () => {
      const w = window as unknown as { prints?: number };
      w.prints = (w.prints ?? 0) + 1;
    };
  });
  const till = await desk.newPage();
  await till.goto(POS);
  await till.getByLabel(pos.setup.shopCode).fill(SHOP);
  await till.getByLabel(pos.setup.code).fill(code);
  await till.getByRole('button', { name: pos.setup.submit }).click();
  await unlock(till, CASHIER.fullName, CASHIER.pin);
  await expect(till.getByText(pos.desk.noSession)).toBeVisible();
  await till.keyboard.press('Alt+O');
  await till.getByRole('dialog').getByLabel(pos.desk.open.label).fill('5000');
  await till.getByRole('dialog').getByRole('button', { name: pos.desk.open.action }).click();

  const queue = till.getByRole('region', { name: pos.desk.queue });
  const row = queue.getByRole('option', { name: new RegExp(next) });
  await expect(row).toContainText(pos.desk.tag.corrected);
  const prints = () => till.evaluate(() => (window as unknown as { prints?: number }).prints ?? 0);
  const before = await prints();
  await row.click();
  await expect(till.getByRole('region', { name: pos.desk.hand })).toContainText(`corrects ${old}`);
  await till.getByRole('textbox', { name: pos.desk.scan }).press('Enter');
  const notice = till
    .getByRole('status')
    .filter({ hasText: new RegExp(`for ${next}`) })
    .last();
  await expect(notice).toHaveText(new RegExp(`Received Rs\\s?[\\d,]+ for ${next}`));
  // The corrected bill printed (the desk's handover prints nothing else).
  await expect.poll(prints).toBe(before + 1);
  await expect(queue.getByText(next)).toBeHidden();
  // The desk pushes the handover after writing and printing it: wait for the server to have it.
  const settled = async () =>
    (
      await sql<{ status: string; amount: string }>(
        `SELECT d.handover_status AS status, h.amount::text AS amount FROM erp.sales_documents d
         JOIN erp.cash_handovers h ON h.sales_document_id = d.id AND h.duplicate_of_id IS NULL
         JOIN erp.tenant_directory x ON x.tenant_id = d.tenant_id WHERE x.code = $1 AND d.number = $2`,
        [SHOP, next],
      )
    )[0] ?? null;
  await expect.poll(settled).toEqual({ status: 'received', amount: String(difference) });
});

test("the counter's Return on the old number opens the current version, saying so", async ({ page }) => {
  expect(corrected, 'the first flow corrected a bill').not.toBeNull();
  const { old, next } = corrected!;
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await page.goto(POS);
  await unlock(page, SALESMAN.fullName, OWN_PIN);
  await expect(page.getByRole('combobox')).toBeVisible();
  // An earlier flow may have left lines on the bill: F3 then asks to hold it first.
  if ((await page.getByRole('grid', { name: pos.keys.lines }).locator('tr[aria-selected]').count()) > 0) {
    await page.keyboard.press('Alt+C');
    await page.getByRole('dialog').getByRole('button', { name: pos.clear.action }).click();
  }
  // The counter pulls the correction (its bills carry what they replace, schema 20) within a pull or two.
  await expect(async () => {
    await page.keyboard.press('Escape');
    await page.keyboard.press('F3');
    const find = page.getByRole('dialog');
    await find.getByLabel(pos.return.search).fill(old);
    await expect(find.getByRole('option', { name: new RegExp(next) })).toContainText(
      `${old} was corrected: this is its current version`,
      { timeout: 3_000 },
    );
  }).toPass({ timeout: 30_000 });
});
