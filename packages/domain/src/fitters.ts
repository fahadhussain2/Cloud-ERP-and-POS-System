import { money, type Money } from './money';

// What the shop owes each fitter and can pay him now (W2-39, D-149, owner answer 1). A bill's Labour Charges are the
// fitter's money; the desk pays him from the drawer, never more than he can be paid now: his balance less the Labour
// Charges whose bill's cash hasn't reached the desk yet. The desk panel and the back-office list both show these
// figures; only the desk refuses a payment above them (`checkCashMovement`). A bill corrected in the back office (W2-50,
// D-159) comes as a new version: its labour lines here are the difference from the version it replaces, and it is no
// new job. A fitter whose charge came off after they were paid owes the shop (owed below 0) and may pay it back.

/** A fitter as pulled (sync spec §3). */
export interface FitterInfo {
  partyId: string;
  code: string;
  name: string;
  active: boolean;
}

/** A labour line of today's bills: `amount` + charged, − refunded; `waiting` = its bill's cash is still to come. */
export interface FitterLabour {
  fitterId: string;
  documentId: string;
  amount: Money;
  waiting: boolean;
  /** A corrected bill's version (W2-50): `amount` is the difference from the version it replaces; no new job. */
  correction?: boolean;
}

/** A fitter payment of today: one not yet synced isn't in the server's balance. */
export interface FitterPaid {
  fitterId: string;
  amount: Money;
  at: string;
  synced: boolean;
  /** Cash the fitter paid back to the shop (W2-50), not a payment to them. */
  back?: boolean;
}

export interface FittersToPayInput {
  fitters: readonly FitterInfo[];
  /** The server's balance per fitter (what the shop owes him), from the synced bills and payments. */
  balances: Readonly<Record<string, Money>>;
  labour: readonly FitterLabour[];
  payments: readonly FitterPaid[];
}

export interface FitterToPay {
  partyId: string;
  code: string;
  name: string;
  /** What the shop owes them: the balance less payments not yet synced, plus pay backs not yet synced; below 0 = they owe the shop. */
  owed: Money;
  /** Labour Charges on bills whose cash is still to come to the desk (a refund is never waiting). */
  waiting: Money;
  /** What the desk may pay him now: owed − waiting, never below 0. */
  payableNow: Money;
  /** Today's bills they were charged on (a refund or a correction is not a job). */
  jobs: number;
  paidToday: Money;
  lastPaidAt: string | null;
}

/** What the shop owes a fitter now: the server's balance, less the payments it doesn't know yet. */
const owedTo = (input: FittersToPayInput, fitterId: string): number =>
  input.payments
    .filter((p) => p.fitterId === fitterId && !p.synced)
    .reduce((t, p) => t + (p.back === true ? p.amount : 0 - p.amount), input.balances[fitterId] ?? 0);

/**
 * Per fitter with something today or anything owed (an inactive one too, while he is owed), by code: owed, waiting,
 * payable now, jobs and today's payments.
 */
export function fittersToPay(input: FittersToPayInput): FitterToPay[] {
  const rows: FitterToPay[] = [];
  for (const f of input.fitters) {
    const labour = input.labour.filter((l) => l.fitterId === f.partyId);
    const paid = input.payments.filter((p) => p.fitterId === f.partyId);
    const paidOut = paid.filter((p) => p.back !== true);
    const owed = owedTo(input, f.partyId);
    if (labour.length === 0 && paid.length === 0 && owed === 0) continue;
    const waiting = labour.filter((l) => l.waiting && l.amount > 0).reduce((t, l) => t + l.amount, 0);
    const last = paidOut.reduce<string | null>((t, p) => (t === null || p.at > t ? p.at : t), null);
    rows.push({
      partyId: f.partyId,
      code: f.code,
      name: f.name,
      owed: money(owed),
      waiting: money(waiting),
      payableNow: money(Math.max(0, owed - waiting)),
      jobs: new Set(labour.filter((l) => l.amount > 0 && l.correction !== true).map((l) => l.documentId))
        .size,
      paidToday: money(paidOut.reduce((t, p) => t + p.amount, 0)),
      lastPaidAt: last,
    });
  }
  // Party codes are unique, so no two rows compare equal.
  return rows.sort((a, b) => (a.code < b.code ? -1 : 1));
}

/** One bill in a fitter's day: a job, what a return took off again, or what a correction changed. */
export interface FitterDayLine {
  documentId: string;
  kind: 'job' | 'refund' | 'correction';
  /** Below 0 = taken off. */
  amount: Money;
  /** Its bill's cash is still to come. */
  waiting: boolean;
}

/** What makes up what the shop owes a fitter: lines + from before − paid today + paid back today = owed. */
export interface FitterDay {
  /** In the order they came in. */
  lines: FitterDayLine[];
  /** What the lines and today's payments don't explain: left from another day; below 0 = they owed the shop. */
  fromBefore: Money;
  paidToday: Money;
  paidBack: Money;
}

/** One fitter's day at the desk (W2-68, D-176), from the same figures as `fittersToPay`, so the two always agree. */
export function fitterDay(input: FittersToPayInput, fitterId: string): FitterDay {
  const lines = new Map<string, FitterDayLine>();
  for (const l of input.labour) {
    if (l.fitterId !== fitterId || l.amount === 0) continue;
    const kind = l.correction === true ? 'correction' : l.amount > 0 ? 'job' : 'refund';
    // Two charges on one bill are one line; what the same bill takes off is another.
    const key = `${l.documentId} ${kind} ${l.amount > 0}`;
    lines.set(key, {
      documentId: l.documentId,
      kind,
      amount: money((lines.get(key)?.amount ?? 0) + l.amount),
      waiting: l.waiting && l.amount > 0,
    });
  }
  const paid = (back: boolean) =>
    input.payments
      .filter((p) => p.fitterId === fitterId && (p.back === true) === back)
      .reduce((t, p) => t + p.amount, 0);
  const [paidToday, paidBack] = [paid(false), paid(true)];
  const all = [...lines.values()];
  const today = all.reduce((t, l) => t + l.amount, 0);
  return {
    lines: all,
    fromBefore: money(owedTo(input, fitterId) - today + paidToday - paidBack),
    paidToday: money(paidToday),
    paidBack: money(paidBack),
  };
}
