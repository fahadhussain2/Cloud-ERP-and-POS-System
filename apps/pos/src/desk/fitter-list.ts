import { money, negate, type FitterToPay, type Money } from '@erp/domain';

// The fitters at the cash desk (W2-68, D-176, cash desk spec §9), as the Fitters tab and Cash out both show them. What
// each can be paid is the domain's answer (`fittersToPay`); here they are only put in order.

export const FITTER_GROUPS = ['toPay', 'owes', 'waiting', 'nothing'] as const;
export type FitterGroup = (typeof FITTER_GROUPS)[number];

/** What moves now: what they can be paid, or what they owe the shop. */
export const mostOf = (f: FitterToPay): Money => (f.owed < 0 ? negate(f.owed) : f.payableNow);

/** What can be paid on top of it once their bills' cash is in. */
export const laterOf = (f: FitterToPay): Money => money(Math.max(0, f.owed - f.payableNow));

export const groupOf = (f: FitterToPay): FitterGroup =>
  f.payableNow > 0 ? 'toPay' : f.owed < 0 ? 'owes' : laterOf(f) > 0 ? 'waiting' : 'nothing';

/** Who can be paid now first; within a group by code, as they come. Empty groups are left out. */
export const fitterGroups = (fitters: readonly FitterToPay[]) =>
  FITTER_GROUPS.map((group) => ({ group, fitters: fitters.filter((f) => groupOf(f) === group) })).filter(
    (g) => g.fitters.length > 0,
  );
