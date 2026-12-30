import type { Page } from '@playwright/test';
import pg from 'pg';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { chooseDates, chooseValue, dayFirst, menu, report } from './backoffice';
import { expect, test } from './counter-test';
import {
  BACKOFFICE_PORT,
  MANAGER,
  OWN_PIN,
  OWNER,
  OWNER_PASSWORD,
  POS_PORT,
  SALESMAN,
  SHOP,
} from './fixtures';

// W1-20 plan (D-110): a manager sends the counter's diagnostics after their PIN; the owner finds a counter bill in the
// sales register, opens its details (W2-10) and finds it again under Sales → Bills (W2-11), traces it from the counter to the server, reviews an exception on it, and sees the diagnostics on
// the counter's page. Runs after counter.spec, whose counter, people and bills it uses.

const BACKOFFICE = `http://localhost:${BACKOFFICE_PORT}`;
const POS = `http://localhost:${POS_PORT}`;
const r = bo.reports;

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

test('a manager sends the counter’s diagnostics after their PIN', async ({ page }) => {
  await page.goto(POS);
  await expect(page.getByRole('button', { name: new RegExp(SALESMAN.fullName) })).toBeVisible();
  await page.keyboard.press('Alt+S');
  await page.getByRole('button', { name: pos.health.diagnostics.send }).click();
  await page.getByRole('button', { name: new RegExp(MANAGER.fullName) }).click();
  await page.getByLabel(pos.approval.pin).fill(MANAGER.pin);
  await page.getByRole('button', { name: pos.health.diagnostics.go, exact: true }).click();
  await expect(page.getByText(pos.health.diagnostics.sent)).toBeVisible();
  await expect
    .poll(async () => (await sql('SELECT 1 FROM erp.device_diagnostics')).length)
    .toBeGreaterThanOrEqual(1);
});

test('the owner finds a counter bill in the register, traces it, reviews an exception and sees the diagnostics', async ({
  browser,
}) => {
  const [bill] = await sql<{ id: string; number: string; day: string; device_id: string }>(
    `SELECT id, number, business_date::text AS day, device_id FROM erp.sales_documents
     WHERE kind = 'sale' AND status = 'finalized' ORDER BY received_at LIMIT 1`,
  );
  expect(bill, 'counter.spec sold a bill').toBeDefined();
  const office = await browser.newContext();
  const page = await office.newPage();
  await signIn(page);

  // The sales register on the bill's day lists it.
  await report(page, bo.nav.salesRegister);
  await chooseDates(page, dayFirst(bill!.day), dayFirst(bill!.day));
  await expect(page.getByRole('table', { name: r.register.list })).toContainText(bill!.number);

  // Its number opens the bill's details (W2-10, D-125), drawn as the printed bill (W2-40, D-150): its lines as
  // stored, Print, and the way to its trace.
  await page.getByRole('table', { name: r.register.list }).getByRole('link', { name: bill!.number }).click();
  const [lines] = await sql<{ n: number }>(
    'SELECT count(*)::int AS n FROM erp.sales_lines WHERE document_id = $1 AND deleted_at IS NULL',
    [bill!.id],
  );
  await expect(page.getByRole('table', { name: bo.billDetails.sheet.lines }).getByRole('row')).toHaveCount(
    lines!.n + 1,
  );
  await page.evaluate(() => {
    const w = window as unknown as { printed: number };
    w.printed = 0;
    window.print = () => {
      w.printed += 1;
    };
  });
  await page.getByRole('button', { name: bo.billDetails.print, exact: true }).click();
  // The copy is logged first, then printed (W2-74).
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
  await page.getByRole('link', { name: bo.billDetails.trace }).click();
  await expect(page.getByText(/^Made on /)).toBeVisible();

  // Sales → Bills on the bill's day lists it; its row opens it, and the page goes back to Bills (W2-11, D-126).
  await menu(page, bo.nav.bills);
  await chooseDates(page, dayFirst(bill!.day), dayFirst(bill!.day));
  // One filter row (W2-42, D-152): a set filter is marked and Clear filters clears it; the figures sit in the list's
  // totals row, with no Salesman filter on Bills.
  const bills = page.getByRole('table', { name: bo.nav.bills });
  await expect(page.getByRole('combobox', { name: bo.salesDocuments.filter.salesmanId })).toHaveCount(0);
  await chooseValue(page, bo.salesDocuments.filter.status, 'finalized');
  await expect(
    page.locator('[data-set]').getByRole('combobox', { name: bo.salesDocuments.filter.status }),
  ).toBeVisible();
  await page.getByRole('button', { name: r.frame.clear }).click();
  await expect(page.getByRole('button', { name: r.frame.clear })).toHaveCount(0);
  await expect(bills.getByLabel(r.frame.figures)).toContainText(bo.salesDocuments.figures.total);
  await bills.getByRole('link', { name: bill!.number }).click();
  await expect(page.getByRole('table', { name: bo.billDetails.sheet.lines })).toBeVisible();
  await page
    .getByRole('main')
    .getByRole('link', { name: `← ${bo.nav.bills}` })
    .click();
  await expect(page.getByRole('table', { name: bo.nav.bills })).toContainText(bill!.number);
  // Sales → Returns opens on today.
  await menu(page, bo.nav.returns);
  await expect(page.getByRole('heading', { name: bo.nav.returns, level: 1 })).toBeVisible();

  // Its trace: made on the counter, accepted by the server, posted.
  await report(page, bo.nav.trace);
  await page.getByLabel(bo.support.trace.number).fill(bill!.number);
  await page.getByRole('button', { name: bo.support.trace.find }).click();
  await expect(page.getByText(/^Made on /)).toBeVisible();
  await expect(page.getByText(/^Reached the server/)).toBeVisible();

  // An exception on it, reviewed with a note: audited, and no longer open.
  const [e] = await sql<{ id: string }>(
    `INSERT INTO erp.exceptions (tenant_id, kind, severity, document_type, document_id, device_id, business_date,
       details, created_at, updated_at)
     SELECT tenant_id, 'clock_skew', 'high', 'sale', id, device_id, business_date, '{"skewMs": 400000}', now(), now()
     FROM erp.sales_documents WHERE id = $1 RETURNING id`,
    [bill!.id],
  );
  await report(page, bo.nav.exceptions);
  await chooseDates(page, dayFirst(bill!.day), dayFirst(bill!.day));
  const row = page.getByRole('row', { name: new RegExp(r.exc.kinds.clock_skew) });
  await row.getByRole('button', { name: r.exc.review }).click();
  await page.getByRole('dialog').getByLabel(r.exc.note).fill('PC clock fixed');
  await page.getByRole('dialog').getByRole('button', { name: r.exc.save }).click();
  await expect
    .poll(
      async () =>
        (await sql<{ status: string }>('SELECT status FROM erp.exceptions WHERE id = $1', [e!.id]))[0]!
          .status,
    )
    .toBe('reviewed');
  await expect(page.getByRole('row', { name: new RegExp(r.exc.kinds.clock_skew) })).toHaveCount(0);

  // The diagnostics the manager sent, on the counter's page.
  await menu(page, bo.nav.counters);
  const [device] = await sql<{ code: string }>('SELECT code FROM erp.devices WHERE id = $1', [
    bill!.device_id,
  ]);
  await page
    .getByRole('row', { name: new RegExp(device!.code) })
    .getByRole('button', { name: bo.counters.diagnostics.show })
    .click();
  await expect(page.getByRole('table', { name: bo.counters.diagnostics.title })).toContainText(
    MANAGER.fullName,
  );
  await office.close();
});

