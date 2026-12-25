import { DomainError, parseWholeAmount, type Money } from '@erp/domain';
import { plainAmount, type MoneyFormat } from '@erp/ui';

// The amounts in the pop-ups' boxes (W2-59 part C, D-169, POS spec §12).

/** An amount in a box: grouped, without the currency. */
export const amountText = (
  minor: number,
  { locale, minorUnits }: Pick<MoneyFormat, 'locale' | 'minorUnits'>,
): string =>
  new Intl.NumberFormat(locale, {
    minimumFractionDigits: minor % 10 ** minorUnits === 0 ? 0 : minorUnits,
    maximumFractionDigits: minorUnits,
  }).format(plainAmount(minor, minorUnits) as Intl.StringNumericLiteral);

/** The currency as the counter's amounts show it, alone: "Rs". */
export const currencySign = ({ locale, currency }: Pick<MoneyFormat, 'locale' | 'currency'>): string =>
  new Intl.NumberFormat(locale, { style: 'currency', currency })
    .formatToParts(0)
    .find((p) => p.type === 'currency')?.value ?? currency;

/**
 * Typed digits, grouped. Only while the cursor is at the end: a comma that appears before it would move it. Text that
 * isn't plain digits stays as typed, and so does every text of a locale that groups with another sign, which the parser
 * wouldn't read.
 */
export function groupTyped(text: string, cursor: number, locale: string): string {
  if (cursor !== text.length || !/^[\d,]*\d$/.test(text)) return text;
  const format = new Intl.NumberFormat(locale);
  if (format.formatToParts(1000).find((p) => p.type === 'group')?.value !== ',') return text;
  return format.format(BigInt(text.replaceAll(',', '')));
}

/** A typed whole amount: nothing, a value, or something that isn't one. */
export type Typed = { kind: 'empty' } | { kind: 'ok'; value: Money } | { kind: 'bad' };

export function readAmount(text: string, minorUnits: number): Typed {
  if (text.trim() === '') return { kind: 'empty' };
  try {
    return { kind: 'ok', value: parseWholeAmount(text, minorUnits) };
  } catch (err) {
    if (!(err instanceof DomainError)) throw err;
    return { kind: 'bad' };
  }
}
