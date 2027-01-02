import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { chromium, type Page } from '@playwright/test';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import billWords from '../packages/print/src/bill/en.json' with { type: 'json' };
import { choose, menu, signInAsOwner } from './backoffice';
import { deleteHeld, expect, test } from './counter-test';
import { MANAGER, OWN_PIN, POS_PORT, SALESMAN, SHOP } from './fixtures';

// Held bills on every counter (POS-08, W2-71, D-180), on two real counters: held on one, it is on the other within 5
// seconds, opened there by somebody else, and not on the first meanwhile; parts may come off, never the last one; paid,
// it is gone from both. Without the internet a counter opens only what it held itself; only an owner deletes. The barcode
// on its pick list opens it on any counter, and says what became of it later (W2-72, D-181). Its note goes with it and
// prints on the bill, never on the pick list (W2-75, D-184).

const POS = `http://localhost:${POS_PORT}`;

const unlock = async (page: Page, fullName: string, pin: string) => {
  await page.goto(POS);
  await page.getByRole('button', { name: new RegExp(fullName) }).click();
  await page.getByLabel(pos.unlock.pin).fill(pin);
  await page.getByRole('button', { name: pos.unlock.submit }).click();
  await expect(page.getByRole('combobox')).toBeVisible();
};
const total = (page: Page) => page.getByTestId('bill-total');
const dialog = (page: Page) => page.getByRole('dialog');
const bar = (page: Page) => page.getByRole('contentinfo', { name: pos.keys.actions });
const lines = (page: Page) => page.getByRole('grid', { name: pos.keys.lines }).locator('tr[aria-selected]');
const add = async (page: Page, text: string) => {
  const box = page.getByRole('combobox');
  await box.fill(text);
  await expect(
    page.getByRole('listbox', { name: pos.search.results }).getByRole('option').first(),
  ).toBeVisible();
  await box.press('Enter');
  await expect(box).toHaveValue('');
};
const hold = async (page: Page, name: string) => {
  await page.keyboard.press('F8');
  await dialog(page).getByLabel(pos.hold.label).fill(name);
  await page.keyboard.press('Enter');
  await expect(bar(page)).toContainText(`Bill held: ${name}`);
};
/**
 * Holds it and prints its pick list: the number under the barcode, as it was on the paper. The paper is measured as wide
 * as it is, A5 landscape and A4 portrait alike: the bars at their real size, and the name clear of them. Its prices are
 * the counter's: the estimated total is what the screen says (W2-73, D-182).
 */
const holdAndPrint = async (page: Page, name: string): Promise<string> => {
  const onScreen = await total(page).innerText();
  await page.evaluate(() => {
    window.print = () => {
      const root = document.getElementById('print-root')!;
      root.style.cssText = 'display:block;width:210mm';
      const code = root.querySelector('.pick-code')!.getBoundingClientRect();
      const label = document.createRange();
      label.selectNodeContents(root.querySelector('.pick-label')!);
      const mm = (px: number) => String(Math.round((px / 96) * 25.4));
      document.body.dataset['paper'] = root.querySelector('.pick-code p')!.textContent;
      document.body.dataset['note'] = String(root.textContent.includes('Call before coming'));
      document.body.dataset['total'] = root.querySelector('.bill-totals')!.textContent;
      document.body.dataset['bars'] = mm(root.querySelector('.bill-bars svg')!.getBoundingClientRect().width);
      document.body.dataset['clear'] = String(
        [...label.getClientRects()].every((r) => r.right <= code.left && r.left >= 0),
      );
      root.style.cssText = '';
    };
  });
  await page.keyboard.press('F8');
  await dialog(page).getByLabel(pos.hold.label).fill(name);
  await dialog(page).getByRole('checkbox', { name: pos.hold.pickList }).check();
  await page.keyboard.press('Enter');
  await expect(bar(page)).toContainText(`Bill held: ${name}`);
  await expect(page.locator('body')).toHaveAttribute('data-paper', /^C\d+-P\d{6}$/);
  // 134 modules of 10 mil and the quiet zones.
  await expect(page.locator('body')).toHaveAttribute('data-bars', '39');
  await expect(page.locator('body')).toHaveAttribute('data-clear', 'true');
  await expect(page.locator('body')).toHaveAttribute('data-note', 'false');
  expect(
    (await page.locator('body').getAttribute('data-total'))!.endsWith(`${pos.pickList.total}${onScreen}`),
  ).toBe(true);
  return (await page.locator('body').getAttribute('data-paper'))!;
};
/** A scanner: its keys one after another into whatever has the keys, then Enter. */
const scan = async (page: Page, text: string) => {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
};
const row = (page: Page, name: string) => dialog(page).getByRole('option').filter({ hasText: name });