// W2-74 part B (D-183): Print on Bill details prints the counter's own bill. Each kind of bill the counter made so far is
// printed on the counter and in the back office: the two pages are the same but for the REPRINT line.
test('the back office prints the bill the counter prints', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const recordPrints = (p: Page) =>
    p.addInitScript(() => {
      const w = window as unknown as { papers: string[] };
      w.papers = [];
      window.print = () =>
        void w.papers.push(document.querySelector('body > div .bill-page')?.outerHTML ?? '');
    });
  const papers = (p: Page) => p.evaluate(() => (window as unknown as { papers: string[] }).papers);
  const REPRINT = /<p class="bill-reprint"[^>]*>([^<]*)<\/p>/;

  // One of each: a plain sale, one with a discount, a return, an exchange, a voided bill.
  const bills = await sql<{ id: string; number: string; kind: string }>(
    `SELECT DISTINCT ON (d.kind, d.status, off) d.id, d.number, d.kind,
       d.bill_discount > 0 OR EXISTS (SELECT 1 FROM erp.sales_lines l
         WHERE l.document_id = d.id AND l.line_discount > 0) AS off
     FROM erp.sales_documents d JOIN erp.devices v ON v.id = d.device_id
     WHERE v.code = 'C01' AND d.status IN ('finalized', 'voided') AND d.replaces_id IS NULL
     ORDER BY d.kind, d.status, off, d.received_at`,
  );
  expect(new Set(bills.map((b) => b.kind))).toEqual(new Set(['sale', 'return', 'exchange']));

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
    await expect(page.getByTestId('bill-sheet')).toContainText(bill.number);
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
    expect(backOffice.replace(REPRINT, ''), bill.number).toBe(counter.replace(REPRINT, ''));
    // Logged as the counter's copies are, with no counter on it.
    const logged = await sql(
      `SELECT 1 FROM erp.audit_log WHERE action = 'bill.reprinted' AND entity_id = $1 AND device_id IS NULL`,
      [bill.id],
    );
    expect(logged).toHaveLength(1);
  }
  await office.close();
});
