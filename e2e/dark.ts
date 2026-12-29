import type { Page } from '@playwright/test';

import { expect } from './counter-test';

// W2-70 (D-178, PLT-13): what the POS looks like in dark. The look tests walk through its screens anyway: at each one the
// theme is turned to dark for a moment, and every word is measured against what is behind it.
// Only the colours are turned, so the switch in the dark pictures still says light; z-pos-theme.spec presses it.

/** The top bar's switch: there while somebody is unlocked, on a counter and a cash desk. */
export const THEME_SWITCH = '[data-slot="theme"]';

const turn = (page: Page, theme: 'light' | 'dark') =>
  page.evaluate(async (to) => {
    document.documentElement.setAttribute('data-theme', to);
    // Buttons and fields change their colours over a moment.
    await Promise.allSettled(document.getAnimations().map((a) => a.finished));
  }, theme);

/**
 * How many words the screen shows (of the pop-up on top, if there is one), and those with less than 4.5:1 on what is
 * behind them, or 3:1 for large ones (WCAG AA). Left out: what is off, and the shop's own tile (white on orange in both).
 */
const measure = (page: Page) =>
  page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    type Colour = [number, number, number, number];
    // Through a canvas, so every way to write a colour is understood, color-mix() too.
    const read = (css: string): Colour => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255];
    };
    const over = (top: Colour, under: Colour): Colour => {
      const mix = (i: 0 | 1 | 2) => top[i] * top[3] + under[i] * (1 - top[3]);
      return [mix(0), mix(1), mix(2), 1];
    };
    const light = (c: Colour) => {
      const [r, g, b] = [c[0], c[1], c[2]].map((v) => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const parents = (el: Element) => {
      const all: Element[] = [];
      for (let e: Element | null = el; e; e = e.parentElement) all.push(e);
      return all;
    };

    const root = [...document.querySelectorAll('[role="dialog"]')].at(-1) ?? document.body;
    const weak = new Set<string>();
    let words = 0;
    const check = (el: Element, text: string, colour: string) => {
      const up = parents(el);
      if (el.closest('svg, #print-root, .sr-only, :disabled, [aria-disabled="true"]')) return;
      if (up.some((e) => getComputedStyle(e).backgroundImage.includes('gradient'))) return;
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return;
      words++;
      const behind = up
        .map((e) => read(getComputedStyle(e).backgroundColor))
        .reduceRight<Colour>((under, c) => over(c, under), [255, 255, 255, 1]);
      const ink = read(colour);
      ink[3] *= up.reduce((o, e) => o * Number(getComputedStyle(e).opacity), 1);
      const [a, b] = [light(over(ink, behind)), light(behind)].sort((x, y) => y - x);
      const ratio = (a! + 0.05) / (b! + 0.05);
      const style = getComputedStyle(el);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5))
        weak.add(
          `${ratio.toFixed(2)} "${text.slice(0, 40)}" rgb(${behind.slice(0, 3).map(Math.round).join(' ')})`,
        );
    };

    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode.textContent?.trim();
      const el = texts.currentNode.parentElement;
      if (text && el) check(el, text, getComputedStyle(el).color);
    }
    for (const field of root.querySelectorAll<HTMLInputElement>('input, select, textarea')) {
      const typed = field.value !== '';
      const text = typed ? field.value : field.placeholder;
      if (text) check(field, text, getComputedStyle(field, typed ? null : '::placeholder').color);
    }
    return { words, weak: [...weak] };
  });

/**
 * The screen in dark, and light again: every word can be read. `picture` takes one meanwhile. False where there is no
 * dark: on the lock screen and during the setup.
 */
export async function readableInDark(page: Page, name: string, picture?: () => Promise<void>) {
  if ((await page.locator(THEME_SWITCH).count()) === 0) return false;
  await turn(page, 'dark');
  const { words, weak } = await measure(page);
  expect.soft(words, `${name}: words measured`).toBeGreaterThan(5);
  expect.soft(weak, `${name} in dark: words that are hard to read`).toEqual([]);
  await picture?.();
  await turn(page, 'light');
  return true;
}