test('a bill held on one counter is opened, changed and paid on another; only an owner deletes one', async ({
  page: first,
  browser,
  channel,
}) => {
  test.setTimeout(120_000);
  const office = await browser.newContext();
  const bop = await office.newPage();
  await signInAsOwner(bop);
  await menu(bop, bo.nav.counters);
  await bop.getByRole('button', { name: bo.counters.create }).click();
  const code = (await bop.getByRole('status').locator('strong').textContent()) ?? '';
  await office.close();

  const dir = await mkdtemp(join(tmpdir(), 'erp-held-'));
  const other = await chromium.launchPersistentContext(dir, {
    ...(channel ? { channel } : {}),
    reducedMotion: 'reduce',
  });
  try {
    await other.addInitScript(() => {
      navigator.storage.persisted = () => Promise.resolve(true);
      navigator.storage.persist = () => Promise.resolve(true);
      window.print = () =>
        document.body.setAttribute(
          'data-note',
          document.querySelector('#print-root .bill-note')?.textContent ?? '',
        );
    });
    const second = await other.newPage();
    await second.goto(POS);
    await second.getByLabel(pos.setup.shopCode).fill(SHOP);
    await second.getByLabel(pos.setup.code).fill(code);
    await second.getByRole('button', { name: pos.setup.submit }).click();
    await expect(second.locator('.status-bar .online')).toBeVisible();
    await unlock(second, MANAGER.fullName, MANAGER.pin);
    await expect(second.locator('.status-bar .online')).toBeVisible();

    // Held on the first: the other shows it within 5 seconds, with who held it and where.
    await unlock(first, SALESMAN.fullName, OWN_PIN);
    await expect(first.locator('.status-bar .online')).toBeVisible();
    await add(first, 'brpd001');
    await add(first, 'fnbl001');
    await expect(total(first)).toHaveText(/Rs\s5,800/);
    const note = (page: Page) => page.getByRole('textbox', { name: pos.bill.note });
    await first.keyboard.press('Alt+n');
    await note(first).fill('Call before coming');
    const paper = await holdAndPrint(first, 'Silver Vitz');
    await expect(note(first)).toHaveValue('');
    await expect(second.getByRole('button', { name: /^Recall\s*1/ })).toBeVisible({ timeout: 5000 });
    await second.keyboard.press('Shift+F8');
    await expect(row(second, 'Silver Vitz')).toContainText(`${SALESMAN.fullName} · C01`);
    await second.keyboard.press('Escape');
    // Its pick list, scanned there, opens it at once.
    await scan(second, paper);
    await expect(total(second)).toHaveText(/Rs\s5,800/);
    await expect(bar(second)).toContainText('Held bill opened: Silver Vitz');
    await expect(second.getByRole('combobox')).toHaveValue('');
    await expect(note(second)).toHaveValue('Call before coming');

    // Open there, so not here.
    await first.keyboard.press('Shift+F8');
    await expect(row(first, 'Silver Vitz')).toContainText(`· ${MANAGER.fullName}`);
    await first.keyboard.press('Enter');
    await expect(dialog(first).getByRole('alert')).toContainText(`(${MANAGER.fullName})`);
    await expect(first.getByText(pos.bill.empty)).toBeVisible();
    // The same paper here, into the list that is open: it says where it is open too.
    await scan(first, paper);
    await expect(dialog(first)).toHaveCount(0);
    await expect(bar(first)).toContainText(`(${MANAGER.fullName})`);
    await first.keyboard.press('Shift+F8');
    await expect(row(first, 'Silver Vitz')).toBeVisible();

    // A part didn't fit: it comes off, and the last one stays.
    await second.keyboard.press('Tab');
    await second.keyboard.press('Delete');
    await expect(lines(second)).toHaveCount(1);
    await second.keyboard.press('Delete');
    await expect(bar(second)).toContainText(pos.recall.lastLine);
    await expect(lines(second)).toHaveCount(1);
    await second.keyboard.press('Escape');
    await second.keyboard.press('F9');
    await expect(dialog(second).getByLabel(pos.pay.cashReceived)).toBeFocused();
    await second.keyboard.press('Enter');
    // The bill just printed shows in the empty cart (W2-59).
    await expect(
      second.getByRole('region', { name: pos.bill.title }).getByRole('status').filter({ hasText: 'printed' }),
    ).toBeVisible();
    await expect(second.locator('body')).toHaveAttribute(
      'data-note',
      `${billWords.print.note} Call before coming`,
    );
    await expect(dialog(first)).toContainText(pos.recall.empty, { timeout: 5000 });
    await first.keyboard.press('Escape');
    // An old paper says on which bill it was paid.
    await scan(first, paper);
    await expect(bar(first)).toContainText(/billed already: C\d+-S\d{6}\./);

    // The other counter loses the internet: it sees a held bill, and opens only its own.
    await add(first, 'aflt001');
    // The longest name there is.
    const red = await holdAndPrint(first, 'Red Mehran, waits for its old gear box..');
    await expect(second.getByRole('button', { name: /^Recall\s*1/ })).toBeVisible({ timeout: 5000 });
    await other.setOffline(true);
    await expect(second.locator('.status-bar .online')).toHaveCount(0);
    await second.keyboard.press('Shift+F8');
    await expect(row(second, 'Red Mehran')).toBeVisible();
    await second.keyboard.press('Enter');
    await expect(dialog(second).getByRole('alert')).toContainText('Without the internet');
    await second.keyboard.press('Escape');
    await scan(second, red);
    await expect(bar(second)).toContainText(`can only be looked up on ${red.split('-')[0]}`);
    await add(second, 'enol001');
    // Its price is what the flows before left it at.
    const asHeld = await total(second).innerText();
    expect(asHeld).toMatch(/^Rs\s[\d,]+$/);
    await hold(second, 'Held offline');
    await second.keyboard.press('Shift+F8');
    await expect(dialog(second).getByRole('option').first()).toContainText('Held offline');
    await second.keyboard.press('Enter');
    await expect(total(second)).toHaveText(asHeld);
    // Put back as it was: Clear can't lose a held bill.
    await add(second, 'fnbl002');
    await second.keyboard.press('Alt+C');
    await expect(dialog(second)).toContainText(pos.clear.putBack.body);
    await second.keyboard.press('Enter');
    await expect(second.getByText(pos.bill.empty)).toBeVisible();
    await other.setOffline(false);

    // Back online, the first counter has it, as it was held; an owner's PIN deletes both, on every counter.
    await expect(first.getByRole('button', { name: /^Recall\s*2/ })).toBeVisible({ timeout: 15_000 });
    await first.keyboard.press('Shift+F8');
    await expect(row(first, 'Held offline')).toContainText(asHeld);
    for (const left of [1, 0]) {
      await deleteHeld(first);
      await expect(dialog(first).getByRole('option')).toHaveCount(left);
    }
    await expect(second.getByRole('button', { name: /^Recall\s*[12]/ })).toHaveCount(0, { timeout: 5000 });
  } finally {
    await other.close();
    await rm(dir, { recursive: true, force: true });
  }
});

