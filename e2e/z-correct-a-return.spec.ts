import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ReturnCorrectionView } from '@erp/contracts';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import pg from 'pg';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { choose, menu, signInAsOwner as signIn } from './backoffice';
import { expect, test } from './counter-test';
import { BACKOFFICE_PORT, CASHIER, OWN_PIN, POS_PORT, SALESMAN, SHOP } from './fixtures';

// W2-54 part B (D-164): the owner corrects a return the cash desk has paid out, in the back office. Named z- to run
// after z-correct-a-bill: it needs a return refunded at the desk (till.spec), and the version it makes changes the
// day's figures. Bill details offers Correct this return; the page opens as the return is, with the bill's lines;
// Cancel this return takes everything back, and the bar says the desk collects the refund; the new version opens
// with its banner and band, and the old one is Not current with no Correct. Part C: a cash desk collects the refund
// back, tagged Correction, and prints the corrected return; the counter's Return of the bill can take those pieces
// again.

const BACKOFFICE = `http://localhost:${BACKOFFICE_PORT}`;
const POS = `http://localhost:${POS_PORT}`;

test.describe.configure({ mode: 'serial' });

/** The return cancelled by the first flow: its numbers, the refund to collect back, and a line it had returned. */
let cancelled: {
  old: string;
  next: string;
  refund: number;
  bill: string;
  line: { lineNo: number; name: string; sold: number; before: number };
} | null = null;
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
/** A quantity in thousandths as the counter writes it: 1000 → "1", 1500 → "1.5". */
const pieces = (q: number) => String(q / 1000);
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
  const back = doc.returned.find((x) => x.originalLineNo !== null)!;
  const line = doc.originalLines.find((l) => l.lineNo === back.originalLineNo)!;
  cancelled = {
    old: doc.number,
    next: doc.nextNumber,
    refund,
    bill: doc.original!.number,
    line: { lineNo: line.lineNo, name: line.name, sold: line.qty, before: line.returnedBefore.qty },
  };
});

test('a cash desk collects the refund back, tagged Correction, and prints the corrected return', async ({
  page,
  channel,
}) => {
  expect(cancelled, 'the first flow cancelled a return').not.toBeNull();
  const { old, next, refund } = cancelled!;
  // Another desk of the branch: the owner makes its code.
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
      const w = window as unknown as { prints?: number; printed?: string[] };
      w.prints = (w.prints ?? 0) + 1;
      w.printed = [...(w.printed ?? []), document.getElementById('print-root')?.innerText ?? ''];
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
  // The corrected return printed, in a return's words.
  await expect.poll(prints).toBe(before + 1);
  const printed = await till.evaluate(
    () => (window as unknown as { printed?: string[] }).printed?.at(-1) ?? '',
  );
  expect(printed).toContain(`CORRECTED RETURN · replaces ${old}`);
  await expect(queue.getByText(next)).toBeHidden();
  const settled = async () =>
    (
      await sql<{ status: string; amount: string }>(
        `SELECT d.handover_status AS status, h.amount::text AS amount FROM erp.sales_documents d
         JOIN erp.cash_handovers h ON h.sales_document_id = d.id AND h.duplicate_of_id IS NULL
         JOIN erp.tenant_directory x ON x.tenant_id = d.tenant_id WHERE x.code = $1 AND d.number = $2`,
        [SHOP, next],
      )
    )[0] ?? null;
  await expect.poll(settled).toEqual({ status: 'received', amount: String(refund) });
});

test("the counter's Return of the bill can take the cancelled return's pieces again", async ({ page }) => {
  expect(cancelled, 'the first flow cancelled a return').not.toBeNull();
  const { bill, line } = cancelled!;
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  await page.goto(POS);
  await unlock(page, SALESMAN.fullName, OWN_PIN);
  await expect(page.getByRole('combobox')).toBeVisible();
  if ((await page.getByRole('grid', { name: pos.keys.lines }).locator('tr[aria-selected]').count()) > 0) {
    await page.keyboard.press('Alt+C');
    await page.getByRole('dialog').getByRole('button', { name: pos.clear.action }).click();
  }
  // Counted from the return's current version once the counter pulls the correction.
  const facts =
    line.before === 0
      ? `of ${pieces(line.sold)}`
      : line.before === line.sold
        ? pos.return.gone
        : `${pieces(line.before)} back already`;
  await expect(async () => {
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.keyboard.press('F3');
    const find = page.getByRole('dialog');
    await find.getByLabel(pos.return.search).fill(bill);
    await expect(find.getByRole('option', { name: new RegExp(bill) }).first()).toBeVisible({
      timeout: 3_000,
    });
    await find.getByLabel(pos.return.search).press('Enter');
    const marks = page.getByRole('dialog', { name: `Return from ${bill}` });
    const row = marks
      .getByTestId('return-line')
      .filter({ hasText: line.name })
      .filter({ hasText: `sold ${pieces(line.sold)} at` });
    await expect(row.first()).toContainText(facts, { timeout: 3_000 });
    if (line.before === 0) await expect(row.first()).not.toContainText('back already');
  }).toPass({ timeout: 30_000 });
});
