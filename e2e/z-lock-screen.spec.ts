import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { chromium, type BrowserContext, type Page } from '@playwright/test';

import bo from '../apps/backoffice/src/locales/en.json' with { type: 'json' };
import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { menu, signInAsOwner } from './backoffice';
import { expect, test } from './counter-test';
import { MANAGER, OWN_PIN, POS_PORT, SALESMAN, SHOP } from './fixtures';

// W2-67 (D-175, POS spec §5): the lock screen on the shop's screens, and the counter opening out of it. A counter of its
// own in a fresh profile, so the made-up colleagues added on their way from the server are on no other counter.

const POS = `http://localhost:${POS_PORT}`;
const SIZES = [
  { width: 1366, height: 768 },
  { width: 1366, height: 690 },
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
];
const NAMES = [
  'Adnan Qureshi',
  'Danish Mir',
  'Farhan Baig',
  'Hamza Sheikh',
  'Junaid Akhtar',
  'Nadeem Shah',
  'Omar Farooq',
  'Rashid Latif',
  'Saad Hussain',
  'Tariq Mehmood Chaudhry',
  'Waqas Butt',
  'Yasir Iqbal',
  'Zeeshan Haider',
  'Imran Ali',
  'Kashif Raza',
  'Usman Ghani',
  'Bashir Ahmad',
  'Shahid Mirza',
];

let counter: BrowserContext;
let dir: string;
/** How many people the counter gets from the server. */
let people = 8;

const freshProfile = async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = await mkdtemp(join(tmpdir(), 'erp-lock-'));
};
test.beforeAll(freshProfile);
const close = async () => {
  // An answer still on its way when the window closes is no fault.
  await counter.unrouteAll({ behavior: 'ignoreErrors' });
  await counter.close();
};
test.afterEach(async () => {
  if (counter) await close();
});
test.afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The counter's window. Colleagues are copies of the salesman, added to what the server sends. */
async function open(channel: string | undefined, calm = false): Promise<Page> {
  counter = await chromium.launchPersistentContext(dir, {
    ...(channel ? { channel } : {}),
    viewport: SIZES[0]!,
    reducedMotion: calm ? 'reduce' : 'no-preference',
  });
  await counter.addInitScript(() => {
    navigator.storage.persisted = () => Promise.resolve(true);
    navigator.storage.persist = () => Promise.resolve(true);
  });
  await counter.route('**/api/sync/pull*', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { changes?: { users?: Record<string, unknown>[] } };
    const users = body.changes?.users;
    const model = users?.find((u) => u['full_name'] === SALESMAN.fullName);
    if (users && model) {
      const real = users.filter((u) => u['pin_verifier'] !== null && u['status'] === 'active').length;
      NAMES.slice(0, Math.max(0, people - real)).forEach((name, i) =>
        users.push({
          ...model,
          id: `ffffffff-0000-7000-8000-${String(i).padStart(12, '0')}`,
          full_name: name,
          short_code: null,
          // The first of them came with a temporary PIN: the salesman's own, like everything else.
          pin_must_change: i === 0,
        }),
      );
    }
    await route.fulfill({ response: res, json: body });
  });
  const page = await counter.newPage();
  await page.goto(POS);
  const setup = page.getByRole('heading', { name: pos.setup.title });
  await expect(setup.or(tiles(page).first())).toBeVisible();
  if (await setup.isVisible()) {
    await page.getByLabel(pos.setup.shopCode).fill(SHOP);
    await page.getByLabel(pos.setup.code).fill(await newCode(channel));
    await page.getByRole('button', { name: pos.setup.submit }).click();
  }
  await expect(tiles(page)).toHaveCount(people);
  return page;
}

const tiles = (page: Page) => page.locator('[data-person]');
const salesman = (page: Page) => page.getByRole('button', { name: SALESMAN.fullName });

/** Everything asked for is on the screen, whole, and no two of them lie over each other. */
async function fits(page: Page, what: string, parts: string[]) {
  const wrong = await page.evaluate((selectors) => {
    const boxes = selectors.flatMap((s) =>
      [...document.querySelectorAll(s)].map((el) => ({ s, el, r: el.getBoundingClientRect() })),
    );
    const out: string[] = [];
    for (const { s, el, r } of boxes) {
      if (r.width === 0) out.push(`${s} has no size`);
      if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)
        out.push(`${s} (${el.textContent}) is cut: ${JSON.stringify(r)}`);
    }
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1)) {
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (x > 1 && y > 1) out.push(`${a.s} (${a.el.textContent}) lies over ${b.s} (${b.el.textContent})`);
      }
    if (document.documentElement.scrollHeight > innerHeight) out.push('the page scrolls');
    return out;
  }, parts);
  expect.soft(wrong, what).toEqual([]);
}
const still = (page: Page) =>
  page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));

