import pos from '../apps/pos/src/locales/en.json' with { type: 'json' };
import { expect, test } from './counter-test';
import { POS_PORT } from './fixtures';

// W2-63: the counter opened in a second window. The second one can't open the database and says so; the first goes on,
// and the counter is still set up afterwards. On the shop's Chrome 109 the second window once deleted it all. Today's
// Chrome refuses that by itself, so here this guards the behaviour; the delete itself is in db/pool.test.ts.

const POS = `http://localhost:${POS_PORT}`;

test('a second window of the counter stops, and the counter keeps its setup', async ({ page, context }) => {
  await page.goto(POS);
  await expect(page.getByText(pos.unlock.title)).toBeVisible();

  const second = await context.newPage();
  await second.goto(POS);
  // It waits 10 seconds for the first one to let go (W2-65).
  await expect(second.getByRole('alert')).toContainText(pos.stop.unavailable, { timeout: 20_000 });

  await page.close();
  await second.getByRole('button', { name: pos.stop.reload }).click();
  await expect(second.getByText(pos.unlock.title)).toBeVisible();
  await expect(second.getByRole('heading', { name: pos.setup.title })).toBeHidden();
  await second.close();
});

test('a counter opened while its old page still holds the database waits for it (W2-65)', async ({
  page,
  context,
}) => {
  await page.goto(POS);
  await expect(page.getByText(pos.unlock.title)).toBeVisible();

  const next = await context.newPage();
  await next.goto(POS);
  await next.waitForTimeout(1_500);
  await page.close();
  await expect(next.getByText(pos.unlock.title)).toBeVisible();
  await next.close();
});
