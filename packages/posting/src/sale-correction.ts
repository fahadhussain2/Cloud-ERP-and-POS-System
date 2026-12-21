import { add, divRound, money, negate, qty, sum, type Money, type PaymentMethodCode } from '@erp/domain';

import { bankAccount, dated, guarded, roleOf, stockState, Unposted } from './build';
import { averageAfterIssue, costOf, settleShortfall } from './cost';
import { addDays } from './dates';
import { Entry } from './sale';
import type {
  LedgerState,
  PartyEntry,
  PostingContext,
  PostingResult,
  PostingRole,
  PostingReturnCorrection,
  PostingSale,
  PostingSaleCorrection,
  PostingSaleLine,
  StockMovement,
} from './types';

// A bill corrected in the back office (posting rules §4.6, W2-50, D-159): one entry, dated the correction's own
// business date, that takes the books from the version replaced to the new one and nothing else.
// - Money: what each version's tenders, sales, discount, rounding, tax and Labour Charges posted, the new one less the
//   old one, account by account and party by party (cash in transit, each bank, each customer's AR, each fitter). A
//   give-back is a negative payment of the new version, so a bank that received the money anyway and gave it back by
//   transfer is credited, and one given back in cash at the desk nets to nothing.
// - Stock, item by item: pieces taken off come back at the cost they went out at (`out`, their share of it), settling
//   a shortfall first (D-124); pieces added go out at the average (INV-01), flagged with no cost or below zero.
// - A return or exchange (posting rules §4.7, W2-54, D-164) posts the same way, with its returned pieces: the refund's
//   difference to SALES_RETURNS; pieces taken off leave at the cost they came back at (`back`, their share of it),
//   pieces added come back at the original line's cost (D-044), and pieces moved between Shop and Damaged are a
//   transfer at the cost they came in at, with no entry.
// Never throws for a business reason.

/** What `quantity` of `out` is worth: its share, all of it when every piece comes back. */
const shareOf = (value: Money, part: number, whole: number): Money =>
  part >= whole ? value : money(Number(divRound(BigInt(value) * BigInt(part), BigInt(whole))));
const perPiece = (value: Money, quantity: number): Money =>
  money(Number(divRound(BigInt(value) * 1000n, BigInt(quantity))));

/**
 * What a bill's versions took out of stock, by item: pieces and value from their stock movements, cost corrections
 * (no pieces) left out. Read from the stored movements when posting live, from the replayed ones in a rebuild.
 */
export function saleOut(
  movements: readonly { itemId: string; qtyDelta: number; valueDelta: number }[],
): PostingSaleCorrection['out'] {
  const out: PostingSaleCorrection['out'] = {};
  for (const m of movements) {
    if (m.qtyDelta === 0) continue;
    const o = out[m.itemId] ?? { qty: qty(0), value: money(0) };
    out[m.itemId] = { qty: qty(o.qty - m.qtyDelta), value: money(o.value - m.valueDelta) };
  }
  return out;
}

/**
 * What a line of a corrected version cost, for a return of it (W2-50, D-044): what the bill's versions took out of
 * the item, value over pieces, from the sale's and its corrections' movements (stored, or replayed in a rebuild).
 * Undefined while none of them is posted; at 0 with no average when nothing is out or none of it had a cost.
 */
export function correctedLineCost(
  itemId: string,
  movements: readonly { itemId: string; qtyDelta: number; valueDelta: number; avgCostAfter: Money | null }[],
): { unitCost: Money; avgCostAfter: Money | null } | undefined {
  const own = movements.filter((m) => m.itemId === itemId && m.qtyDelta !== 0);
  if (own.length === 0) return undefined;
  const out = saleOut(own)[itemId];
  if (out === undefined || out.qty <= 0 || own.every((m) => m.avgCostAfter === null))
    return { unitCost: money(0), avgCostAfter: null };
  const unit = perPiece(out.value, out.qty);
  return { unitCost: unit, avgCostAfter: unit };
}

