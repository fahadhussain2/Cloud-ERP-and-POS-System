import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { i18n } from '../i18n';
import en from '../locales/en.json';
import type { Theme } from '../theme';
import { TopBar } from './TopBar';

// The top bar's line under the shop's name (POS spec §7): a cash desk says it is one (W2-66, D-174); and its light and
// dark switch (W2-70, D-178).

const show = (isDesk: boolean, theme: Theme = 'light', onTheme: ((theme: Theme) => void) | null = null) =>
  render(
    <I18nextProvider i18n={i18n}>
      <TopBar
        shopName="Test Autos"
        deviceCode={isDesk ? 'D01' : 'C01'}
        isDesk={isDesk}
        connection={{ state: 'online', offlineSince: null }}
        outboxCount={0}
        lastSyncAt={null}
        userName={null}
        timeZone="Asia/Karachi"
        attention={0}
        offline={{ level: 'none', hours: 0 }}
        onOpenHealth={() => undefined}
        theme={theme}
        onTheme={onTheme}
        onLock={null}
      />
    </I18nextProvider>,
  );

afterEach(() => cleanup());

describe("The line under the shop's name", () => {
  it('a counter keeps its own', () => {
    show(false);
    expect(screen.getByText('Auto Parts & Spares Terminal')).toBeTruthy();
  });

  it('a cash desk says so', () => {
    show(true);
    expect(screen.getByText('Cash desk')).toBeTruthy();
    expect(screen.queryByText('Auto Parts & Spares Terminal')).toBeNull();
  });
});

describe('The light and dark switch', () => {
  const theSwitch = () => screen.getByRole('switch', { name: en.status.darkTheme });

  it.each([
    ['counter', false],
    ['cash desk', true],
  ])('says on a %s which theme is on, and asks for the other one', (_, isDesk) => {
    const onTheme = vi.fn();
    show(isDesk, 'light', onTheme);
    expect(theSwitch().getAttribute('aria-checked')).toBe('false');
    fireEvent.click(theSwitch());
    expect(onTheme).toHaveBeenLastCalledWith('dark');
    cleanup();
    show(isDesk, 'dark', onTheme);
    expect(theSwitch().getAttribute('aria-checked')).toBe('true');
    fireEvent.click(theSwitch());
    expect(onTheme).toHaveBeenLastCalledWith('light');
  });

  it('leaves the keys where they are, so the next scan arrives', () => {
    show(false, 'light', vi.fn());
    const down = createEvent.mouseDown(theSwitch());
    fireEvent(theSwitch(), down);
    expect(down.defaultPrevented).toBe(true);
  });

  it('is not there while nobody is unlocked', () => {
    show(false);
    expect(screen.queryByRole('switch')).toBeNull();
  });
});
