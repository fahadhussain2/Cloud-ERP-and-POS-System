import type { HeldBill } from '../db/held';

// The recall list's filter (W2-71, POS spec §17): what is typed is looked for in the bill's name, its customer, the phone,
// who held it and the counter it is on.

/** What the list knows beside the bill: the names and the customer's phones on this counter. */
export interface HeldNames {
  person: (userId: string) => string;
  phones: (customerId: string) => readonly string[];
  /** What a bill with no name and no customer is called. */
  walkIn: string;
}

/** The time, with its day when that isn't today: held bills stay until they are billed. */
export function heldWhen(iso: string, locale: string, timeZone: string, now = new Date()): string {
  const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone });
  const at = new Date(iso);
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    ...(day(at) === day(now) ? {} : { day: 'numeric', month: 'short' }),
    hour: 'numeric',
    minute: '2-digit',
  }).format(at);
}

const digits = (s: string) => s.replace(/\D/g, '');

/** Every word typed is somewhere on the row; three digits or more are also looked for in the phone numbers. */
export function heldMatches(held: HeldBill, typed: string, names: HeldNames): boolean {
  const { customer, walkinPhone } = held.bill;
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const text = [
    held.label,
    customer?.name ?? names.walkIn,
    customer?.code,
    names.person(held.heldBy),
    held.heldOn,
    ...(held.open ? [names.person(held.open.by), held.open.on] : []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const phones = [walkinPhone ?? '', ...(customer ? names.phones(customer.id) : [])].map(digits);
  const number = digits(typed);
  return (
    words.every((w) => text.includes(w)) ||
    // A phone may be typed with spaces or dashes, and with or without its first 0.
    (number.length >= 3 && !/[a-z]/i.test(typed) && phones.some((p) => p.includes(number.replace(/^0/, ''))))
  );
}
