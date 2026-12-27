import { describe, expect, it } from 'vitest';

import { clockAt, untilNextMinute } from './clock';

// W2-67: the lock screen's clock is the shop's, whatever zone the PC is in.

describe('the lock screen’s clock', () => {
  const at = new Date('2026-12-27T18:55:20.000Z');

  it('shows the time and the date in the shop’s zone', () => {
    // 23:55 in Karachi; 20 minutes later it is the next day there and still the 27th in London.
    expect(clockAt(at, 'en', 'Asia/Karachi')).toEqual({
      time: '11:55',
      half: 'PM',
      weekday: 'Sunday',
      day: '27',
      month: 'December',
    });
    const later = new Date(at.getTime() + 20 * 60_000);
    expect(clockAt(later, 'en', 'Asia/Karachi')).toMatchObject({ time: '12:15', half: 'AM', day: '28' });
    expect(clockAt(later, 'en', 'Europe/London')).toMatchObject({ time: '7:15', half: 'PM', day: '27' });
  });

  it('a language with 24 hours has no AM or PM', () => {
    expect(clockAt(at, 'de', 'Asia/Karachi')).toMatchObject({ time: '23:55', half: null });
  });

  it('waits until the minute changes', () => {
    expect(untilNextMinute(at)).toBe(40_000);
    expect(untilNextMinute(new Date('2026-12-27T18:55:00.000Z'))).toBe(60_000);
  });
});
