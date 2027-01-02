import { billLineCount, hasListPrice, labourOf, withLines, type Bill } from './bill';
import { businessDate } from './business-date';
import { MAX_NOTE_LENGTH, trimmedOrNull } from './desk-text';
import { divRound, toSafeNumber } from './exact';
import { money, mulQty, sub, sum, type Money } from './money';
import { can, type RoleGrant } from './permissions';
import type { Qty } from './quantity';
import { documentNumber } from './sale-document';
import type { VoidContext } from './void';

// A held bill on every counter (POS-08, POS spec §17, W2-71, D-180). What happens to one is told in steps, each a
// signed document of its counter (family P): held, recalled, put back, its pick list printed, billed or deleted. The
// bill's state is always worked out from all its steps, so it comes out the same whatever arrives first. Nothing here
// touches the sale: a held bill moves no stock and no money.

/** What was on the bill when it was held or billed: enough to show it and to tell what came off. */
export interface HeldContent {
  customerId: string | null;
  walkinPhone: string | null;
  lines: { itemId: string; qty: Qty; unitPrice: Money }[];
  labour: { fitterId: string; amount: Money }[];
  /** As the counter showed it. */
  total: Money;
}

export const heldContentOf = (
  bill: Bill,
  of: { customerId: string | null; walkinPhone: string | null; total: Money },
): HeldContent => ({
  customerId: of.customerId,
  walkinPhone: of.walkinPhone,
  lines: bill.lines.map(({ itemId, qty, unitPrice }) => ({ itemId, qty, unitPrice })),
  labour: labourOf(bill).map(({ fitterId, amount }) => ({ fitterId, amount })),
  total: of.total,
});

/** At most 9 digits, as the server keeps a sequence. */
const HELD_NUMBER = /^[A-Z]\d{2,}-P\d{6,9}$/;

/**
 * A held bill's number, as the barcode of its pick list has it (`C03-P000128`: the step that printed it, W2-72, D-181), or
 * null. The whole text and nothing else, in capital or small letters, so a part's code is never taken for one.
 */
export function heldNumber(scanned: string): string | null {
  const number = scanned.trim().toUpperCase();
  return HELD_NUMBER.test(number) ? number : null;
}

/** Why an owner deleted a held bill; the labels are i18n keys `held.reason.<code>`. */
export const HELD_DELETE_REASONS = [
  'customer_did_not_return',
  'parts_did_not_fit',
  'held_by_mistake',
  'other',
] as const;
export type HeldDeleteReason = (typeof HELD_DELETE_REASONS)[number];

interface StepFields {
  id: string;
  userId: string;
  /** Null for a step made in the back office. */
  deviceId: string | null;
  at: string;
}

/** `openingId` names one recall; the step that ends it names it again. `baseId` is the `held` step it was opened from. */
export type HeldStep = StepFields &
  (
    | {
        kind: 'held';
        /** Both null when the bill is held for the first time. */
        openingId: string | null;
        baseId: string | null;
        label: string | null;
        /** Its pick list was printed with the hold. */
        pickList: boolean;
        content: HeldContent;
      }
    | {
        kind: 'recalled';
        openingId: string;
        baseId: string;
        /** The opening it took over. */ takesOver: string | null;
      }
    | { kind: 'put_back'; openingId: string }
    | { kind: 'pick_list' }
    | {
        kind: 'billed';
        openingId: string;
        baseId: string;
        saleId: string;
        saleNumber: string;
        content: HeldContent;
      }
    /** `allowed`: whoever approved it may delete held bills. One who may not changes nothing. */
    | { kind: 'deleted'; allowed: boolean }
  );
type HeldStepOf<K extends HeldStep['kind']> = Extract<HeldStep, { kind: K }>;

export type HeldStatus = 'held' | 'open' | 'billed' | 'deleted';

export interface HeldState {
  status: HeldStatus;
  /** The first hold: the sale counts for this person. */
  first: HeldStepOf<'held'>;
  /** The hold whose content the bill has now. */
  content: HeldStepOf<'held'>;
  pickListAt: string | null;
  /** Who has it open now; null unless `open`. */
  opening: HeldStepOf<'recalled'> | null;
  sale: HeldStepOf<'billed'> | null;
  /** Billed again (two counters, one of them offline): every sale after the first. */
  extraSales: HeldStepOf<'billed'>[];
  deletion: HeldStepOf<'deleted'> | null;
  /** What came off between a recall and the next hold or the sale, since the first hold. */
  off: { count: number; value: Money };
}

