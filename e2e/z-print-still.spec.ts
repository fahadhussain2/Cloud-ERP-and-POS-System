import type { Page } from '@playwright/test';

import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { deleteHeld, expect, test } from './counter-test';
import { OWN_PIN, POS_PORT, SALESMAN } from './fixtures';
import { expectOnlyPaper } from './paper';

// W2-76 (D-185), the owner, 1 Jan: after a print from Find bill, the pop-up closed and opened again by itself. Nothing on
// the screen moves for a print: no opening is played again, the list keeps its place and the keys stay where they are.
// The paper is what it was: the bill alone. Real prints (PDF), of a real bill and a real pick list. Named z- to run late,
// once the other flows have made bills.

const POS = `http://localhost:${POS_PORT}`;
type Papers = { papers: string[] };

const unlock = async (page: Page) => {
  await page.goto(POS);
  await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
  await page.getByLabel(pos.unlock.pin).fill(OWN_PIN);
  await page.getByRole('button', { name: pos.unlock.submit }).click();
  await expect(page.getByRole('combobox')).toBeVisible();
};
/** The papers the counter hands to the printer, whole: each has its page size with it. */
const keepPapers = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as Papers;
    w.papers = [];
    window.print = () => void w.papers.push(document.getElementById('print-root')!.innerHTML);
  });
const papers = (page: Page) => page.evaluate(() => (window as unknown as Papers).papers);
test('a print from a pop-up moves nothing on the screen, and only the paper prints', async ({ page }) => {
  test.setTimeout(120_000);
  // The look of a shop PC: the other flows ask for less movement.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // Low, so that a few bills are more than the list shows.
  await page.setViewportSize({ width: 1366, height: 480 });
  await unlock(page);
  const box = page.getByRole('combobox');
  await keepPapers(page);

  // A pick list.
  await box.fill('fnbl001');
  await expect(
    page.getByRole('listbox', { name: pos.search.results }).getByRole('option').first(),
  ).toBeVisible();
  await box.press('Enter');
  await expect(box).toHaveValue('');
  await page.keyboard.press('F8');
  const hold = page.getByRole('dialog');
  await hold.getByLabel(pos.hold.label).fill('Print still');
  await hold.getByRole('checkbox', { name: pos.hold.pickList }).check();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await papers(page)).length).toBe(1);
  await expect(hold).toHaveCount(0);

  // A copy of a bill low in the list, which has scrolled to it.
  await page.keyboard.press('Alt+P');
  const find = page.getByRole('dialog', { name: pos.findBill.title });
  await expect(find.getByRole('option').first()).toBeVisible();
  const last = Math.min(12, (await find.getByRole('option').count()) - 1);
  for (let i = 0; i < last; i++) await page.keyboard.press('ArrowDown');
  const chosen = find.getByRole('option', { selected: true });
  const number = (await chosen.innerText()).match(/\w+-S\d{6}(-\d+)?/)![0];
  await page.keyboard.press('p');
  await expect(find.getByText(`Copy of ${number} printed`)).toBeVisible();
  const [pickList, bill] = (await papers(page)) as [string, string];
  expect(bill).toContain(number);

  /** The list's place, what has the keys, and the openings played since the last look. */
  const screen = () =>
    page.evaluate(async () => {
      const w = window as unknown as { played?: string[] };
      if (!w.played) {
        w.played = [];
        document.addEventListener('animationstart', (e) => w.played!.push(e.animationName), true);
      }
      await new Promise((done) => setTimeout(done, 300));
      const keys = document.activeElement!;
      const list = document
        .querySelector('[role="option"][aria-selected="true"]')!
        .closest('.overflow-auto')!;
      return { scrolled: list.scrollTop, keysInList: keys === list, played: w.played.splice(0) };
    });
  const before = await screen();
  expect(before).toEqual({ scrolled: expect.any(Number) as number, keysInList: true, played: [] });
  expect(before.scrolled).toBeGreaterThan(0);

  // A print as the counter's browser makes it, from the pop-up as it stands.
  for (const [name, paper] of [
    ['a bill', bill],
    ['a pick list', pickList],
  ] as const) {
    await page.evaluate((html) => void (document.getElementById('print-root')!.innerHTML = html), paper);
    await page.pdf({ preferCSSPageSize: true });
    expect(await screen(), `after ${name}`).toEqual(before);
  }

  // Short and long: the same pages as with nothing behind it, and only the paper's own words.
  for (const paper of [bill, pickList]) {
    expect(await expectOnlyPaper(page, paper, 1)).toBe(1);
    await expectOnlyPaper(page, paper, 7);
    expect(await expectOnlyPaper(page, paper, 25)).toBeGreaterThan(1);
  }
  await page.keyboard.press('Escape');
  await expect(find).toHaveCount(0);

  // The held bill goes, for the flows after this one.
  await unlock(page);
  await page.keyboard.press('Shift+F8');
  await expect(page.getByRole('option', { name: /Print still/ })).toBeVisible();
  await deleteHeld(page);
});