/** What a printed page says in money: each line's last cells (its rate, what came off, its amount), then its totals. */
type Figures = { lines: string[][]; totals: string[][]; text: string };
const recordFigures = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { figures: Figures[] };
    w.figures = [];
    const say = (e: Element) => (e.textContent ?? '').replace(/\s/g, ' ').trim();
    const rows = (all: NodeListOf<Element>) => [...all].map((r) => [...r.children].map(say));
    window.print = () => {
      const root = document.getElementById('print-root')!;
      w.figures.push({
        lines: rows(root.querySelectorAll('.bill-lines tbody tr')).map((r) => r.slice(-3)),
        totals: rows(root.querySelectorAll('.bill-totals > div')),
        text: say(root),
      });
    };
  });
const figures = async (page: Page, count: number): Promise<Figures> => {
  const read = () => page.evaluate(() => (window as unknown as { figures: Figures[] }).figures);
  await expect.poll(async () => (await read()).length).toBe(count);
  return (await read())[count - 1]!;
};
/** The two papers have their lines in another order: by rack, and as sold. */
const sorted = (lines: string[][]) => [...lines].sort((a, b) => a.join().localeCompare(b.join()));

// The pick list with prices (W2-73, D-182): what the customer is shown before the fitting is what the bill says after it,
// and what the back office shows meanwhile. Without Show prices, no amount anywhere.
test('the pick list’s prices are the ones on its bill, and in the back office; unticked, it has none', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  await recordFigures(page);
  await unlock(page, SALESMAN.fullName, OWN_PIN);
  await expect(page.locator('.status-bar .online')).toBeVisible();
  await add(page, '2*brpd001');
  await add(page, 'fnbl001');
  // A lower price on the first, which is no discount (W2-79, D-188). Rs 100 off the last one, which the manager allows:
  // once approved it prints. Then Labour Charges for the fitter of the till's flow.
  const price = lines(page).first().getByRole('textbox').nth(1);
  await price.fill('4400');
  await price.press('Enter');
  const discount = lines(page).last().getByRole('textbox').nth(2);
  await discount.fill('100');
  await discount.press('Enter');
  await expect(dialog(page)).toContainText(pos.approval.below_floor);
  await dialog(page).getByRole('button', { name: MANAGER.fullName }).click();
  await dialog(page).getByLabel(pos.approval.pin, { exact: true }).fill(MANAGER.pin);
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await page.keyboard.press('Alt+B');
  const fitter = dialog(page).getByRole('option', { name: /^Akram · F\d+$/ });
  await expect(fitter).toBeAttached();
  await dialog(page)
    .getByLabel(pos.labour.fitter)
    .selectOption({ label: (await fitter.textContent())! });
  await dialog(page).getByLabel(pos.labour.charge).fill('1500');
  await dialog(page).getByRole('button', { name: pos.labour.add }).click();
  await expect(lines(page)).toHaveCount(3);
  const onScreen = (await total(page).innerText()).replace(/\s/g, ' ');

  const holdWithList = async () => {
    await page.keyboard.press('F8');
    await dialog(page).getByLabel(pos.hold.label).fill('Green Cultus');
    await dialog(page).getByLabel(pos.hold.label).press('Tab');
    await page.keyboard.press('Space');
    const prices = dialog(page).getByRole('checkbox', { name: pos.hold.showPrices });
    await expect(prices).toBeChecked();
    await page.keyboard.press('Tab');
    await expect(prices).toBeFocused();
    return prices;
  };
  await holdWithList();
  await page.keyboard.press('Enter');
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
  const paper = await figures(page, 1);
  expect(paper.lines).toHaveLength(3);
  expect(paper.lines).toContainEqual(['Rs 4,400', '', 'Rs 8,800']);
  expect(paper.lines.map((l) => l[1])).toContain('Rs 100');
  expect(paper.lines.at(-1)).toEqual(['', '', 'Rs 1,500']);
  expect(paper.totals).toEqual([
    [billWords.print.subtotal, onScreen],
    [pos.pickList.total, onScreen],
  ]);
  expect(paper.text.split(pos.pickList.notABill)).toHaveLength(3);
  expect(paper.text).not.toMatch(/-S\d{6}/);

  // Printed again from the recall list, the same.
  await page.keyboard.press('Shift+F8');
  await expect(row(page, 'Green Cultus')).toBeVisible();
  await page.keyboard.press('Alt+K');
  expect({ ...(await figures(page, 2)), text: '' }).toEqual({ ...paper, text: '' });
  await page.keyboard.press('Enter');
  await expect(lines(page)).toHaveCount(3);

  // For a shopkeeper who should not see them.
  const prices = await holdWithList();
  await page.keyboard.press('Space');
  await expect(prices).not.toBeChecked();
  await page.keyboard.press('Enter');
  await expect(page.getByText(pos.bill.empty)).toBeVisible();
  const plain = await figures(page, 3);
  expect(plain.lines).toHaveLength(2);
  expect(plain.totals).toEqual([]);
  expect(plain.text).not.toMatch(/Rs|\d,\d{3}/);
  await expect(page.getByText('0 pending', { exact: true })).toBeVisible({ timeout: 5000 });

  const office = await browser.newContext();
  try {
    // The office has the same figures, whatever the paper showed.
    const bop = await office.newPage();
    await signInAsOwner(bop);
    await menu(bop, bo.nav.heldBills);
    const w = bo.heldBills;
    await bop
      .getByRole('table', { name: bo.nav.heldBills })
      .getByRole('link', { name: 'Green Cultus' })
      .click();
    const sheet = bop.getByRole('article');
    await expect(sheet).toContainText(w.sheet.estimated);
    const say = (s: string) => s.replace(/\s/g, ' ').trim();
    const rows = await sheet
      .locator('tbody tr')
      .evaluateAll((all) => all.map((r) => [...r.children].slice(-3).map((c) => c.textContent ?? '')));
    expect(sorted(rows.map((r) => r.map(say)))).toEqual(sorted(paper.lines.slice(0, 2)));
    expect(say(await sheet.innerText())).toContain(`${w.sheet.estimated} ${onScreen}`);

    // Paid: the bill has the figures the customer was shown.
    await page.keyboard.press('Shift+F8');
    await expect(row(page, 'Green Cultus')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(lines(page)).toHaveCount(3);
    await page.keyboard.press('F9');
    await expect(dialog(page).getByLabel(pos.pay.cashReceived)).toBeFocused();
    await page.keyboard.press('Enter');
    const bill = await figures(page, 4);
    expect(bill.text).toMatch(/-S\d{6}/);
    expect(sorted(bill.lines)).toEqual(sorted(paper.lines));
    expect(bill.totals.slice(0, 2)).toEqual([
      [billWords.print.subtotal, onScreen],
      [billWords.print.total, onScreen],
    ]);

    // The office's sheet is over: a total, no estimate. It changes on Refresh only, once the bill has reached the server.
    await expect(async () => {
      await bop.getByRole('button', { name: w.refresh }).click();
      await expect(sheet).toContainText(w.sheet.billedAs, { timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    await expect(sheet).not.toContainText(w.sheet.estimated);
  } finally {
    await office.close();
  }
});

test('the back office lists what is held, billed and deleted; an owner deletes one there and the counter drops it', async ({
  page: counter,
  browser,
}) => {
  await unlock(counter, SALESMAN.fullName, OWN_PIN);
  await expect(counter.locator('.status-bar .online')).toBeVisible();
  const office = await browser.newContext();
  try {
    const page = await office.newPage();
    await signInAsOwner(page);
    await menu(page, bo.nav.heldBills);
    const w = bo.heldBills;
    const table = page.getByRole('table', { name: bo.nav.heldBills });
    await expect(page.getByText(w.none.held)).toBeVisible();

    // Held on the counter now: the list shows it once it is asked to.
    await add(counter, 'brpd001');
    await hold(counter, 'Grey City');
    await expect(counter.getByText('0 pending', { exact: true })).toBeVisible({ timeout: 5000 });
    await expect(page.getByText(w.none.held)).toBeVisible();
    await page.getByRole('button', { name: w.refresh }).click();
    const waits = table.getByRole('row', { name: /Grey City/ });
    await expect(waits).toContainText(`${SALESMAN.fullName} · C01`);
    await expect(waits).toContainText('Waiting 0 min');

    // What the other flow sold and deleted, with what came off and where.
    await choose(page, w.filter.status, w.views.billed);
    const sold = table.getByRole('row', { name: /Silver Vitz/ });
    await expect(sold).toContainText('1 part');
    await expect(sold).toContainText(/Rs\s5,800/);
    // Its bill names both: the sale counts for who held it (part D).
    await sold.getByRole('link', { name: /^C\d+-S/ }).click();
    await expect(page.getByRole('article')).toContainText(
      `Held by ${SALESMAN.fullName} · billed by ${MANAGER.fullName}`,
    );
    await page.getByRole('link', { name: `Held by ${SALESMAN.fullName}` }).click();
    const story = page.getByRole('region', { name: w.sheet.history });
    await expect(story).toContainText('1 part taken off');
    await expect(story).toContainText(MANAGER.fullName);
    await menu(page, bo.nav.heldBills);
    await choose(page, w.filter.status, w.views.deleted);
    await expect(table.getByRole('row', { name: /Red Mehran/ })).toContainText('· C01');
    await expect(table.getByRole('row', { name: /Held offline/ })).toBeVisible();

    // An owner's delete here takes it off the counter within seconds.
    await choose(page, w.filter.status, w.views.held);
    await table.getByRole('button', { name: 'Delete Grey City' }).click();
    const ask = page.getByRole('dialog', { name: w.delete.title });
    await ask.getByRole('button', { name: w.delete.action }).click();
    await expect(ask.getByText(w.delete.reasonRequired)).toBeVisible();
    await choose(ask, w.delete.reason, w.reasons.held_by_mistake);
    await ask.getByRole('button', { name: w.delete.action }).click();
    await expect(page.getByText(w.none.held)).toBeVisible();
    await expect(counter.getByRole('button', { name: /^Recall\s*1/ })).toHaveCount(0, { timeout: 5000 });
  } finally {
    await office.close();
  }
});
