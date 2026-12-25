import { describe, expect, it } from 'vitest';

// Some shop counters run Chrome 109, the last one for Windows 7. A shade like bg-black/20 is built as oklab(), which
// Chrome knows from 111 on, with nothing for an older one: the colour is simply missing there. Write #0003 instead.

const sources = import.meta.glob<string>('./**/*.tsx', { query: '?raw', import: 'default', eager: true });

describe('colours on the shop’s Chrome 109', () => {
  it('no shade of black or white that it can’t draw', () => {
    const files = Object.entries(sources).filter(([path]) => !path.includes('.test.'));
    expect(files.length).toBeGreaterThan(20);
    const found = files.flatMap(([path, text]) =>
      [...text.matchAll(/\b(?:black|white)\/\d+/g)].map((m) => `${path}: ${m[0]}`),
    );
    expect(found).toEqual([]);
  });
});