export function postSaleCorrection(
  doc: PostingSaleCorrection | PostingReturnCorrection,
  context: PostingContext,
  state: LedgerState,
): PostingResult {
  return guarded(() => {
    const { previous, current } = doc;
    const role = (r: PostingRole) => roleOf(context, r);
    const { entryDate, exceptions } = dated(current.businessDate, context);
    const tender = (m: PaymentMethodCode, bank: string | null): string => {
      if (m === 'cash') return role('CASH_IN_TRANSIT');
      if (m === 'on_account') return role('AR_CONTROL');
      const banked = bankAccount(context, bank);
      if (banked !== null) return banked;
      const id = context.accounts.methods[m];
      if (id === undefined || id === null) throw new Unposted({ code: 'method_unmapped', method: m });
      return id;
    };

    // Money, as each version posts it (posting rules §4.1): the old one turned around, the new one as it is.
    const entry = new Entry();
    const owed = new Map<string, Money>();
    const payments = (v: PostingSale, sign: 1 | -1) => {
      for (const p of v.payments) {
        const amount = money(sign * p.amount);
        if (p.method === 'on_account') {
          if (v.customerId === null) throw new Unposted({ code: 'on_account_without_customer' });
          entry.add(tender(p.method, null), amount, v.customerId);
          owed.set(v.customerId, add(owed.get(v.customerId) ?? money(0), amount));
        } else entry.add(tender(p.method, p.bankAccountId ?? null), amount);
      }
    };
    payments(previous, -1);
    payments(current, 1);
    const sold = (v: PostingSale) => sum(v.lines.filter((l) => l.qty > 0).map((l) => l.lineTotal));
    const diff = (r: PostingRole, amount: number) => {
      if (amount !== 0) entry.add(role(r), money(amount));
    };
    diff('SALES', sold(previous) - sold(current));
    // A return's refunds (W2-54): returned lines debit SALES_RETURNS at their refund, as posting rules §4.2.
    const refunds = (v: PostingSale) => negate(sum(v.lines.filter((l) => l.qty < 0).map((l) => l.lineTotal)));
    diff('SALES_RETURNS', refunds(current) - refunds(previous));
    diff('SALES_DISCOUNT', current.amounts.billDiscount - previous.amounts.billDiscount);
    diff('ROUNDING', previous.amounts.rounding - current.amounts.rounding);
    diff('TAX_PAYABLE', previous.amounts.taxTotal - current.amounts.taxTotal);
    // Labour Charges (W2-39): the fitter's money, per fitter; removed after he was paid, his balance goes below 0.
    const fitters = new Map<string, Money>();
    const labour = (v: PostingSale, sign: 1 | -1) => {
      for (const l of v.labour ?? []) {
        if (l.amount === 0) continue;
        entry.add(role('LABOUR_PAYABLE'), money(-sign * l.amount), l.fitterId);
        if (l.fitterId !== null)
          fitters.set(l.fitterId, add(fitters.get(l.fitterId) ?? money(0), money(sign * l.amount)));
      }
    };
    labour(previous, -1);
    labour(current, 1);
    // A version that doesn't add up (a counter bug, D-094): its difference waits on SUSPENSE, as a sale's does.
    const difference = entry.balance();
    if (difference !== 0) entry.add(role('SUSPENSE'), negate(difference));

    // Stock, item by item, in the old version's order and then the new one's.
    const piecesOf = (v: PostingSale) => {
      const m = new Map<string, { qty: number; lineId: string; locationId: string }>();
      for (const l of v.lines) {
        if (l.qty <= 0) continue;
        const was = m.get(l.itemId);
        m.set(
          l.itemId,
          was ? { ...was, qty: was.qty + l.qty } : { qty: l.qty, lineId: l.id, locationId: l.locationId },
        );
      }
      return m;
    };
    const before = piecesOf(previous);
    const after = piecesOf(current);
    const s = stockState(state);
    const movements: StockMovement[] = [];
    const flagged = new Set<string>();
    const noCost = (itemId: string) => {
      if (flagged.has(itemId)) return;
      flagged.add(itemId);
      exceptions.push({ kind: 'no_cost', details: { itemId } });
    };
    let toInventory = money(0);
    let toCogs = money(0);
    for (const itemId of new Set([...before.keys(), ...after.keys()])) {
      const b = before.get(itemId);
      const a = after.get(itemId);
      const was = b?.qty ?? 0;
      const now = a?.qty ?? 0;
      if (was > now) {
        // Back at the cost it went out at (D-044, as a void and a returned line), its share of what went out.
        const back = qty(was - now);
        const line = b!;
        const went = doc.out[itemId];
        const costNow = s.costNow(itemId);
        const value =
          went !== undefined && went.qty > 0
            ? shareOf(went.value, back, went.qty)
            : costOf(back, costNow.avgCost);
        if (went === undefined && costNow.avgCost === null) noCost(itemId);
        const { after: cost, correction } = settleShortfall(costNow, { qty: back, value });
        s.costs[itemId] = cost;
        s.move(line.locationId, itemId, back);
        const at = { sourceLineId: line.lineId, itemId, locationId: line.locationId };
        movements.push({
          ...at,
          qtyDelta: back,
          unitCost: perPiece(value, back),
          valueDelta: value,
          avgCostAfter: cost.avgCost,
        });
        if (correction !== 0)
          movements.push({
            ...at,
            qtyDelta: qty(0),
            unitCost: money(0),
            valueDelta: negate(correction),
            avgCostAfter: cost.avgCost,
          });
        toInventory = money(toInventory + value - correction);
        toCogs = money(toCogs - value + correction);
      } else if (now > was) {
        // Out at the average, as a sale (INV-01); never blocked, flagged when the shelf crosses below 0 (INV-03).
        const going = qty(now - was);
        const line = a!;
        const costNow = s.costNow(itemId);
        if (costNow.avgCost === null) noCost(itemId);
        const value = costOf(going, costNow.avgCost);
        s.costs[itemId] = { avgCost: costNow.avgCost, onHand: qty(costNow.onHand - going) };
        const shelf = s.move(line.locationId, itemId, qty(0));
        const balance = s.move(line.locationId, itemId, qty(0 - going));
        movements.push({
          sourceLineId: line.lineId,
          itemId,
          locationId: line.locationId,
          qtyDelta: qty(0 - going),
          unitCost: costNow.avgCost ?? money(0),
          valueDelta: negate(value),
          avgCostAfter: costNow.avgCost,
        });
        if (shelf >= 0 && balance < 0)
          exceptions.push({
            kind: 'negative_stock',
            details: { itemId, locationId: line.locationId, balance },
          });
        toInventory = money(toInventory - value);
        toCogs = money(toCogs + value);
      }
    }

    // Returned pieces (W2-54), original line by original line, location by location.
    const came = new Map<string, { qty: number; value: Money }>(
      Object.entries('back' in doc ? doc.back : {}),
    );
    /** `q` of what came back at `at`: its share of what the versions brought there, else the average now. */
    const takeBack = (at: string, itemId: string, q: number): Money => {
      const c = came.get(at);
      if (c === undefined || c.qty <= 0) {
        const now = s.costNow(itemId);
        if (now.avgCost === null) noCost(itemId);
        return costOf(qty(q), now.avgCost);
      }
      const value = shareOf(c.value, q, c.qty);
      came.set(at, { qty: c.qty - q, value: money(c.value - value) });
      return value;
    };
    const move = (
      line: PostingSaleLine,
      locationId: string,
      delta: number,
      value: Money,
      avg: Money | null,
    ) => {
      const shelf = s.move(locationId, line.itemId, qty(0));
      const balance = s.move(locationId, line.itemId, qty(delta));
      movements.push({
        sourceLineId: line.id,
        itemId: line.itemId,
        locationId,
        qtyDelta: qty(delta),
        unitCost: perPiece(value, Math.abs(delta)),
        valueDelta: delta < 0 ? negate(value) : value,
        avgCostAfter: avg,
      });
      if (delta < 0 && shelf >= 0 && balance < 0)
        exceptions.push({ kind: 'negative_stock', details: { itemId: line.itemId, locationId, balance } });
    };
    const keyOf = (l: PostingSaleLine) => l.originalLineId ?? `item:${l.itemId}`;
    const returnedOf = (v: PostingSale) => {
      const m = new Map<string, Map<string, { qty: number; line: PostingSaleLine }>>();
      for (const l of v.lines) {
        if (l.qty >= 0) continue;
        const byPlace = m.get(keyOf(l)) ?? new Map<string, { qty: number; line: PostingSaleLine }>();
        const was = byPlace.get(l.locationId);
        byPlace.set(l.locationId, { qty: (was?.qty ?? 0) - l.qty, line: was?.line ?? l });
        m.set(keyOf(l), byPlace);
      }
      return m;
    };
    const backBefore = returnedOf(previous);
    const backAfter = returnedOf(current);
    for (const key of new Set([...backBefore.keys(), ...backAfter.keys()])) {
      const b = backBefore.get(key);
      const a = backAfter.get(key);
      const fewer: { at: string; qty: number; line: PostingSaleLine }[] = [];
      const more: { at: string; qty: number; line: PostingSaleLine }[] = [];
      for (const at of new Set([...(b?.keys() ?? []), ...(a?.keys() ?? [])])) {
        const was = b?.get(at)?.qty ?? 0;
        const now = a?.get(at)?.qty ?? 0;
        if (was > now) fewer.push({ at, qty: was - now, line: b!.get(at)!.line });
        else if (now > was) more.push({ at, qty: now - was, line: a!.get(at)!.line });
      }
      // Moved between Shop and Damaged (the condition): a transfer at the cost it came in at, no entry (§5.4).
      while (fewer.length > 0 && more.length > 0) {
        const f = fewer[0]!;
        const m = more[0]!;
        const q = Math.min(f.qty, m.qty);
        const value = takeBack(`${key} ${f.at}`, f.line.itemId, q);
        const avg = s.costNow(f.line.itemId).avgCost;
        move(f.line, f.at, -q, value, avg);
        move(m.line, m.at, q, value, avg);
        f.qty -= q;
        m.qty -= q;
        if (f.qty === 0) fewer.shift();
        if (m.qty === 0) more.shift();
      }
      // Taken off: out at the cost it came back at (D-044, as a voided return), the average without them.
      for (const f of fewer) {
        const itemId = f.line.itemId;
        const value = takeBack(`${key} ${f.at}`, itemId, f.qty);
        const cost = averageAfterIssue(s.costNow(itemId), {
          qty: qty(f.qty),
          unitCost: perPiece(value, f.qty),
        });
        s.costs[itemId] = cost;
        move(f.line, f.at, -f.qty, value, cost.avgCost);
        toInventory = money(toInventory - value);
        toCogs = money(toCogs + value);
      }
      // Added: in at the original line's cost (D-044), or the average without one; settling a shortfall (D-124).
      for (const m of more) {
        const itemId = m.line.itemId;
        const costNow = s.costNow(itemId);
        const unit = m.line.returnUnitCost ?? costNow.avgCost;
        if (unit === null) noCost(itemId);
        const value = costOf(qty(m.qty), unit);
        const { after: cost, correction } = settleShortfall(costNow, { qty: qty(m.qty), value });
        s.costs[itemId] = cost;
        move(m.line, m.at, m.qty, value, cost.avgCost);
        if (correction !== 0)
          movements.push({
            sourceLineId: m.line.id,
            itemId,
            locationId: m.at,
            qtyDelta: qty(0),
            unitCost: money(0),
            valueDelta: negate(correction),
            avgCostAfter: cost.avgCost,
          });
        toInventory = money(toInventory + value - correction);
        toCogs = money(toCogs - value + correction);
      }
    }
    if (toCogs !== 0) entry.add(role('COGS'), toCogs);
    if (toInventory !== 0) entry.add(role('INVENTORY'), toInventory);

    const partyEntries: PartyEntry[] = [];
    for (const [partyId, amount] of owed)
      if (amount !== 0)
        partyEntries.push({
          partyId,
          role: 'customer',
          amount,
          dueDate: amount > 0 ? addDays(entryDate, context.customer?.paymentTermsDays ?? 0) : entryDate,
        });
    for (const [partyId, amount] of fitters)
      if (amount !== 0) partyEntries.push({ partyId, role: 'fitter', amount, dueDate: entryDate });

    return {
      ok: true,
      posting: {
        entryDate,
        journal: {
          branchId: current.branchId,
          memo: `${current.number} ${previous.number}`,
          lines: entry.journalLines(),
        },
        movements,
        partyEntries,
        exceptions,
        state: { costs: s.costs, balances: s.balances },
      },
    };
  });
}