test('the lock screen fits the shop’s screens with 8, 13 and 20 people, and every step of it', async ({
  channel,
}) => {
  test.setTimeout(120_000);
  let page = await open(channel);

  const all = ['.status-bar', '[data-slot="clock"]', '[data-person]'];
  for (const size of SIZES) {
    const at = `${size.width} × ${size.height}`;
    await page.setViewportSize(size);
    await still(page);
    await fits(page, `8 people at ${at}`, all);
    // Five in the first row, the rest in the middle below.
    const tops = await tiles(page).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
    expect(
      tops.filter((top) => top === tops[0]),
      at,
    ).toHaveLength(5);

    await salesman(page).click();
    await page.getByRole('button', { name: pos.unlock.numberPad }).click();
    await still(page);
    await fits(page, `the PIN at ${at}`, [
      '.status-bar',
      '[data-slot="clock"]',
      '.lock-front form',
      '.lock-front form button',
    ]);
    await page.keyboard.press('Escape');
    await expect(tiles(page)).toHaveCount(8);
  }

  // The manager's card: 5 wrong PINs.
  await page.setViewportSize(SIZES[1]!);
  await salesman(page).click();
  for (let left = 4; left >= 0; left--) {
    await page.getByLabel(pos.unlock.pin, { exact: true }).fill('0000');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toContainText(left > 0 ? `${left} tr` : pos.unlock.locked);
  }
  await still(page);
  await fits(page, 'is locked', ['.status-bar', '.lock-card']);
  await page.getByRole('button', { name: MANAGER.fullName }).click();
  await page.getByLabel(pos.approval.pin, { exact: true }).fill(MANAGER.pin);
  await page.keyboard.press('Enter');
  await expect(page.getByText(pos.unlock.managerDone.replace('{{name}}', SALESMAN.fullName))).toBeVisible();

  // The first PIN, with everything it can say.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: NAMES[0]! }).click();
  await expect(page.getByText(pos.unlock.temporaryPin)).toBeVisible();
  await page.getByLabel(pos.unlock.pin, { exact: true }).fill(OWN_PIN);
  await page.keyboard.press('Enter');
  await page.getByLabel(pos.choosePin.newPin, { exact: true }).fill('7306');
  await expect(page.locator('.lock-card li[data-kept="true"]')).toHaveCount(3);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel(pos.choosePin.repeat)).toBeFocused();
  await page.keyboard.type('7307');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toHaveText(pos.choosePin.mismatch);
  await still(page);
  await fits(page, 'the first PIN', ['.status-bar', '.lock-card']);

  // More people on their way from the server: the counter gets everything again.
  for (const count of [20, 13]) {
    await close();
    people = count;
    await freshProfile();
    page = await open(channel);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await still(page);
      await fits(
        page,
        `${count} people at ${size.width} × ${size.height}`,
        count > 15 ? all.slice(0, 2) : all,
      );
    }
    if (count <= 15) continue;
    // The names scroll, and typing brings the last one into sight.
    await page.setViewportSize(SIZES[1]!);
    await page.keyboard.type('zee');
    await expect(page.getByRole('button', { name: 'Zeeshan Haider' })).toBeInViewport({ ratio: 1 });
  }
});

async function newCode(channel: string | undefined) {
  const browser = await chromium.launch({ ...(channel ? { channel } : {}) });
  try {
    const office = await browser.newPage();
    await signInAsOwner(office);
    await menu(office, bo.nav.counters);
    await office.getByRole('button', { name: bo.counters.create }).click();
    return (await office.getByRole('status').locator('strong').textContent()) ?? '';
  } finally {
    await browser.close();
  }
}

test('the counter opens out of the blur, takes keys from the start, and locks at once', async ({
  channel,
}) => {
  let page = await open(channel);
  await salesman(page).click();
  await page.getByLabel(pos.unlock.pin, { exact: true }).fill(OWN_PIN);
  // What is typed the moment the counter is there, with the blurred picture still over it.
  await page.evaluate(() => {
    const seen = window as unknown as { over: boolean };
    new MutationObserver((_, watch) => {
      const box = document.querySelector<HTMLInputElement>('[role="combobox"]');
      if (!box) return;
      watch.disconnect();
      seen.over = document.querySelector('[data-slot="opening"]') !== null;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('combobox')).toBeFocused();
  await page.keyboard.type('brpd001');
  await expect(page.getByRole('combobox')).toHaveValue('brpd001');
  expect(await page.evaluate(() => (window as unknown as { over: boolean }).over)).toBe(true);
  await expect(page.locator('[data-slot="opening"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+L');
  await expect(page.getByRole('combobox')).toHaveCount(0);
  // The last person is chosen: Enter goes to their PIN.
  await expect(page.locator('[data-person][aria-current="true"]')).toContainText(SALESMAN.fullName);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: SALESMAN.fullName })).toBeVisible();
  await close();

  // Without animations in Windows: nothing lies over the counter at all.
  page = await open(channel, true);
  await salesman(page).click();
  await page.getByLabel(pos.unlock.pin, { exact: true }).fill(OWN_PIN);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('combobox')).toBeFocused();
  await expect(page.locator('[data-slot="opening"]')).toHaveCount(0);
});

test('offline for 2 days, both pictures of the background are there and the warning covers nothing', async ({
  channel,
}) => {
  const page = await open(channel);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // First without the internet, then two days on: the answer to a push still on its way would be stamped by the new
  // clock, as if the counter had just been in contact (29 and 30 Dec).
  await counter.setOffline(true);
  await page.reload();
  await expect(salesman(page)).toBeVisible();
  await page.clock.setFixedTime(Date.now() + 50 * 3_600_000);
  await page.reload();
  await expect(salesman(page)).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator('.lock-picture')
        .evaluateAll((imgs) =>
          (imgs as HTMLImageElement[]).map((img) => img.complete && img.naturalWidth > 0),
        ),
    )
    .toEqual([true, true]);
  await expect(page.locator('.offline-warning')).toBeVisible();
  await page.setViewportSize(SIZES[1]!);
  await fits(page, 'offline for 2 days', ['.status-bar', '[data-slot="clock"]', '[data-person]']);
  await counter.setOffline(false);
});
