// The counter's theme (W2-70, D-178, PLT-13): Light, or Dark once somebody pressed the switch in the top bar. It is
// this counter's, not the person's, and only about how this screen looks: kept in the browser, never synced. App shows it
// while somebody is unlocked; every other screen is light.

export type Theme = 'light' | 'dark';

export const THEME_KEY = 'erp.pos.theme';

/** What this counter keeps. Light when there is nothing, it makes no sense, or the browser blocks storage. */
export function readTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function keepTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Blocked or full storage: the choice shows until the page loads again.
  }
}

/** On <html>, so the pop-ups follow too: they are drawn outside the app's root. */
export const showTheme = (theme: Theme) => document.documentElement.setAttribute('data-theme', theme);
