import { expect, type Page } from '@playwright/test';

// What a print puts on paper (POS spec §13): a real print (PDF) of the page as it stands.

/**
 * Prints a paper the counter made (the HTML of its print container) from the page as it stands; `rows`: with its first
 * table that long. `alone`: with the screen taken out of the page first. Its pages, and its size in bytes.
 */
async function print(page: Page, paper: string, rows: number | null, alone: boolean) {
  await page.evaluate(
    ([html, n, noScreen]) => {
      const root = document.getElementById('print-root')!;
      root.innerHTML = html;
      const body = root.querySelector('tbody');
      const row = body?.querySelector('tr');
      if (n !== null) body!.replaceChildren(...Array.from({ length: n }, () => row!.cloneNode(true)));
      if (noScreen)
        for (const el of document.body.children)
          if (el !== root && el instanceof HTMLElement) el.style.setProperty('display', 'none', 'important');
    },
    [paper, rows, alone] as const,
  );
  const pdf = await page.pdf({ preferCSSPageSize: true });
  await page.evaluate(() => {
    document.getElementById('print-root')!.replaceChildren();
    for (const el of document.body.children)
      if (el instanceof HTMLElement) el.style.removeProperty('display');
  });
  return { pages: pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)!.length, bytes: pdf.length };
}

/** The paper has nothing of the screen on it and no page more. Returns how many pages it has. */
export async function expectOnlyPaper(page: Page, paper: string, rows: number | null = null) {
  const printed = await print(page, paper, rows, false);
  expect(printed).toEqual(await print(page, paper, rows, true));
  return printed.pages;
}
