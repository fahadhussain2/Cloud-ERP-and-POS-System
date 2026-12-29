import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { keepTheme, readTheme, showTheme, THEME_KEY } from './theme';

// The counter's theme (W2-70, D-178, PLT-13): kept in this browser, Light unless Dark was chosen here.

const shown = () => document.documentElement.getAttribute('data-theme');

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});
afterEach(() => vi.restoreAllMocks());

describe('the theme this counter keeps', () => {
  it('is Light until somebody chooses', () => {
    expect(readTheme()).toBe('light');
  });

  it('is what was chosen last', () => {
    keepTheme('dark');
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
    expect(readTheme()).toBe('dark');
    keepTheme('light');
    expect(readTheme()).toBe('light');
  });

  it('is Light when what is kept makes no sense', () => {
    localStorage.setItem(THEME_KEY, 'blue');
    expect(readTheme()).toBe('light');
  });

  it('is Light when the browser blocks storage, and choosing still doesn’t fail', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readTheme()).toBe('light');
    expect(() => keepTheme('dark')).not.toThrow();
  });
});

it('is shown on the whole page, so the pop-ups follow too', () => {
  showTheme('dark');
  expect(shown()).toBe('dark');
  showTheme('light');
  expect(shown()).toBe('light');
});