const of =
  <K extends HeldStep['kind']>(kind: K) =>
  (s: HeldStep): s is HeldStepOf<K> =>
    s.kind === kind;

/** The holds from the first one to `last`, each made from the one before. */
function holdsTo(
  last: HeldStepOf<'held'>,
  byId: ReadonlyMap<string, HeldStepOf<'held'>>,
): HeldStepOf<'held'>[] {
  const path = new Set([last]);
  for (let s = byId.get(last.baseId ?? ''); s !== undefined && !path.has(s); s = byId.get(s.baseId ?? ''))
    path.add(s);
  return [...path].reverse();
}

/**
 * A held bill from its steps, in the order they arrived; null until its first hold is here. Billed wins over deleted,
 * and deleted over open or held. The order decides only between two of a kind: two sales of one bill, or two counters
 * that changed it from the same hold (the first counts, the other stays in the history).
 */
export function heldState(steps: readonly HeldStep[]): HeldState | null {
  const holds = steps.filter(of('held'));
  const first = holds.find((s) => s.baseId === null);
  if (first === undefined) return null;
  let content = first;
  for (
    let next: HeldStepOf<'held'> | undefined = first;
    next !== undefined;
    next = holds.find((s) => s.baseId === content.id)
  )
    content = next;

  const openings = steps.filter(of('recalled'));
  const ended = new Set(
    steps.flatMap((s) =>
      s.kind === 'recalled' ? (s.takesOver ?? []) : 'openingId' in s ? (s.openingId ?? []) : [],
    ),
  );
  const opening = openings.find((s) => !ended.has(s.openingId)) ?? null;
  const [sale = null, ...extraSales] = steps.filter(of('billed'));
  const deletion = steps.filter(of('deleted')).find((s) => s.allowed) ?? null;
  const status: HeldStatus =
    sale !== null ? 'billed' : deletion !== null ? 'deleted' : opening !== null ? 'open' : 'held';

  const byId = new Map(holds.map((s) => [s.id, s]));
  const path = holdsTo((sale && byId.get(sale.baseId)) ?? content, byId);
  const contents = [...path.map((s) => s.content), ...(sale === null ? [] : [sale.content])];
  const off = contents.flatMap((c, i) => (i === 0 ? [] : takenOff(contents[i - 1]!, c)));

  const printed = steps.flatMap((s) =>
    s.kind === 'pick_list' || (s.kind === 'held' && s.pickList) ? [s.at] : [],
  );
  return {
    status,
    first,
    content,
    pickListAt: printed.sort().at(-1) ?? null,
    opening: status === 'open' ? opening : null,
    sale,
    extraSales,
    deletion: status === 'deleted' ? deletion : null,
    off: { count: off.length, value: sum(off.map((o) => o.value)) },
  };
}

/** One item, or one fitter's Labour Charges, with less on the bill than before; `value` at the prices it was held at. */
export type TakenOff =
  | { kind: 'item'; itemId: string; before: Qty; after: Qty; value: Money }
  | { kind: 'labour'; fitterId: string; before: Money; after: Money; value: Money };

/**
 * What came off a held bill: items first, then Labour Charges, in the bill's order. Counted per item, so a line split
 * in two or a new price takes nothing off, and a part changed for another shows the one that went.
 */
