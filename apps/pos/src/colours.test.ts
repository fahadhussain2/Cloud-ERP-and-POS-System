import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// Every screen of the counter draws in both themes (W2-70, D-178, PLT-13). A fixed white, black or hex colour in a class
// name would not change with the theme, nor would a fixed value in @theme, which Tailwind writes into each class.
// Left out: the lock screen, whose pictures are drawn on white, and paper. Both are always light.

const sources = import.meta.glob<string>('./**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const styles = readFileSync(join(__dirname, 'styles.css'), 'utf8');

const FIXED = /\b(?:text|bg|border|fill|stroke|ring|outline|divide)-(?:white|black)\b|\[#[0-9a-fA-F]{3,8}\]/;
const ALWAYS_LIGHT = /^\.\/(?:lock|print)\//;
/** The shop's own tile in the top bar: white on orange in both themes. */
const LOGO = 'linear-gradient(135deg,#dd6428,#c24e1a_60%)';

/** The names and values a rule sets, from its first line to its closing brace. */
const names = (opening: string) => {
  const start = styles.indexOf(`${opening} {`);
  expect(start, opening).toBeGreaterThan(-1);
  const body = styles.slice(start, styles.indexOf('}', start)).replace(/\/\*[\s\S]*?\*\//g, '');
  return new Map([...body.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
};

describe('the counter’s colours', () => {
  it('come from the theme in every screen', () => {
    const files = Object.entries(sources).filter(
      ([path]) => !path.includes('.test.') && !ALWAYS_LIGHT.test(path),
    );
    expect(files.length).toBeGreaterThan(50);
    const found = files.flatMap(([path, text]) =>
      text
        .split('\n')
        .flatMap((line, i) =>
          FIXED.test(line) && !line.includes(LOGO) ? [`${path}:${i + 1}: ${line.trim()}`] : [],
        ),
    );
    expect(found).toEqual([]);
  });

  it('have no fixed value in @theme', () => {
    const fixed = [...names('@theme inline')].filter(
      ([name, value]) => name.startsWith('--color-') && !value.startsWith('var('),
    );
    expect(fixed).toEqual([]);
  });

  it('each have a value in both themes', () => {
    const light = [...names(':root').keys()].sort();
    const dark = [...names(":root[data-theme='dark']").keys()].sort();
    expect(light.length).toBeGreaterThan(30);
    expect(dark).toEqual(light);
  });
});
