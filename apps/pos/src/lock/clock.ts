import { useEffect, useState } from 'react';

// The lock screen's clock (W2-67): the shop's time zone and language (rule 10), not the PC's.

export interface ClockFace {
  time: string;
  /** AM or PM; null in a language with 24 hours. */
  half: string | null;
  weekday: string;
  day: string;
  month: string;
}

export function clockAt(at: Date, language: string, timeZone: string | undefined): ClockFace {
  const parts = new Intl.DateTimeFormat(language, {
    ...(timeZone ? { timeZone } : {}),
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: 'numeric',
    minute: '2-digit',
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    time: `${part('hour')}:${part('minute')}`,
    half: part('dayPeriod') || null,
    weekday: part('weekday'),
    day: part('day'),
    month: part('month'),
  };
}

export const untilNextMinute = (at: Date): number => 60_000 - (at.getTime() % 60_000);

/** The time now, said again only when the minute changes. */
export function useMinute(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setTimeout(() => setNow(new Date()), untilNextMinute(new Date()));
    return () => window.clearTimeout(timer);
  }, [now]);
  return now;
}