export function takenOff(before: HeldContent, after: HeldContent): TakenOff[] {
  const items = [...new Set(before.lines.map((l) => l.itemId))].flatMap((itemId): TakenOff[] => {
    const lines = before.lines.filter((l) => l.itemId === itemId);
    const qty = lines.reduce((n, l) => n + l.qty, 0);
    const left = after.lines.filter((l) => l.itemId === itemId).reduce((n, l) => n + l.qty, 0);
    if (left >= qty) return [];
    const worth = sum(lines.map((l) => mulQty(l.qty, l.unitPrice)));
    const value = money(toSafeNumber(divRound(BigInt(worth) * BigInt(qty - left), BigInt(qty))));
    return [{ kind: 'item', itemId, before: qty as Qty, after: left as Qty, value }];
  });
  const labour = [...new Set(before.labour.map((l) => l.fitterId))].flatMap((fitterId): TakenOff[] => {
    const charged = (c: HeldContent) =>
      sum(c.labour.filter((l) => l.fitterId === fitterId).map((l) => l.amount));
    const [was, left] = [charged(before), charged(after)];
    return left >= was ? [] : [{ kind: 'labour', fitterId, before: was, after: left, value: sub(was, left) }];
  });
  return [...items, ...labour];
}

/** The server hears from every open counter once a minute; after this long without a word it has no contact. */
export const HELD_CONTACT_MS = 3 * 60_000;

/** Recalling is part of holding: the same permission. */
export const canOpenHeld = (grants: readonly RoleGrant[], branchId: string): boolean =>
  can(grants, 'pos.sale.hold', branchId);

/** Only an owner deletes a held bill, or takes one that is open on a counter with no contact (owner, 2026-12-29). */
export const canDeleteHeld = (grants: readonly RoleGrant[], branchId: string): boolean =>
  can(grants, 'pos.held.delete', branchId);

/** What opening a held bill needs to know: from its state on the server, or its row on a counter. */
export interface HeldNow {
  status: HeldStatus;
  /** The counter whose hold the bill has now: only that one may open it without the server. */
  heldOnDeviceId: string | null;
  openOnDeviceId: string | null;
}

export type HeldOpenProblem =
  | 'not_permitted'
  | 'billed'
  | 'deleted'
  /** Open on another counter the server hears from. */
  | 'open_elsewhere'
  /** Open on a counter with no contact: an owner's PIN takes it over. */
  | 'needs_owner'
  | 'approver_not_permitted'
  /** Held on a counter with no contact, which may have opened it since: a warning, then it opens. */
  | 'holder_offline';

/** May this counter open the bill now? The server's answer; the first problem, in a fixed order, or null. */
export function heldOpenProblem(input: {
  held: HeldNow;
  /** The counter that asks. */
  deviceId: string;
  branchId: string;
  grants: readonly RoleGrant[];
  /** Who entered their PIN to take it over; null when nobody did. */
  approverGrants: readonly RoleGrant[] | null;
  /** The person has seen the warning that the holding counter is offline. */
  warned: boolean;
  /** Whether the server hears from a counter. */
  inContact: (deviceId: string) => boolean;
}): HeldOpenProblem | null {
  const { held, deviceId, branchId } = input;
  if (!canOpenHeld(input.grants, branchId)) return 'not_permitted';
  if (held.status === 'billed' || held.status === 'deleted') return held.status;
  if (held.openOnDeviceId !== null) {
    if (held.openOnDeviceId === deviceId) return null;
    if (input.inContact(held.openOnDeviceId)) return 'open_elsewhere';
    if (input.approverGrants === null) return 'needs_owner';
    return canDeleteHeld(input.approverGrants, branchId) ? null : 'approver_not_permitted';
  }
  const elsewhere = held.heldOnDeviceId !== null && held.heldOnDeviceId !== deviceId;
  return elsewhere && !input.warned && !input.inContact(held.heldOnDeviceId!) ? 'holder_offline' : null;
}

/** The same without the server: a counter opens only what it held itself, or has open already (owner, 2026-12-29). */
export function heldOfflineProblem(
  held: HeldNow,
  deviceId: string,
): 'billed' | 'deleted' | 'open_elsewhere' | 'needs_internet' | null {
  if (held.status === 'billed' || held.status === 'deleted') return held.status;
  if (held.openOnDeviceId !== null) return held.openOnDeviceId === deviceId ? null : 'open_elsewhere';
  return held.heldOnDeviceId === deviceId ? null : 'needs_internet';
}

/** The last line of a recalled bill stays: the bill is put back, or an owner deletes it (owner, 2026-12-29). */
export const lastHeldLine = (bill: Bill): boolean => billLineCount(bill) <= 1;

