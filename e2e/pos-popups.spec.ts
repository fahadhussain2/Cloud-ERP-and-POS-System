import type { Locator, Page } from '@playwright/test';

import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { expect, test } from './counter-test';
import { MANAGER, OWN_PIN, POS_PORT, SALESMAN } from './fixtures';

// W2-59 parts C to F (D-169, POS spec §11): a pop-up never moves or changes size while somebody uses it, whether they
// type, a message comes or more rows show, and it fits the shop's screens. After counter.spec (the salesman's PIN, the
// customers). It finishes no bill and leaves none.

const POS = `http://localhost:${POS_PORT}`;
/** The counters' screens: 1366 × 768, and what is left of it in a browser window. */
const SCREENS = [
  { width: 1366, height: 768 },
  { width: 1366, height: 690 },
];

/** What is selected on the counter: `--select` and the strip in `--focus` (W2-66, D-174). */
const SELECTED = 'rgb(254, 241, 232)';
const STRIP = 'rgb(194, 78, 26) 3px';
/** The strip at the start of a selected row. */
const strip = (row: Locator) =>
  row.evaluate((el) => {
    const s = getComputedStyle(el, '::before');
    return `${s.backgroundColor} ${s.width}`;
  });

const dialog = (page: Page) => page.getByRole('dialog');
/** Where the open pop-up is, once it has stopped moving. */
const place = async (page: Page) => {
  await expect(dialog(page)).toBeVisible();
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  return dialog(page).boundingBox();
};

/** Opens a pop-up, goes through what can happen in it, and says when it isn't where it was. */
const stays = async (
  page: Page,
  name: string,
  open: () => Promise<void>,
  steps: Record<string, () => Promise<void>>,
  /** The steps back to a pop-up before this one, before the last Esc closes it. */
  before = 0,
) => {
  await open();
  const first = await place(page);
  const screen = page.viewportSize()!;
  expect.soft(first!.y, `${name} fits`).toBeGreaterThanOrEqual(0);
  expect.soft(first!.y + first!.height, `${name} fits`).toBeLessThanOrEqual(screen.height);
  for (const [step, run] of Object.entries(steps)) {
    await run();
    expect.soft(await place(page), `${name}: ${step}`).toEqual(first);
  }
  // The counter under it: its total and its payment block on the screen, and the page itself never scrolls.
  for (const part of [page.getByTestId('bill-total'), page.locator(`[aria-label="${pos.pay.pad}"]`)]) {
    const box = (await part.boundingBox())!;
    expect.soft(box.y >= 0 && box.y + box.height <= screen.height, `${name}: ${String(part)}`).toBe(true);
  }
  const scrolls = await page.evaluate(() => document.documentElement.scrollHeight > innerHeight);
  expect.soft(scrolls, name).toBe(false);
  for (let i = 0; i < before; i++) {
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(1);
  }
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
};

