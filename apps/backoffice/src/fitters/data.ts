import type { FitterLookups } from '@erp/contracts';
import { formatMoney } from '@erp/ui';
import type { TFunction } from 'i18next';

import type { Api } from '../api';
import { useLoad, type Load } from '../ui/load';

// What the fitter screens and Sales settings share (W2-39, D-149): the shop's money format and business date, and the
// words for a refusal from the fitters API.

/** The lookups, as a load (W2-44 part C): a failure says so, never endless loading. */
export function useFitterLookups(api: Api): Load<FitterLookups> {
  return useLoad<FitterLookups>(api, '/api/fitters/lookups');
}

/** The words for a refusal from the fitters API; `money` formats an open balance. */
export function fitterRefusal(t: TFunction, body: unknown, money?: FitterLookups['money']): string {
  const b = body as { error?: string; by?: string | null; balance?: number } | null;
  if (b?.error === 'stale') return t('fitters.errors.stale', { by: b.by ?? t('fitters.errors.someone') });
  if (b?.error === 'balance_open' && b.balance !== undefined && money)
    return t('fitters.errors.balance_open', { amount: formatMoney(b.balance, money) });
  const key = `fitters.errors.${b?.error ?? 'failed'}`;
  return t(key) !== key ? t(key) : t('fitters.errors.failed');
}
