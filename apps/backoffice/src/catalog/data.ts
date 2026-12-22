import type { CatalogLookups } from '@erp/contracts';
import { parseMoney, parseQty } from '@erp/domain';
import { plainAmount } from '@erp/ui';
import type { TFunction } from 'i18next';
import { useCallback, useState } from 'react';

import type { Api } from '../api';
import { useLoad, type Load } from '../ui/load';

// What the catalog screens share (W1-15): the lookups (categories, units, brands, tiers, the shop's money format, what
// this person may do), the text of a refusal, and money and quantities to and from the fields (CLAUDE.md rule 1:
// integers only; rule 10: the shop's money format).

/**
 * The lookups, as a load (W2-44 part C): a failure says so, never endless loading. `reload` reads them again (a new
 * category); the last ones stay meanwhile.
 */
export function useLookups(api: Api): {
  lookups: CatalogLookups | null;
  load: Load<CatalogLookups>;
  reload: () => void;
} {
  const [version, setVersion] = useState(0);
  const load = useLoad<CatalogLookups>(api, '/api/catalog/lookups', version);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { lookups: load.data, load, reload };
}

/** A problem's row from its place on the form (W2-24): `identifiers.2` or `vehicles.0.yearTo` → 2, 0. */
const rowOf = (at: string) => {
  const m = /^(?:identifiers|vehicles)\.(\d+)/.exec(at);
  return m ? Number(m[1]) : null;
};

/** The words for a refusal from the catalog API: each problem, a stale save with who saved, or the generic error. */
export function catalogRefusal(t: TFunction, exists: (key: string) => boolean, body: unknown): string {
  const b = body as {
    error?: string;
    // W2-24: each problem at its place; `code_taken` and `barcode_taken` (with the item that has it) too.
    problems?: (string | { code: string; at: string; item?: string })[];
    by?: string;
    code?: string;
  } | null;
  if (b?.error === 'invalid' && b.problems?.length)
    return b.problems
      .map((p) => {
        const code = typeof p === 'string' ? p : p.code;
        const at = typeof p === 'string' ? null : rowOf(p.at);
        const row = at === null ? null : at + 1;
        const item = typeof p === 'object' && 'item' in p ? p.item : undefined;
        const text = exists(`catalog.problems.${code}`)
          ? t(`catalog.problems.${code}`)
          : exists(`catalog.errors.${code}`)
            ? t(`catalog.errors.${code}`, { code: item })
            : code;
        return row === null ? text : t('catalog.problems.row', { row, text });
      })
      .join(' ');
  if (b?.error === 'stale') return t('catalog.errors.stale', { by: b.by ?? t('catalog.errors.someone') });
  if (b?.error === 'barcode_taken') return t('catalog.errors.barcode_taken', { code: b.code });
  if (b?.error && exists(`catalog.errors.${b.error}`)) return t(`catalog.errors.${b.error}`);
  return t('app.error');
}

/** Paisa as a field shows it ("" for none). */
export const moneyText = (minor: number | null, minorUnits: number) =>
  minor === null ? '' : plainAmount(minor, minorUnits);

/** A money field's text as paisa: null when empty, undefined when not a number. */
export function moneyValue(text: string, minorUnits: number): number | null | undefined {
  if (text.trim() === '') return null;
  try {
    return parseMoney(text.trim(), minorUnits);
  } catch {
    return undefined;
  }
}

/** Thousandths as a field shows them: 2500 → "2.5", 2000 → "2" ("" for none). */
export function qtyText(t: number | null): string {
  if (t === null) return '';
  const sign = t < 0 ? '-' : '';
  const a = Math.abs(t);
  const rest = String(a % 1000)
    .padStart(3, '0')
    .replace(/0+$/, '');
  return `${sign}${Math.floor(a / 1000)}${rest ? `.${rest}` : ''}`;
}

/** A quantity field's text as thousandths: null when empty, undefined when not a number. */
export function qtyValue(text: string): number | null | undefined {
  if (text.trim() === '') return null;
  try {
    return parseQty(text.trim());
  } catch {
    return undefined;
  }
}

/** Basis points as a percentage for a field: 500 → "5", 250 → "2.5" ("" for none). */
export const percentText = (bp: number | null) => (bp === null ? '' : String(bp / 100));

/** A percentage field as basis points: null when empty, undefined when not 0–100 with at most 2 decimals. */
export function percentValue(text: string): number | null | undefined {
  const s = text.trim();
  if (s === '') return null;
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return undefined;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bp <= 10_000 ? bp : undefined;
}

/** A select's value for "none". */
export const NONE = '';