for (const size of SCREENS)
  test(`the pop-ups for selling keep their size and place at ${size.width} × ${size.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.goto(POS);
    await page.getByRole('button', { name: new RegExp(SALESMAN.fullName) }).click();
    await page.getByLabel(pos.unlock.pin).fill(OWN_PIN);
    await page.getByRole('button', { name: pos.unlock.submit }).click();
    const search = page.getByRole('combobox');
    await search.fill('brpd001');
    await expect(
      page.getByRole('listbox', { name: pos.search.results }).getByRole('option').first(),
    ).toBeVisible();
    const found = page.getByRole('option', { selected: true });
    await expect(found).toHaveCSS('background-color', SELECTED);
    expect(await strip(found)).toBe(STRIP);
    await search.press('Enter');
    await expect(search).toHaveValue('');
    const key = (k: string) => () => page.keyboard.press(k);
    const type = (label: string, text: string) => () =>
      dialog(page).getByLabel(label, { exact: true }).fill(text);
    const pad = page.getByRole('group', { name: pos.pay.pad });

    await stays(page, 'Cash', key('F9'), {
      'a short amount': type(pos.pay.cashReceived, '400'),
      refused: key('Enter'),
      'with change': type(pos.pay.cashReceived, '50000'),
    });
    await stays(page, 'JazzCash', () => pad.getByRole('button', { name: 'JazzCash' }).click(), {
      'no reference': key('Enter'),
      'a long one': type(pos.pay.reference.jazzcash, '1234567890'.repeat(4)),
    });
    await stays(page, 'Split payment', key('Shift+F9'), {
      'less cash': type('Cash amount', '1000'),
      refused: key('Enter'),
      'every method': async () => {
        const unused = dialog(page).locator('button[aria-pressed="false"]');
        while ((await unused.count()) > 0) await unused.first().click();
      },
      'too much': async () => {
        await dialog(page).getByLabel('Cash amount', { exact: true }).fill('90000');
        await page.keyboard.press('Enter');
      },
    });
    await stays(page, 'Customer', key('F4'), {
      'one match': type(pos.customer.search, 'khan'),
      'no match': type(pos.customer.search, 'nobody by this name'),
      'a wrong phone': async () => {
        await dialog(page).getByLabel(pos.customer.walkinPhone).fill('12');
        await page.keyboard.press('Enter');
      },
    });
    await stays(
      page,
      'Bill discount',
      () => page.getByRole('group', { name: pos.bill.actions }).getByRole('button').first().click(),
      {
        'a percent': type(pos.discount.label, '5%'),
        'not a number': async () => {
          await dialog(page).getByLabel(pos.discount.label).fill('5 5');
          await page.keyboard.press('Enter');
        },
      },
    );
    await stays(page, 'Labour charges', key('Alt+B'), { refused: key('Enter') });
    await stays(page, 'Price tier', key('F7'), { down: key('ArrowDown') });

    // Part D: a manager's approval, over a price below the floor. A note missing is the refusal that costs no PIN try.
    const price = async (value: string) => {
      await search.press('Tab');
      await page.keyboard.press('p');
      await page.keyboard.type(value);
      await page.keyboard.press('Enter');
    };
    await stays(page, 'Manager approval', () => price('3800'), {
      'somebody picked': () => dialog(page).getByRole('button', { name: MANAGER.fullName }).click(),
      'another reason': async () => {
        await dialog(page).getByLabel(pos.approval.reason).selectOption(pos.override.reason.other);
      },
      'no note': async () => {
        await dialog(page).getByLabel(pos.approval.pin).fill('0000');
        await page.keyboard.press('Enter');
        await expect(dialog(page).getByRole('alert')).toHaveText(pos.approval.noteRequired);
      },
    });
    await expect(page.getByRole('region', { name: pos.bill.title })).toBeFocused();
    await page.keyboard.press('p');
    await page.keyboard.type('4500');
    await page.keyboard.press('Enter');

    await stays(page, 'Hold', key('F8'), {
      'a name': type(pos.hold.label, 'Blue Suzuki, waiting for old part'),
      'a pick list': () => dialog(page).getByRole('checkbox', { name: pos.hold.pickList }).check(),
    });
    // Two bills held, a third open: Recall says that one is held first, and asks in the row before it deletes.
    const add = async (text: string) => {
      await search.fill(text);
      await expect(
        page.getByRole('listbox', { name: pos.search.results }).getByRole('option').first(),
      ).toBeVisible();
      await search.press('Enter');
      await expect(search).toHaveValue('');
    };
    for (const next of ['fnbl001', 'hose']) {
      await page.keyboard.press('F8');
      await dialog(page).getByLabel(pos.hold.label).press('Enter');
      await expect(page.getByText(pos.bill.empty)).toBeVisible();
      await add(next);
    }
    await stays(page, 'Recall', key('Shift+F8'), {
      'both bills': () => expect(dialog(page).getByRole('option')).toHaveCount(2),
      down: key('ArrowDown'),
      'delete asked': key('Delete'),
      kept: key('Escape'),
    });
    await page.keyboard.press('Shift+F8');
    await expect(dialog(page).getByRole('option')).toHaveCount(2);
    for (const left of [1, 0]) {
      await page.keyboard.press('Delete');
      await page.keyboard.press('Delete');
      await expect(dialog(page).getByRole('option')).toHaveCount(left);
    }
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);

    await stays(page, 'Void', key('Alt+V'), {
      'one bill': type(pos.void.search, 'S000001'),
      'no bill': type(pos.void.search, 'S999999'),
      'nothing to choose': key('Enter'),
    });

    // Clear starts on its main button (W2-61), and Enter clears.
    await page.keyboard.press('Alt+C');
    await expect(
      dialog(page).getByRole('button', { name: new RegExp(`^${pos.clear.action}`) }),
    ).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText(pos.bill.empty)).toBeVisible();

    // Return (W2-59 part E), on a bill of counter.spec paid by Raast. Each step has its own size; Esc goes one back.
    await stays(page, 'Find a bill to return', key('F3'), {
      'some bills': type(pos.return.search, new Date().toLocaleDateString('en-GB')),
      'no bill': type(pos.return.search, 'S999999'),
      'no receipt': key('ArrowDown'),
    });
    await stays(
      page,
      'What comes back',
      async () => {
        await page.keyboard.press('F3');
        await dialog(page).getByLabel(pos.return.search).fill('S000004');
        await page.keyboard.press('Enter');
        await expect(dialog(page).getByTestId('return-line').first()).toBeVisible();
      },
      {
        'too many': () => page.keyboard.type('99'),
        refused: key('Enter'),
        'all of it': () => dialog(page).getByRole('button', { name: pos.return.everything }).click(),
        'another reason': async () => {
          await dialog(page).getByRole('combobox').first().selectOption(pos.return.reason.other);
        },
        'no note': key('Enter'),
      },
      1,
    );
    // On the bill, a returned item can be deleted like any other (W2-66, D-174): the last one takes the return off.
    await page.keyboard.press('F3');
    await dialog(page).getByLabel(pos.return.search).fill('S000004');
    await page.keyboard.press('Enter');
    await dialog(page).getByRole('button', { name: pos.return.everything }).click();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toHaveCount(0);
    const returned = page.getByTestId('returned-line');
    await expect(returned).not.toHaveCount(0);
    await search.press('Tab');
    await expect(returned.first()).toHaveAttribute('aria-selected', 'true');
    // What is selected is orange, with a strip at its start; the back office's blue is another theme (D-174).
    await expect(returned.first().locator('td').first()).toHaveCSS('background-color', SELECTED);
    expect(await strip(returned.first().locator('td').first())).toBe(STRIP);
    for (let n = await returned.count(); n > 0; n--) {
      await page.keyboard.press('Delete');
      await expect(returned).toHaveCount(n - 1);
    }
    await expect(page.getByText(pos.bill.empty)).toBeVisible();
    await expect(search).toBeFocused();

    const item = async (code: string) => {
      await dialog(page).getByLabel(pos.return.itemSearch).fill(code);
      await expect(dialog(page).getByRole('option').first()).toBeVisible();
      await page.keyboard.press('Enter');
      // Its list closes; a marked line's reasons are options too.
      await expect(dialog(page).getByRole('listbox')).toHaveCount(0);
    };
    await stays(
      page,
      'Return without a receipt',
      async () => {
        await page.keyboard.press('F3');
        await dialog(page)
          .getByRole('option', { name: new RegExp(pos.return.noReceipt) })
          .click();
        await expect(page.getByRole('dialog', { name: pos.return.noReceiptTitle })).toBeVisible();
      },
      {
        'some items': async () => {
          await dialog(page).getByLabel(pos.return.itemSearch).fill('b');
          await expect(dialog(page).getByRole('option').first()).toBeVisible();
        },
        'one item': () => item('brpd001'),
        'five items': async () => {
          for (const code of ['fnbl001', 'hose', 'fnbl002', 'brpd001']) await item(code);
        },
        'no price': async () => {
          await dialog(page)
            .getByLabel(new RegExp(`^${pos.return.price}`))
            .first()
            .fill('');
          await page.keyboard.press('Enter');
        },
      },
      1,
    );

    // Counter health (W2-66): what matters, four checks; then the manager and the PIN on one screen.
    await stays(page, 'Counter health', key('Alt+S'), {});
    await stays(
      page,
      'Send diagnostics',
      async () => {
        await page.keyboard.press('Alt+S');
        await dialog(page).getByRole('button', { name: pos.health.diagnostics.send }).click();
        await expect(page.getByRole('dialog', { name: pos.health.diagnostics.title })).toBeVisible();
      },
      {
        'somebody picked': () => dialog(page).getByRole('button', { name: MANAGER.fullName }).click(),
        'no PIN': key('Enter'),
      },
      1,
    );

    // The two that take the whole screen (W2-59 part F).
    await stays(
      page,
      'Find bill',
      async () => {
        await page.keyboard.press('Alt+P');
        await expect(dialog(page).getByRole('option').first()).toBeVisible();
      },
      {
        'no bill': type(pos.findBill.search, 'S999999'),
        'nothing to open': key('Enter'),
        'one bill': async () => {
          await dialog(page).getByLabel(pos.findBill.search).fill('S000004');
          await expect(dialog(page).getByRole('option', { name: /S000004/ })).toBeVisible();
        },
        'the bill': async () => {
          await page.keyboard.press('Enter');
          await expect(page.getByTestId('bill-sheet')).toBeVisible();
        },
      },
      1,
    );
    await stays(page, 'Stock position', key('Alt+I'), {
      'some items': type(pos.position.search, 'b'),
      'no item': type(pos.position.search, 'zzzz'),
      'one item': type(pos.position.search, 'brpd001'),
      'its cost': async () => {
        await expect(dialog(page).getByRole('option')).toHaveCount(1);
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('c');
        await expect(
          dialog(page).getByRole('button', { name: new RegExp(`^${pos.position.hideCost}`) }),
        ).toBeVisible();
      },
    });
  });
