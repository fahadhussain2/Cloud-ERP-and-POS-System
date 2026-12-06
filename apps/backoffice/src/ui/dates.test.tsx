import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { formatDate, formatDateTime, formatTime, ShopDatesProvider, useDates } from './dates';

// W2-29 (D-141): the back office writes dates in the shop's locale and time zone, as the POS prints them, never month
// first in the browser's language (owner, 2026-12-05: 05-Dec-2026 is fine, 12/5/2026 isn't).

const SHOP = { locale: 'en-PK', timeZone: 'Asia/Karachi' };
/** 14:35:42 in Karachi. */
const AT = '2026-12-05T09:35:42.000Z';

afterEach(cleanup);

describe("the shop's dates", () => {
  it('a date reads day first, a time is 12-hour', () => {
    expect(formatDate(AT, SHOP)).toBe('05-Dec-2026');
    expect(formatDateTime(AT, SHOP)).toBe('05-Dec-2026, 2:35 pm');
    expect(formatDateTime(AT, SHOP, true)).toBe('05-Dec-2026, 2:35:42 pm');
    expect(formatTime(AT, SHOP)).toBe('2:35 pm');
  });

  it("in the shop's time zone: after midnight in Karachi is the next day there", () => {
    expect(formatDate('2026-12-05T19:30:00.000Z', SHOP)).toBe('06-Dec-2026');
  });

  it("the screens read the shop's locale and time zone from the session, whatever the browser's language", () => {
    function When() {
      const { dateTime } = useDates();
      return <p>{dateTime(AT)}</p>;
    }
    render(
      <ShopDatesProvider value={{ locale: 'en-PK', timeZone: 'Asia/Karachi' }}>
        <When />
      </ShopDatesProvider>,
    );
    expect(screen.getByText('05-Dec-2026, 2:35 pm')).toBeTruthy();
    expect(navigator.language).not.toBe('en-PK');
  });
});
