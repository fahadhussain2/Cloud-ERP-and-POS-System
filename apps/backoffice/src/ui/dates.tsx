import { createContext, useContext, useMemo, type ReactNode } from 'react';

// How the back office writes dates and times (W2-29, D-141; rule 10): in the shop's locale and time zone from
// /api/auth/me, as the POS prints them (05-Dec-2026, 05-Dec-2026, 2:35 pm), never in the browser's language, which on an
// English (US) Chrome put the month first (12/5/2026). Times stay 12-hour. Stored dates (YYYY-MM-DD) don't change.

export interface ShopDates {
  /** The shop's locale, e.g. en-PK. */
  locale: string;
  /** The shop's time zone, e.g. Asia/Karachi. */
  timeZone: string;
}

/** Until the session has answered (and in tests that don't say): Delux's, the first tenant's. */
const FIRST_SHOP: ShopDates = { locale: 'en-PK', timeZone: 'Asia/Karachi' };

const DatesContext = createContext<ShopDates>(FIRST_SHOP);

export function ShopDatesProvider({
  value,
  children,
}: {
  value: { locale?: string | undefined; timeZone?: string | undefined };
  children: ReactNode;
}) {
  const locale = value.locale ?? FIRST_SHOP.locale;
  const timeZone = value.timeZone ?? FIRST_SHOP.timeZone;
  const shop = useMemo(() => ({ locale, timeZone }), [locale, timeZone]);
  return <DatesContext.Provider value={shop}>{children}</DatesContext.Provider>;
}

/** An instant (ISO time or Date) as the shop writes its date: 05-Dec-2026. */
export function formatDate(at: string | Date, shop: ShopDates): string {
  return new Intl.DateTimeFormat(shop.locale, { dateStyle: 'medium', timeZone: shop.timeZone }).format(
    new Date(at),
  );
}

/** An instant with its time: 05-Dec-2026, 2:35 pm; `seconds` adds them (2:35:42 pm). */
export function formatDateTime(at: string | Date, shop: ShopDates, seconds = false): string {
  return new Intl.DateTimeFormat(shop.locale, {
    dateStyle: 'medium',
    timeStyle: seconds ? 'medium' : 'short',
    timeZone: shop.timeZone,
  }).format(new Date(at));
}

/** Its time alone: 2:35 pm. */
export function formatTime(at: string | Date, shop: ShopDates): string {
  return new Intl.DateTimeFormat(shop.locale, { timeStyle: 'short', timeZone: shop.timeZone }).format(
    new Date(at),
  );
}

/** The shop's locale and time zone, and the three formats bound to them. */
export function useDates() {
  const shop = useContext(DatesContext);
  return useMemo(
    () => ({
      ...shop,
      date: (at: string | Date) => formatDate(at, shop),
      dateTime: (at: string | Date, seconds = false) => formatDateTime(at, shop, seconds),
      time: (at: string | Date) => formatTime(at, shop),
    }),
    [shop],
  );
}
