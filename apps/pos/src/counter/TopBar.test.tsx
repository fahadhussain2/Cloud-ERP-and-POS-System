import { cleanup, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import { i18n } from '../i18n';
import { TopBar } from './TopBar';

// The top bar's line under the shop's name (POS spec §7): a cash desk says it is one (W2-66, D-174).

const show = (isDesk: boolean) =>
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
