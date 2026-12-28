import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { chromium, type Locator, type Page } from '@playwright/test';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { menu, signInAsOwner } from './backoffice';
import { expect, test } from './counter-test';
import { readableInDark } from './dark';
import { CASHIER, POS_PORT, SHOP } from './fixtures';

// W2-66 (D-174): the cash desk's look, pixel for pixel, as pos-look.spec keeps the counter's. Named z- to run last: the
// desk is a new one with a session of its own, so its device code and its drawer change nothing for the other flows,
// and their figures don't show in it. The bills other flows left waiting do: they are covered in the picture.
// It writes one session, opened with Rs 5,000; the count is left with Esc.
//
// The pictures are CI's Linux Chromium's; fonts render differently elsewhere, so other platforms walk through the
// screens and compare none. Each screen is also measured in dark (W2-70, D-178), as in pos-look.spec.

const IN_DARK = ['desk-no-session', 'desk-count-short'];
let measured: string[] = [];

const look = async (page: Page, name: string, of: Page | Locator = page, mask: Locator[] = []) => {
  await page.mouse.move(1, 1);
  await compare(name, of, mask);
  const dark = IN_DARK.includes(name) ? () => compare(`${name}-dark`, of, mask) : undefined;
  if (await readableInDark(page, name, dark)) measured.push(name);
};

const compare = async (name: string, of: Page | Locator, mask: Locator[]) => {
  if (process.platform !== 'linux') {
    // To look at, not to compare.
    await of.screenshot({ path: join(import.meta.dirname, 'test-results', `${name}.png`) });
    return;
  }
  // Soft, as in pos-look.spec: one run shows every difference.
  const options = {
    maxDiffPixels: 0,
    threshold: 0.05, // light tints count too, as in pos-look.spec.ts
    animations: 'disabled',
    caret: 'hide',
    mask,
    stylePath: join(import.meta.dirname, 'pos-look.css'),
  } as const;
  if ('goto' in of) await expect.soft(of).toHaveScreenshot(`${name}.png`, options);
  else await expect.soft(of).toHaveScreenshot(`${name}.png`, options);
};

test("the cash desk's screens look as before: no session, the desk, its pop-ups, the count", async ({
  page: office,
  channel,
}) => {
  test.setTimeout(120_000);
  measured = [];
  await signInAsOwner(office);
  await menu(office, bo.nav.counters);
  await office.getByRole('combobox', { name: bo.counters.kind }).click();
  await office.getByRole('option', { name: bo.counters.kinds.cash_desk }).click();
  await office.getByRole('button', { name: bo.counters.create }).click();
  const code = (await office.getByRole('status').locator('strong').textContent()) ?? '';
  expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  const dir = await mkdtemp(join(tmpdir(), 'erp-desk-look-'));
  const desk = await chromium.launchPersistentContext(dir, {
    ...(channel ? { channel } : {}),
    reducedMotion: 'reduce',
    viewport: { width: 1366, height: 768 },
    colorScheme: 'light',
    locale: 'en-US',
  });
  try {
    await desk.addInitScript(() => {
      navigator.storage.persisted = () => Promise.resolve(true);
      navigator.storage.persist = () => Promise.resolve(true);
      window.print = () => undefined;
    });
    await screens(await desk.newPage(), code);
  } finally {
    await desk.close();
    await rm(dir, { recursive: true, force: true });
  }
});

async function screens(page: Page, code: string) {
  const { desk } = pos;
  const top = page.getByRole('dialog');
  const field = (name: string) => top.getByRole('textbox', { name });
  const leave = async () => {
    await page.keyboard.press('Escape');
    await expect(top).toHaveCount(0);
  };
  await page.goto(`http://localhost:${POS_PORT}`);
  await page.getByLabel(pos.setup.shopCode).fill(SHOP);
  await page.getByLabel(pos.setup.code).fill(code);
  await page.getByRole('button', { name: pos.setup.submit }).click();
  await page.getByRole('button', { name: new RegExp(CASHIER.fullName) }).click();
  await page.getByLabel(pos.unlock.pin).fill(CASHIER.pin);
  await page.getByRole('button', { name: pos.unlock.submit }).click();

  const bills = page.getByRole('region', { name: desk.queue }).getByRole('listbox');
  // How many bills other flows left waiting.
  const left = page.getByRole('tab', { name: new RegExp(`^${desk.tabs.bills}`) }).getByRole('img');
  await expect(page.getByText(desk.noSession)).toBeVisible();
  await expect(page.locator('.status-bar .online')).toBeVisible();
  await look(page, 'desk-no-session', page, [bills, left]);

  await page.keyboard.press('Alt+O');
  await field(desk.open.label).fill('5000');
  await look(page, 'desk-open', top);
  await page.keyboard.press('Enter');
  await expect(page.getByText(desk.noSession)).toHaveCount(0);

  await page.keyboard.press('Alt+R');
  await expect(top.getByLabel(desk.collect.customer, { exact: true })).toBeFocused();
  await look(page, 'desk-receive', top);
  await leave();

  await page.keyboard.press('Alt+M');
  await expect(top).toBeVisible();
  await look(page, 'desk-cash-out', top);
  await top.getByLabel(desk.cashOut.kindLabel).selectOption('to_safe');
  await look(page, 'desk-cash-out-safe', top);
  await leave();

  await page.keyboard.press('Alt+T');
  await expect(top).toContainText(/Rs\s5,000/);
  // When the session was opened changes from run to run.
  await look(page, 'desk-today', top, [top.getByText(/^Session open since/)]);
  await leave();

  await page.keyboard.press('Alt+X');
  await field('1,000 ×').fill('4');
  await look(page, 'desk-count', top);
  await top.getByRole('button', { name: desk.count.next }).click();
  await expect(top.getByRole('button', { name: desk.count.later, exact: true })).toBeVisible();
  await top.getByLabel(desk.count.reasonLabel).selectOption({ label: desk.count.reason.unknown });
  await top.getByRole('button', { name: desk.count.later, exact: true }).click();
  await look(page, 'desk-count-short', top);
  await page.keyboard.press('Enter');
  await expect(field(desk.count.left)).toHaveValue('4,000');
  await look(page, 'desk-close', top);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(top).toHaveCount(0);
  expect(measured).toHaveLength(9);
}