export interface PriceSince {
  lineId: string;
  itemId: string;
  was: Money;
  now: Money;
}

/**
 * The lines still at the list price they were added at, whose list price is another now. `prices` gives each item's
 * price in the bill's tier; an item without one keeps its price, and so does a price typed by hand.
 */
export const pricesSince = (bill: Bill, prices: Readonly<Record<string, Money | null>>): PriceSince[] =>
  bill.lines.flatMap((l) => {
    const now = prices[l.itemId] ?? null;
    return hasListPrice(now) && l.unitPrice === l.list && l.rate === undefined && now !== l.list
      ? [{ lineId: l.id, itemId: l.itemId, was: l.unitPrice, now }]
      : [];
  });

/** Those lines at today's list price (the salesman's choice after a recall); every other line stays as it was held. */
export function withTodaysPrices(bill: Bill, since: readonly PriceSince[]): Bill {
  const now = new Map(since.map((p) => [p.lineId, p.now]));
  return withLines(
    bill,
    bill.lines.map((l) => {
      const price = now.get(l.id);
      return price === undefined ? l : { ...l, list: price, unitPrice: price, approval: null };
    }),
  );
}

export type HeldDeleteCheck =
  | { ok: true; reason: HeldDeleteReason; note: string | null }
  | { ok: false; problem: 'not_permitted' | 'reason_required' | 'note_required' | 'note_too_long' };

/** May this person delete a held bill, for this reason? The first problem, in a fixed order. */
export function checkHeldDelete(input: {
  approverGrants: readonly RoleGrant[];
  branchId: string;
  reason: HeldDeleteReason | null;
  note: string | null;
}): HeldDeleteCheck {
  if (!canDeleteHeld(input.approverGrants, input.branchId)) return { ok: false, problem: 'not_permitted' };
  if (input.reason === null) return { ok: false, problem: 'reason_required' };
  const note = trimmedOrNull(input.note);
  if (input.reason === 'other' && note === null) return { ok: false, problem: 'note_required' };
  if (note !== null && [...note].length > MAX_NOTE_LENGTH) return { ok: false, problem: 'note_too_long' };
  return { ok: true, reason: input.reason, note };
}

/** What a step says, by kind, as its counter writes it. */
export type HeldStepBody =
  | {
      kind: 'held';
      openingId: string | null;
      baseId: string | null;
      label: string | null;
      pickList: boolean;
      content: HeldContent;
      /** The counter's open bill, for the counter that opens it next; the server only passes it on. */
      bill: Record<string, unknown>;
    }
  | {
      kind: 'recalled';
      openingId: string;
      baseId: string;
      takesOver: string | null;
      /** Whose PIN took it over from a counter with no contact. */
      approvedBy: string | null;
    }
  | { kind: 'put_back'; openingId: string }
  | { kind: 'pick_list' }
  | {
      kind: 'billed';
      openingId: string;
      baseId: string;
      saleId: string;
      saleNumber: string;
      content: HeldContent;
    }
  | { kind: 'deleted'; approvedBy: string; reason: HeldDeleteReason; note: string | null };

/** `HeldStepV1` in `@erp/contracts` is its wire schema (sync spec §6). */
export type HeldStepDocument = {
  version: 1;
  id: string;
  family: 'P';
  seq: number;
  number: string;
  heldBillId: string;
  deviceId: string;
  branchId: string;
  userId: string;
  createdAt: string;
  businessDate: string;
  clientVersion: string;
} & HeldStepBody;

export function buildHeldStep(input: {
  heldBillId: string;
  userId: string;
  body: HeldStepBody;
  context: VoidContext;
}): HeldStepDocument {
  const c = input.context;
  return {
    version: 1,
    id: c.id,
    family: 'P',
    seq: c.seq,
    number: documentNumber(c.deviceCode, 'P', c.seq),
    heldBillId: input.heldBillId,
    deviceId: c.deviceId,
    branchId: c.branchId,
    userId: input.userId,
    createdAt: new Date(c.createdAtMs).toISOString(),
    businessDate: businessDate(c.createdAtMs, c.timeZone, c.cutoffHour),
    clientVersion: c.clientVersion,
    ...input.body,
  };
}
