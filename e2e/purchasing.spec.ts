import type { Page } from '@playwright/test';
import pg from 'pg';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import { choose, menu, pick } from './backoffice';
import { expect, test } from './counter-test';
import { BACKOFFICE_PORT, OWNER, OWNER_PASSWORD, SHOP } from './fixtures';

// W1-16 plan: the owner adds a supplier, types the supplier's bill with a bill discount (Post waits until the lines
// equal the bill), posts it, returns part of it, pays by bank, and reads it all on the supplier's ledger. Back office
// only; after counter.spec, so the owner's own password is set. ENOL001 is not sold by any other flow.
// It uses the shared fixtures (./counter-test), so every flow runs in one worker with one counter profile: a file with
// other fixtures ran in a worker of its own, and the flows after it got a fresh counter (staging CI, 2026-11-06). The
// back office gets its own browser context, as in counter.spec, so the counter's profile stays as it was.

const BACKOFFICE = `http://localhost:${BACKOFFICE_PORT}`;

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

test('the owner records a supplier bill with a bill discount, returns part of it and pays by bank', async ({
  browser,
}) => {
  const office = await browser.newContext();
  const page = await office.newPage();
  await signIn(page);

  // The supplier.
  await menu(page, bo.nav.suppliers);
  await expect(page.getByText(/legacy app/i)).toHaveCount(0); // no go-live notice (D-113)
  await page.getByRole('button', { name: bo.purchasing.suppliers.add }).click();
  // Add supplier opens a dialog (owner review, 2026-11-07).
  const form = page.getByRole('dialog');
  // A new supplier's code is suggested, S and 4 digits (W2-20); this flow types its own over it.
  await expect(form.getByLabel(bo.purchasing.fields.code)).toHaveValue(/^S\d{4}$/);
  await form.getByLabel(bo.purchasing.fields.code).fill('S100');
  await form.getByLabel(bo.purchasing.fields.name).fill('Naveed Glass');
  await form.getByLabel(bo.purchasing.fields.terms).fill('30');
  await form.getByLabel(bo.purchasing.fields.labelAbbr).fill('NG');
  await form.getByRole('button', { name: new RegExp(`^${bo.purchasing.suppliers.create}`) }).click();
  await expect(page.getByRole('heading', { name: 'Naveed Glass' })).toBeVisible();

  // The bill: 10 × Rs 5,000 less Rs 1,000 on the whole bill = Rs 49,000.
  await menu(page, bo.nav.receipts);
  await page.getByRole('link', { name: bo.purchasing.receipts.add }).click();
  // W2-44 D put a Supplier filter on the list: pick only once the new receipt's form is there.
  await expect(
    page.getByRole('heading', { name: bo.purchasing.receipts.new, level: 1, exact: true }),
  ).toBeVisible();
  await pick(page, bo.purchasing.fields.supplier, 'Naveed Glass');
  await page.getByLabel(bo.purchasing.fields.billNo).fill('INV-4471');
  // W2-13 (owner, 2026-11-26): ↓ moves through the results and Enter takes the highlighted one, not the first.
  await page.getByRole('button', { name: 'Item of line 1' }).click();
  await page.getByRole('combobox', { name: 'Item of line 1' }).fill('fnbl');
  await expect(
    page.getByRole('listbox', { name: bo.purchasing.line.results }).getByRole('option'),
  ).toHaveCount(2);
  await page.getByRole('combobox', { name: 'Item of line 1' }).press('ArrowDown');
  await page.getByRole('combobox', { name: 'Item of line 1' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Item of line 1' })).toContainText('FNBL002');
  // W2-16 (owner, 2026-11-28): after a pick the cursor is back on the item, so Tab goes on to the quantity.
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Quantity of line 1')).toBeFocused();
  // The line's item for this flow, typed straight into the field reached from the keyboard (W2-16).
  await page.getByRole('button', { name: 'Item of line 1' }).focus();
  await page.keyboard.type('enol001');
  await expect(page.getByRole('combobox', { name: 'Item of line 1' })).toHaveValue('enol001');
  await expect(page.getByRole('listbox', { name: bo.purchasing.line.results })).toContainText('ENOL001');
  await page.getByRole('combobox', { name: 'Item of line 1' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Item of line 1' })).toContainText('ENOL001');
  // What the shop has of it, before this receipt (W2-74).
  const onHand = page
    .getByRole('table', { name: bo.purchasing.receipts.lines })
    .getByRole('row')
    .nth(1)
    .getByRole('cell')
    .nth(2);
  await expect(onHand).toHaveText(/^-?[\d.]+$/);
  const had = Number(await onHand.textContent());

  // A problem under the quantity leaves the line's boxes in line, and typing moves no column (W2-16).
  const boxes = ['Item of line 1', 'Quantity of line 1', 'Unit cost of line 1', 'Discount of line 1'];
  const boxOf = (name: string) =>
    name.startsWith('Item') ? page.getByRole('button', { name }) : page.getByLabel(name, { exact: true });
  await page.getByLabel('Quantity of line 1').fill('0');
  await page.getByLabel('Quantity of line 1').press('Tab');
  await expect(page.getByLabel('Quantity of line 1')).toHaveAttribute('aria-invalid', 'true');
  const tops = await Promise.all(boxes.map(async (b) => (await boxOf(b).boundingBox())!.y));
  expect(new Set(tops.map((y) => Math.round(y))).size).toBe(1);
  // Two problems on one line each stay inside their own column, wrapping there, never running into the next (W2-17).
  await page.getByLabel('Unit cost of line 1').fill('abc');
  await page.getByLabel('Unit cost of line 1').press('Tab');
  await expect(page.getByLabel('Unit cost of line 1')).toHaveAttribute('aria-invalid', 'true');
  for (const name of ['Quantity of line 1', 'Unit cost of line 1']) {
    const box = page.getByLabel(name, { exact: true });
    const id = (await box.getAttribute('aria-describedby'))!.split(' ')[0]!;
    const message = page.locator(`[id="${id}"]`);
    await expect(message).toBeVisible();
    expect(await message.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const [m, b] = [(await message.boundingBox())!, (await box.boundingBox())!];
    expect(m.x).toBeGreaterThanOrEqual(b.x - 1);
    expect(m.x + m.width).toBeLessThanOrEqual(b.x + b.width + 1);
  }
  const lefts = async () =>
    Promise.all(boxes.map(async (b) => Math.round((await boxOf(b).boundingBox())!.x)));
  const before = await lefts();
  await page.getByLabel('Unit cost of line 1').fill('5000');
  await page.getByLabel('Discount of line 1').fill('1250');
  expect(await lefts()).toEqual(before);
  await page.getByLabel('Discount of line 1').fill('');

  await page.getByLabel('Quantity of line 1').fill('10');
  await page.getByLabel(bo.purchasing.fields.billDiscount).fill('1000');
  await page.getByLabel(bo.purchasing.fields.billTotal).fill('48000');
  // The totals stay in view in the bar at the bottom of the window; Post stays clickable and, while the lines don't
  // add up to the bill, sends nothing and puts the cursor on the bill total (W2-16).
  const bar = page.getByRole('region', { name: bo.purchasing.bar });
  await expect(bar.getByRole('status')).toContainText(/-Rs\s?1,000/);
  await bar.getByRole('button', { name: bo.purchasing.post }).click();
  await expect(page.getByLabel(bo.purchasing.fields.billTotal)).toBeFocused();
  await expect(page.getByLabel(bo.purchasing.fields.billTotal)).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel(bo.purchasing.fields.billTotal).fill('49000');
  await expect(bar.getByRole('status')).toContainText(bo.purchasing.totals.matches);
  await bar.getByRole('button', { name: bo.purchasing.post }).click();
  await expect(page.getByRole('heading', { name: 'GR000001' })).toBeVisible();
  // W2-41 (D-151): once posted, the receipt is a document; on paper the document alone, without the side panels.
  const receiptDoc = page.getByRole('article', { name: 'Goods receipt GR000001' });
  await expect(receiptDoc).toContainText(bo.purchasing.doc.receiptTitle);
  await expect(receiptDoc).toContainText(bo.purchasing.doc.matches);
  await expect(receiptDoc.getByRole('table', { name: bo.purchasing.doc.receiptLines })).toContainText(
    'ENOL001',
  );
  await expect(page.getByLabel(bo.purchasing.fields.billTotal)).toHaveCount(0);
  const account = page.getByRole('region', { name: bo.purchasing.doc.account.title });
  await expect(account).toContainText(/Owed afterRs\s?49,000/);
  await expect(page.getByRole('button', { name: bo.purchasing.doc.print })).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(receiptDoc).toBeVisible();
  await expect(account).toBeHidden();
  await expect(page.getByRole('button', { name: bo.purchasing.doc.print })).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  // Rs 4,900 a can after the bill discount: the item's average and last cost.
  await expect
    .poll(() =>
      sql<{ avg: string; last: string }>(
        `SELECT k.avg_cost::text AS avg, k.last_cost::text AS last FROM erp.item_costs k
         JOIN erp.items i ON i.id = k.item_id WHERE i.code = 'ENOL001'`,
      ),
    )
    .toEqual([{ avg: '490000', last: '490000' }]);

  // W1-17: the received cans' labels, one per piece, with the supplier's abbreviation and the Code 39 barcode.
  await page.getByRole('main').getByRole('link', { name: bo.labels.makeLabels }).click();
  await expect(page.getByText('GR000001 · Naveed Glass')).toBeVisible();
  // Opened by its number, which the field shows (W2-16 point 8).
  await expect(page.getByLabel(bo.labels.receiptNumber)).toHaveValue('GR000001');
  await expect(page.getByLabel('Labels for ENOL001')).toHaveValue('10');
  const preview = page.getByRole('region', { name: bo.labels.preview });
  await expect(preview.getByRole('img', { name: 'Label ENOL001' })).toHaveCount(10);
  await expect(preview.getByRole('img', { name: 'Label ENOL001' }).first()).toContainText('NG');
  await expect(preview.locator('svg rect').first()).toBeAttached();
  await page.getByLabel('Labels for ENOL001').fill('3');
  await expect(page.getByText('3 labels')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'GR000001' })).toBeVisible();

  // Two back to the supplier, from this receipt.
  await page.getByRole('link', { name: bo.purchasing.returns.fromReceipt }).click();
  await page.getByLabel('Quantity of line 1').fill('2');
  await choose(page, bo.purchasing.fields.reason, bo.purchasing.reasons.damaged);
  await expect(page.getByText(/Supplier owes back: Rs\s?9,800/)).toBeVisible();
  await page.getByRole('button', { name: bo.purchasing.post }).click();
  await expect(page.getByRole('heading', { name: 'PR000001' })).toBeVisible();
  const returnDoc = page.getByRole('article', { name: 'Purchase return PR000001' });
  await expect(returnDoc).toContainText(bo.purchasing.doc.returnTitle);
  await expect(returnDoc.getByRole('link', { name: 'GR000001' })).toBeVisible();
  await expect(returnDoc).toContainText(/Supplier owes backRs\s?9,800/);

  // The same bill typed again, in lower case: Supplier's bill no. names the receipt that has it, and Post sends nothing
  // and goes back to it (W2-18). Nothing is saved, so the numbers below are unchanged.
  await menu(page, bo.nav.receipts);
  await page.getByRole('link', { name: bo.purchasing.receipts.add }).click();
  // W2-44 D put a Supplier filter on the list: pick only once the new receipt's form is there.
  await expect(
    page.getByRole('heading', { name: bo.purchasing.receipts.new, level: 1, exact: true }),
  ).toBeVisible();
  await pick(page, bo.purchasing.fields.supplier, 'Naveed Glass');
  const again = page.getByLabel(bo.purchasing.fields.billNo);
  await again.fill('inv-4471');
  await again.press('Tab');
  await expect(page.getByRole('main').getByRole('link', { name: 'GR000001' })).toBeVisible();
  await expect(again).toHaveAttribute('aria-invalid', 'true');
  // The 10 of GR000001 came in and 2 went back: On hand says so for the next receipt of the item (W2-74).
  await page.getByRole('button', { name: 'Item of line 1' }).click();
  await page.getByRole('combobox', { name: 'Item of line 1' }).fill('enol001');
  await page.getByRole('option', { name: /ENOL001/ }).click();
  await expect(onHand).toHaveText(String(had + 8));
  await page.getByRole('button', { name: bo.purchasing.post }).click();
  await expect(again).toBeFocused();
  await expect(page).toHaveURL(/#\/purchasing\/receipts\/new$/);

  // A payment by bank, and the ledger: 49,000 − 9,800 − 10,000 = 29,200 owed.
  await menu(page, bo.nav.suppliers);
  await page.getByRole('link', { name: 'Naveed Glass' }).click();
  await page.getByRole('button', { name: bo.purchasing.pay.action }).click();
  const pay = page.getByRole('dialog');
  await pay.getByLabel(bo.purchasing.pay.amount).fill('10000');
  await pay.getByRole('button', { name: new RegExp(`^${bo.purchasing.pay.confirm}`) }).click();
  // A toast; the one for the supplier added a moment ago may still be showing (CI, 2026-11-27).
  await expect(page.getByRole('status').filter({ hasText: 'SP000001' })).toBeVisible();
  const ledger = page.getByRole('table', { name: bo.purchasing.ledger.title });
  await expect(ledger).toContainText('GR000001');
  await expect(ledger).toContainText('PR000001');
  await expect(ledger).toContainText('SP000001');
  await expect(page.getByText(/The shop owes Rs\s?29,200/)).toBeVisible();

  // W2-51 (D-160): Rs 5,000 from the safe, never the drawer (the dialog says so). Below the safe's balance in the books
  // it asks once; Save anyway records it.
  await page.getByRole('button', { name: bo.purchasing.pay.action }).click();
  const fromSafe = page.getByRole('dialog');
  await expect(fromSafe.getByText(bo.purchasing.pay.drawerHint)).toBeVisible();
  await fromSafe.getByRole('combobox', { name: bo.purchasing.pay.bank }).click();
  await page.getByRole('option', { name: bo.purchasing.pay.safe }).click();
  await fromSafe.getByLabel(bo.purchasing.pay.amount).fill('5000');
  await fromSafe.getByRole('button', { name: new RegExp(`^${bo.purchasing.pay.confirm}`) }).click();
  // The question is a problem toast (an alert); a safe with enough in it saves at once (a status).
  await expect(
    page
      .getByRole('alert')
      .filter({ hasText: /The books show/ })
      .or(page.getByRole('status').filter({ hasText: 'SP000002' })),
  ).toBeVisible();
  const anyway = fromSafe.getByRole('button', { name: bo.accounting.new.saveAnyway });
  if (await anyway.isVisible()) await anyway.click();
  await expect(page.getByRole('status').filter({ hasText: 'SP000002' })).toBeVisible();
  await expect(ledger).toContainText('SP000002');
  await expect(page.getByText(/The shop owes Rs\s?24,200/)).toBeVisible();
  await office.close();
});

// W2-31 (D-143): one wrong line on a posted bill is amended: the books take only that line's difference, and the other
// line's stock never moves. A receipt typed against the wrong bill is cancelled, and its bill can be posted again.
// HOSE001 and BRPD003 are received by no other flow.
test('the owner amends one wrong line of a posted bill, and cancels a receipt whose bill is posted again', async ({
  browser,
}) => {
  const office = await browser.newContext();
  const page = await office.newPage();
  await signIn(page);
  const stock = async () =>
    (
      await sql<{ code: string; q: string }>(
        `SELECT i.code, b.qty::text AS q FROM erp.stock_balances b JOIN erp.items i ON i.id = b.item_id
         JOIN erp.locations l ON l.id = b.location_id
         WHERE i.code IN ('HOSE001', 'BRPD003') AND l.code = 'SHOP' ORDER BY i.code`,
      )
    ).map((r) => `${r.code} ${r.q}`);
  const movements = async (code: string) =>
    (
      await sql<{ n: string }>(
        `SELECT count(*)::text AS n FROM erp.stock_movements m JOIN erp.items i ON i.id = m.item_id
         WHERE i.code = $1`,
        [code],
      )
    )[0]!.n;
  const item = async (row: number, code: string) => {
    await page.getByRole('button', { name: `Item of line ${row}` }).click();
    await page.getByRole('combobox', { name: `Item of line ${row}` }).fill(code);
    await expect(page.getByRole('listbox', { name: bo.purchasing.line.results })).toContainText(code);
    await page.getByRole('combobox', { name: `Item of line ${row}` }).press('Enter');
    await expect(page.getByRole('button', { name: `Item of line ${row}` })).toContainText(code);
  };
  const bar = page.getByRole('region', { name: bo.purchasing.bar });
  const newReceipt = async (billNo: string) => {
    await menu(page, bo.nav.receipts);
    await page.getByRole('link', { name: bo.purchasing.receipts.add }).click();
    // W2-44 D put a Supplier filter on the list: pick only once the new receipt's form is there.
    await expect(
      page.getByRole('heading', { name: bo.purchasing.receipts.new, level: 1, exact: true }),
    ).toBeVisible();
    await pick(page, bo.purchasing.fields.supplier, 'Naveed Glass');
    await page.getByLabel(bo.purchasing.fields.billNo).fill(billNo);
  };

  // The bill: 20 m of hose at Rs 100 and 4 brake pads at Rs 2,500 = Rs 12,000.
  await newReceipt('INV-5001');
  await item(1, 'HOSE001');
  await page.getByLabel('Quantity of line 1').fill('20');
  await page.getByLabel('Unit cost of line 1').fill('100');
  await page.getByRole('button', { name: bo.purchasing.line.add }).click();
  await item(2, 'BRPD003');
  await page.getByLabel('Quantity of line 2').fill('4');
  await page.getByLabel('Unit cost of line 2').fill('2500');
  await page.getByLabel(bo.purchasing.fields.billTotal).fill('12000');
  await bar.getByRole('button', { name: bo.purchasing.post }).click();
  await expect(page.getByRole('heading', { name: 'GR000002' })).toBeVisible();
  await expect.poll(stock).toEqual(['BRPD003 4.000', 'HOSE001 20.000']);

  // The hose was 15 m, not 20: amend that line only. The date, location and payment stay the receipt's.
  await page.getByRole('button', { name: bo.purchasing.amend.amend }).click();
  await expect(page.getByRole('heading', { name: /Amending GR000002/ })).toBeVisible();
  await expect(page.getByLabel(bo.purchasing.fields.receivedOn)).toBeDisabled();
  await page.getByLabel('Quantity of line 1').fill('15');
  await page.getByLabel(bo.purchasing.fields.billTotal).fill('11500');
  // No reason: Post sends nothing and goes to it (owner answer 3).
  await bar.getByRole('button', { name: bo.purchasing.post }).click();
  await expect(page.getByLabel(bo.purchasing.amend.reason)).toBeFocused();
  await page.getByLabel(bo.purchasing.amend.reason).fill('Hose was 15 m on the bill');
  await bar.getByRole('button', { name: bo.purchasing.post }).click();
  await expect(page.getByRole('heading', { name: 'GR000002-1' })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('Amends GR000002.');
  await expect.poll(stock).toEqual(['BRPD003 4.000', 'HOSE001 15.000']);
  // Only the difference moved: the brake pads have just their receipt's movement.
  expect(await movements('BRPD003')).toBe('1');
  expect(await movements('HOSE001')).toBe('2');

  // The first version says what replaced it, and offers nothing more.
  await page.getByRole('note').getByRole('link', { name: 'GR000002' }).click();
  await expect(page.getByRole('heading', { name: 'GR000002', exact: true })).toBeVisible();
  await expect(page.getByRole('note')).toContainText(
    'Replaced by GR000002-1. Reason: Hose was 15 m on the bill',
  );
  await expect(page.getByRole('button', { name: bo.purchasing.amend.amend })).toHaveCount(0);

  // A receipt typed against the wrong bill: cancelled with a reason; its pieces go out and its bill is free again.
  await newReceipt('INV-5002');
  await item(1, 'HOSE001');
  await page.getByLabel('Quantity of line 1').fill('5');
  await page.getByLabel('Unit cost of line 1').fill('100');
  await page.getByLabel(bo.purchasing.fields.billTotal).fill('500');
  await bar.getByRole('button', { name: bo.purchasing.post }).click();
  await expect(page.getByRole('heading', { name: 'GR000003' })).toBeVisible();
  await expect.poll(stock).toEqual(['BRPD003 4.000', 'HOSE001 20.000']);
  await page.getByRole('button', { name: bo.purchasing.amend.cancel }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(bo.purchasing.amend.reason).fill('Typed on the wrong bill');
  await dialog.getByRole('button', { name: bo.purchasing.amend.cancel }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Cancelled as GR000003-1.' })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('Cancelled by GR000003-1.');
  await expect.poll(stock).toEqual(['BRPD003 4.000', 'HOSE001 15.000']);
  // W2-32: the cancellation reads as one: who and what went out, not an empty receipt.
  await page.getByRole('note').getByRole('link', { name: 'GR000003-1' }).click();
  await expect(page.getByRole('heading', { name: 'GR000003-1' })).toBeVisible();
  const out = page.getByRole('region', { name: bo.purchasing.amend.takenOut });
  await expect(out.getByRole('row', { name: /^HOSE001 / })).toContainText('5');
  await expect(page.getByRole('table', { name: bo.purchasing.receipts.lines })).toHaveCount(0);

  await newReceipt('INV-5002');
  await page.getByLabel(bo.purchasing.fields.billNo).press('Tab');
  await expect(page.getByLabel(bo.purchasing.fields.billNo)).not.toHaveAttribute('aria-invalid', 'true');
  await item(1, 'HOSE001');
  await page.getByLabel('Quantity of line 1').fill('5');
  await page.getByLabel('Unit cost of line 1').fill('100');
  await page.getByLabel(bo.purchasing.fields.billTotal).fill('500');
  await bar.getByRole('button', { name: bo.purchasing.post }).click();
  await expect(page.getByRole('heading', { name: 'GR000004' })).toBeVisible();

  // W2-33: the list shows each receipt once, as it stands now: the amended one's latest version, the cancelled one
  // marked, and neither the replaced version nor the cancellation.
  await menu(page, bo.nav.receipts);
  const list = page.getByRole('table', { name: bo.purchasing.receipts.title });
  await expect(list.getByRole('link', { name: 'GR000002-1', exact: true })).toBeVisible();
  await expect(list.getByRole('link', { name: 'GR000002', exact: true })).toHaveCount(0);
  const cancelled = list.getByRole('row', { name: /^GR000003 / });
  await expect(cancelled).toContainText(bo.purchasing.amend.cancelled);
  await expect(cancelled).not.toContainText('Reason');
  await expect(list.getByRole('link', { name: 'GR000003-1', exact: true })).toHaveCount(0);
  await office.close();
});

// W2-34 (D-144): a posted return with one wrong line is amended: the books take only that line's difference, and the
// other line's stock never moves. Then the return is cancelled, which frees its receipt to be cancelled too. HOSE001
// and BRPD003 are received by no other flow; the W2-31 flow above leaves 20 m of hose and 4 brake pads.
test('the owner amends one wrong line of a posted return, cancels it, then cancels its receipt', async ({
  browser,
}) => {
  const office = await browser.newContext();
  const page = await office.newPage();
  await signIn(page);
  const stock = async () =>
    (
      await sql<{ code: string; q: string }>(
        `SELECT i.code, b.qty::text AS q FROM erp.stock_balances b JOIN erp.items i ON i.id = b.item_id
         JOIN erp.locations l ON l.id = b.location_id
         WHERE i.code IN ('HOSE001', 'BRPD003') AND l.code = 'SHOP' ORDER BY i.code`,
      )
    ).map((r) => `${r.code} ${r.q}`);
  const movements = async (code: string) =>
    (
      await sql<{ n: string }>(
        `SELECT count(*)::text AS n FROM erp.stock_movements m JOIN erp.items i ON i.id = m.item_id
         WHERE i.code = $1`,
        [code],
      )
    )[0]!.n;
  const item = async (row: number, code: string) => {
    await page.getByRole('button', { name: `Item of line ${row}` }).click();
    await page.getByRole('combobox', { name: `Item of line ${row}` }).fill(code);
    await expect(page.getByRole('listbox', { name: bo.purchasing.line.results })).toContainText(code);
    await page.getByRole('combobox', { name: `Item of line ${row}` }).press('Enter');
    await expect(page.getByRole('button', { name: `Item of line ${row}` })).toContainText(code);
  };
  const bar = page.getByRole('region', { name: bo.purchasing.bar });

  // The bill: 10 m of hose at Rs 100 and 2 brake pads at Rs 2,500 = Rs 6,000.
  await menu(page, bo.nav.receipts);
  await page.getByRole('link', { name: bo.purchasing.receipts.add }).click();
  // W2-44 D put a Supplier filter on the list: pick only once the new receipt's form is there.
  await expect(
    page.getByRole('heading', { name: bo.purchasing.receipts.new, level: 1, exact: true }),
  ).toBeVisible();
  await pick(page, bo.purchasing.fields.supplier, 'Naveed Glass');
  await page.getByLabel(bo.purchasing.fields.billNo).fill('INV-5003');
  await item(1, 'HOSE001');
  await page.getByLabel('Quantity of line 1').fill('10');
  await page.getByLabel('Unit cost of line 1').fill('100');
  await page.getByRole('button', { name: bo.purchasing.line.add }).click();
  await item(2, 'BRPD003');
  await page.getByLabel('Quantity of line 2').fill('2');
  await page.getByLabel('Unit cost of line 2').fill('2500');
  await page.getByLabel(bo.purchasing.fields.billTotal).fill('6000');
  await bar.getByRole('button', { name: bo.purchasing.post }).click();
  await expect(page.getByRole('heading', { name: 'GR000005' })).toBeVisible();
  await expect.poll(stock).toEqual(['BRPD003 6.000', 'HOSE001 30.000']);

  // 4 m of hose and a brake pad go back.
  await page.getByRole('link', { name: bo.purchasing.returns.fromReceipt }).click();
  await page.getByLabel('Quantity of line 1').fill('4');
  await page.getByLabel('Quantity of line 2').fill('1');
  await choose(page, bo.purchasing.fields.reason, bo.purchasing.reasons.damaged);
  await bar.getByRole('button', { name: bo.purchasing.post }).click();
  await expect(page.getByRole('heading', { name: 'PR000002' })).toBeVisible();
  await expect.poll(stock).toEqual(['BRPD003 5.000', 'HOSE001 26.000']);
  const pads = await movements('BRPD003');

  // Only 2 m of hose went back: amend that line only. The date, location and receipt stay the return's.
  await page.getByRole('button', { name: bo.purchasing.amend.amend }).click();
  await expect(page.getByRole('heading', { name: /Amending PR000002/ })).toBeVisible();
  await expect(page.getByLabel(bo.purchasing.fields.returnedOn)).toBeDisabled();
  await page.getByLabel('Quantity of line 1').fill('2');
  // No reason: Post sends nothing and goes to it (owner answer 3).
  await bar.getByRole('button', { name: bo.purchasing.post }).click();
  await expect(page.getByLabel(bo.purchasing.returnAmend.reason)).toBeFocused();
  await page.getByLabel(bo.purchasing.returnAmend.reason).fill('Only 2 m went back');
  await bar.getByRole('button', { name: bo.purchasing.post }).click();
  await expect(page.getByRole('heading', { name: 'PR000002-1' })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('Amends PR000002.');
  await expect.poll(stock).toEqual(['BRPD003 5.000', 'HOSE001 28.000']);
  // Only the difference moved: the brake pads have no new movement.
  expect(await movements('BRPD003')).toBe(pads);

  // The return was a mistake after all: cancelled with a reason; everything comes back.
  await page.getByRole('button', { name: bo.purchasing.returnAmend.cancel }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(bo.purchasing.returnAmend.reason).fill('Nothing went back');
  await dialog.getByRole('button', { name: bo.purchasing.returnAmend.cancel }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Cancelled as PR000002-2.' })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('Cancelled by PR000002-2.');
  await expect.poll(stock).toEqual(['BRPD003 6.000', 'HOSE001 30.000']);
  // The cancellation reads as one: what came back, not an empty return.
  await page.getByRole('note').getByRole('link', { name: 'PR000002-2' }).click();
  await expect(page.getByRole('heading', { name: 'PR000002-2' })).toBeVisible();
  const back = page.getByRole('region', { name: bo.purchasing.returnAmend.broughtBack });
  await expect(back.getByRole('row', { name: /^HOSE001 / })).toContainText('2');
  await expect(back.getByRole('row', { name: /^BRPD003 / })).toContainText('1');

  // The returns list shows the return once, as it stands now: cancelled.
  await menu(page, bo.nav.purchaseReturns);
  const list = page.getByRole('table', { name: bo.purchasing.returns.title });
  await expect(list.getByRole('row', { name: /^PR000002-1 / })).toContainText(bo.purchasing.amend.cancelled);
  await expect(list.getByRole('link', { name: 'PR000002', exact: true })).toHaveCount(0);
  await expect(list.getByRole('link', { name: 'PR000002-2', exact: true })).toHaveCount(0);

  // With no current return left, the receipt can be cancelled.
  await menu(page, bo.nav.receipts);
  await page.getByRole('link', { name: 'GR000005', exact: true }).click();
  await page.getByRole('button', { name: bo.purchasing.amend.cancel }).click();
  const cancel = page.getByRole('dialog');
  await cancel.getByLabel(bo.purchasing.amend.reason).fill('Typed on the wrong bill');
  await cancel.getByRole('button', { name: bo.purchasing.amend.cancel }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Cancelled as GR000005-1.' })).toBeVisible();
  await expect.poll(stock).toEqual(['BRPD003 4.000', 'HOSE001 20.000']);
  await office.close();
});
