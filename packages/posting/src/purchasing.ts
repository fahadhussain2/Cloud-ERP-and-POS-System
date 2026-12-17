import {
  add,
  divRound,
  money,
  mulQty,
  negate,
  qty,
  receiptVersionChanges,
  sum,
  type Money,
  type Qty,
} from '@erp/domain';

import { credit, debit, dated, guarded, placeOf, roleOf, signed, stockState } from './build';
import { averageAfterValue, costOf, settleShortfall } from './cost';
import type {
  JournalLine,
  LastPurchase,
  LedgerState,
  PartyEntry,
  PostingContext,
  PostingGoodsReceipt,
  PostingPurchaseReturn,
  PostingReceiptAmendment,
  PostingResult,
  PostingReturnAmendment,
  PostingSupplierPayment,
  StockMovement,
} from './types';

// Purchasing in the books (posting rules §5.1, §5.2, §6; W1-16): a goods receipt (stock at each line's exact net
// value, the average from that value, the supplier's bill, paid by bank or not), a purchase return (out at the
// average, the difference to purchase price variance) and a supplier payment by bank. Never throws for a business
// reason.

/** Dr INVENTORY Σ values, Cr AP_CONTROL (the supplier) the total; paid with it also Dr AP_CONTROL / Cr the bank or CASH_SAFE. */
export function postGoodsReceipt(
  receipt: PostingGoodsReceipt,
  context: PostingContext,
  state: LedgerState,
): PostingResult {
  return guarded(() => {
    const values = sum(receipt.lines.map((l) => l.value));
    if (values !== receipt.total) return { ok: false, error: { code: 'total_mismatch' } };
    const inventory = roleOf(context, 'INVENTORY');
    const ap = roleOf(context, 'AP_CONTROL');
    const bank = receipt.paidFrom === null ? null : placeOf(context, receipt.paidFrom);
    const { entryDate, exceptions } = dated(receipt.businessDate, context);

    const s = stockState(state);
    const movements: StockMovement[] = [];
    const last = new Map<string, LastPurchase>();
    let corrections = money(0);
    for (const l of receipt.lines) {
      const { after, correction } = settleShortfall(s.costNow(l.itemId), { qty: l.qty, value: l.value });
      s.costs[l.itemId] = after;
      s.move(l.locationId, l.itemId, l.qty);
      const unitCost = averageAfterValue(
        { avgCost: null, onHand: qty(0) },
        { qty: l.qty, value: l.value },
      ).avgCost!;
      movements.push({
        sourceLineId: l.id,
        itemId: l.itemId,
        locationId: l.locationId,
        qtyDelta: l.qty,
        unitCost,
        valueDelta: l.value,
        avgCostAfter: after.avgCost,
      });
      // D-124: the units that covered stock sold before it arrived, at what they really cost.
      if (correction !== 0) {
        corrections = add(corrections, correction);
        movements.push({
          sourceLineId: l.id,
          itemId: l.itemId,
          locationId: l.locationId,
          qtyDelta: qty(0),
          unitCost: money(0),
          valueDelta: negate(correction),
          avgCostAfter: after.avgCost,
        });
      }
      last.set(l.itemId, {
        itemId: l.itemId,
        lastCost: unitCost,
        lastSupplierId: receipt.supplierId,
        lastReceiptAt: receipt.receivedAt,
      });
    }

    const lines: JournalLine[] = [
      debit(inventory, null, values),
      credit(ap, receipt.supplierId, receipt.total),
    ];
    const partyEntries: PartyEntry[] = [
      { partyId: receipt.supplierId, role: 'supplier', amount: receipt.total, dueDate: receipt.dueDate },
    ];
    if (bank !== null) {
      lines.push(debit(ap, receipt.supplierId, receipt.total), credit(bank, null, receipt.total));
      partyEntries.push({
        partyId: receipt.supplierId,
        role: 'supplier',
        amount: negate(receipt.total),
        dueDate: entryDate,
      });
    }
    if (corrections !== 0) {
      const cogs = roleOf(context, 'COGS');
      lines.push(...signed(cogs, null, corrections), ...signed(inventory, null, negate(corrections)));
    }
    return {
      ok: true,
      posting: {
        entryDate,
        journal: {
          branchId: receipt.branchId,
          memo: receipt.number,
          lines: lines.filter((l) => l.debit + l.credit > 0),
        },
        movements,
        partyEntries: partyEntries.filter((p) => p.amount !== 0),
        exceptions,
        state: { costs: s.costs, balances: s.balances },
        lastPurchases: [...last.values()],
      },
    };
  });
}

/** `value × part ÷ whole`, half away from zero. */
const shareOf = (value: Money, part: number, whole: number): Money =>
  money(Number(divRound(BigInt(value) * BigInt(part), BigInt(whole))));
/** A value per piece: `value ÷ qty` in paisa per unit, half away from zero. */
const perPiece = (value: Money, quantity: number): Money =>
  money(Number(divRound(BigInt(value) * 1000n, BigInt(quantity))));

/**
 * An amended or cancelled goods receipt (posting rules §5.1a, W2-31, D-143): only the difference from the version it
 * replaces, item by item, at the receipt's location (`receiptVersionChanges`).
 * - Pieces taken away go out at the old line's own value; the average is the value left at the average over the
 *   pieces left. Would that leave the item worth less than 0, they go out at the average and the difference goes to
 *   PURCHASE_PRICE_VARIANCE. None left: the item ends worth its shortfall at the average (0 when none), the average
 *   stays, and the difference from the own value goes to COGS.
 * - A new cost for the kept pieces: the share for the pieces on hand moves the inventory and the average (a value-only
 *   movement), the share for pieces already sold goes to COGS (past sales never change).
 * - Pieces added come in as a receipt, settling a shortfall (D-124).
 * - The old bill is reversed (Dr AP_CONTROL, the old supplier, its due date) and the new one posted (Cr AP_CONTROL,
 *   the new supplier, its due date). A payment made with the receipt is never touched.
 * Never throws for a business reason; the API refuses taking away more than the location holds (owner answer 1).
 */
export function postReceiptAmendment(
  doc: PostingReceiptAmendment,
  context: PostingContext,
  state: LedgerState,
): PostingResult {
  return guarded(() => {
    const { previous, current } = doc;
    for (const v of [previous, current])
      if (sum(v.lines.map((l) => l.value)) !== v.total)
        return { ok: false, error: { code: 'total_mismatch' } };
    const inventory = roleOf(context, 'INVENTORY');
    const ap = roleOf(context, 'AP_CONTROL');
    const { entryDate, exceptions } = dated(current.businessDate, context);

    const s = stockState(state);
    const movements: StockMovement[] = [];
    let toInventory = money(0);
    let toCogs = money(0);
    let toVariance = money(0);
    const lineOf = (itemId: string) =>
      (current.lines.find((l) => l.itemId === itemId) ?? previous.lines.find((l) => l.itemId === itemId))!;
    const changes = receiptVersionChanges(previous.lines, current.lines);
    for (const c of changes) {
      const line = lineOf(c.itemId);
      const at = { sourceLineId: line.id, itemId: c.itemId, locationId: line.locationId };
      // Pieces taken away, at the old line's own value.
      if (c.removed.qty > 0) {
        const before = s.costNow(c.itemId);
        const removed = qty(c.removed.qty);
        const own = money(c.removed.value);
        const left = qty(before.onHand - removed);
        const worth = costOf(before.onHand, before.avgCost);
        let out = own;
        let unitCost = perPiece(own, removed);
        let avgCost = before.avgCost;
        if (left > 0) {
          const rest = worth - own;
          if (rest >= 0) avgCost = perPiece(money(rest), left);
          else {
            out = costOf(removed, before.avgCost);
            unitCost = before.avgCost ?? money(0);
            toVariance = money(toVariance - (own - out));
          }
        } else {
          // None left (the plan): the item ends worth its shortfall at the average (D-124), 0 when there is none, and
          // the average stays. What the pieces' own value differs from that is cost of goods sold: pieces already
          // sold at an average this version's cost had made, and any paisa of rounding.
          out = money(worth - costOf(left, before.avgCost));
          unitCost = perPiece(out, removed);
          toCogs = money(toCogs - (own - out));
        }
        s.costs[c.itemId] = { avgCost, onHand: left };
        const balance = s.move(line.locationId, c.itemId, qty(0 - removed));
        if (balance < 0)
          exceptions.push({
            kind: 'negative_stock',
            details: { itemId: c.itemId, locationId: line.locationId, balance },
          });
        toInventory = money(toInventory - out);
        movements.push({
          ...at,
          qtyDelta: qty(0 - removed),
          unitCost,
          valueDelta: negate(out),
          avgCostAfter: avgCost,
        });
      }
      // A new cost for the kept pieces: the on-hand share to the average, the sold share to COGS.
      if (c.costChange !== 0) {
        const before = s.costNow(c.itemId);
        const change = money(c.costChange);
        const onShare =
          before.onHand <= 0
            ? money(0)
            : before.onHand >= c.kept
              ? change
              : shareOf(change, before.onHand, c.kept);
        let stock = onShare;
        if (before.onHand > 0) {
          const worth = costOf(before.onHand, before.avgCost);
          // The item's value can't go below 0: the rest is purchase price variance.
          if (worth + stock < 0) stock = negate(worth);
          toVariance = money(toVariance + (onShare - stock));
          if (stock !== 0) {
            const avgCost = perPiece(money(worth + stock), before.onHand);
            s.costs[c.itemId] = { avgCost, onHand: before.onHand };
            movements.push({
              ...at,
              qtyDelta: qty(0),
              unitCost: money(0),
              valueDelta: stock,
              avgCostAfter: avgCost,
            });
          }
        }
        toInventory = money(toInventory + stock);
        toCogs = money(toCogs + change - onShare);
      }
      // Pieces added, as a receipt (D-124 when stock is below 0).
      if (c.added.qty > 0) {
        const incoming = { qty: qty(c.added.qty), value: money(c.added.value) };
        const { after, correction } = settleShortfall(s.costNow(c.itemId), incoming);
        s.costs[c.itemId] = after;
        s.move(line.locationId, c.itemId, incoming.qty);
        movements.push({
          ...at,
          qtyDelta: incoming.qty,
          unitCost: perPiece(incoming.value, incoming.qty),
          valueDelta: incoming.value,
          avgCostAfter: after.avgCost,
        });
        if (correction !== 0)
          movements.push({
            ...at,
            qtyDelta: qty(0),
            unitCost: money(0),
            valueDelta: negate(correction),
            avgCostAfter: after.avgCost,
          });
        toInventory = money(toInventory + incoming.value - correction);
        toCogs = money(toCogs + correction);
      }
    }

    const lines: JournalLine[] = [
      ...signed(inventory, null, toInventory),
      ...(toCogs === 0 ? [] : signed(roleOf(context, 'COGS'), null, toCogs)),
      ...(toVariance === 0 ? [] : signed(roleOf(context, 'PURCHASE_PRICE_VARIANCE'), null, toVariance)),
      ...(previous.total === 0 ? [] : [debit(ap, previous.supplierId, previous.total)]),
      ...(current.total === 0 ? [] : [credit(ap, current.supplierId, current.total)]),
    ];
    const partyEntries: PartyEntry[] = [
      {
        partyId: previous.supplierId,
        role: 'supplier',
        amount: negate(previous.total),
        dueDate: previous.dueDate,
      },
      { partyId: current.supplierId, role: 'supplier', amount: current.total, dueDate: current.dueDate },
    ];
    // The last purchase: every item of the new version, timed as the first; an item taken away gets its earlier one.
    const last = new Map<string, LastPurchase>();
    for (const l of current.lines)
      last.set(l.itemId, {
        itemId: l.itemId,
        lastCost: perPiece(l.value, l.qty),
        lastSupplierId: current.supplierId,
        lastReceiptAt: doc.firstReceivedAt,
        when: 'not_later',
      });
    for (const e of doc.earlier)
      if (!last.has(e.itemId) && previous.lines.some((l) => l.itemId === e.itemId))
        last.set(e.itemId, { ...e, when: { was: doc.firstReceivedAt } });
    return {
      ok: true,
      posting: {
        entryDate,
        journal: { branchId: current.branchId, memo: `${current.number} ${previous.number}`, lines },
        movements,
        partyEntries: partyEntries.filter((p) => p.amount !== 0),
        exceptions,
        state: { costs: s.costs, balances: s.balances },
        lastPurchases: [...last.values()],
      },
    };
  });
}

/**
 * Dr AP_CONTROL (the supplier) Σ qty × the return's unit cost; Cr INVENTORY Σ qty × the average (no cost known: the
 * return's own, flagged); the difference to PURCHASE_PRICE_VARIANCE. The average doesn't change.
 */
export function postPurchaseReturn(
  doc: PostingPurchaseReturn,
  context: PostingContext,
  state: LedgerState,
): PostingResult {
  return guarded(() => {
    const ap = roleOf(context, 'AP_CONTROL');
    const inventory = roleOf(context, 'INVENTORY');
    const { entryDate, exceptions } = dated(doc.businessDate, context);
    const s = stockState(state);
    const movements: StockMovement[] = [];
    const flagged = new Set<string>();
    let owed = money(0);
    for (const l of doc.lines) {
      const before = s.costNow(l.itemId);
      if (before.avgCost === null && !flagged.has(l.itemId)) {
        flagged.add(l.itemId);
        exceptions.push({ kind: 'no_cost', details: { itemId: l.itemId } });
      }
      const unit = before.avgCost ?? l.unitCost;
      s.costs[l.itemId] = { avgCost: before.avgCost, onHand: qty(before.onHand - l.qty) };
      const balance = s.move(l.locationId, l.itemId, qty(negate(money(l.qty))));
      if (balance < 0)
        exceptions.push({
          kind: 'negative_stock',
          details: { itemId: l.itemId, locationId: l.locationId, balance },
        });
      owed = money(owed + mulQty(l.qty, l.unitCost));
      movements.push({
        sourceLineId: l.id,
        itemId: l.itemId,
        locationId: l.locationId,
        qtyDelta: qty(negate(money(l.qty))),
        unitCost: unit,
        valueDelta: negate(mulQty(l.qty, unit)),
        avgCostAfter: before.avgCost,
      });
    }
    const stock = negate(sum(movements.map((m) => m.valueDelta)));
    const variance = money(stock - owed);
    const lines: JournalLine[] = [
      ...signed(ap, doc.supplierId, owed),
      ...signed(inventory, null, negate(stock)),
      ...(variance === 0 ? [] : signed(roleOf(context, 'PURCHASE_PRICE_VARIANCE'), null, variance)),
    ];
    return {
      ok: true,
      posting: {
        entryDate,
        journal: { branchId: doc.branchId, memo: doc.number, lines },
        movements,
        partyEntries:
          owed === 0
            ? []
            : [{ partyId: doc.supplierId, role: 'supplier', amount: negate(owed), dueDate: entryDate }],
        exceptions,
        state: { costs: s.costs, balances: s.balances },
      },
    };
  });
}

/**
 * What a return's versions took out of stock, by item (W2-34): the pieces and their value from their stock movements,
 * cost corrections (no pieces) left out. Read from the stored movements when posting live, from the replayed ones in
 * a rebuild, so both give the same `out`.
 */
export function returnOut(
  movements: readonly { itemId: string; qtyDelta: number; valueDelta: number }[],
): PostingReturnAmendment['out'] {
  const out: Record<string, { qty: Qty; value: Money }> = {};
  for (const m of movements) {
    if (m.qtyDelta === 0) continue;
    const o = out[m.itemId] ?? { qty: qty(0), value: money(0) };
    out[m.itemId] = { qty: qty(o.qty - m.qtyDelta), value: money(o.value - m.valueDelta) };
  }
  return out;
}

/**
 * An amended or cancelled purchase return (posting rules §5.2a, W2-34, D-144): only the difference from the version it
 * replaces, item by item, at the return's location.
 * - Pieces no longer returned come back in at the cost they went out at (`doc.out`, the replaced version's share of
 *   it, all of it when none are left), as a receipt does, settling a shortfall first (D-124).
 * - More pieces returned go out at the average, as a return does (no cost known: the line's cost back, flagged); the
 *   average doesn't change.
 * - The old debit note is reversed (Cr AP_CONTROL, the old supplier) and the new one posted (Dr AP_CONTROL, the new
 *   supplier); what is left over goes to PURCHASE_PRICE_VARIANCE. A cancellation (no lines) turns the original around.
 * Never throws for a business reason; more than the location holds posts, flagged (owner answer 4).
 */
export function postReturnAmendment(
  doc: PostingReturnAmendment,
  context: PostingContext,
  state: LedgerState,
): PostingResult {
  return guarded(() => {
    const { previous, current } = doc;
    const inventory = roleOf(context, 'INVENTORY');
    const ap = roleOf(context, 'AP_CONTROL');
    const { entryDate, exceptions } = dated(current.businessDate, context);
    const valued = (v: PostingPurchaseReturn) =>
      v.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, value: mulQty(l.qty, l.unitCost) }));
    const owedBefore = sum(valued(previous).map((l) => money(l.value)));
    const owedAfter = sum(valued(current).map((l) => money(l.value)));

    const s = stockState(state);
    const movements: StockMovement[] = [];
    const flagged = new Set<string>();
    let toInventory = money(0);
    let toCogs = money(0);
    const lineOf = (itemId: string) =>
      (current.lines.find((l) => l.itemId === itemId) ?? previous.lines.find((l) => l.itemId === itemId))!;
    for (const c of receiptVersionChanges(valued(previous), valued(current))) {
      const line = lineOf(c.itemId);
      const at = { sourceLineId: line.id, itemId: c.itemId, locationId: line.locationId };
      // Pieces no longer returned: back in at the cost they went out at, as a receipt (D-124 when stock is below 0).
      if (c.removed.qty > 0) {
        const went = doc.out[c.itemId] ?? { qty: qty(c.before.qty), value: money(c.before.value) };
        const incoming = {
          qty: qty(c.removed.qty),
          value: c.removed.qty >= went.qty ? went.value : shareOf(went.value, c.removed.qty, went.qty),
        };
        const { after, correction } = settleShortfall(s.costNow(c.itemId), incoming);
        s.costs[c.itemId] = after;
        s.move(line.locationId, c.itemId, incoming.qty);
        movements.push({
          ...at,
          qtyDelta: incoming.qty,
          unitCost: perPiece(incoming.value, incoming.qty),
          valueDelta: incoming.value,
          avgCostAfter: after.avgCost,
        });
        if (correction !== 0)
          movements.push({
            ...at,
            qtyDelta: qty(0),
            unitCost: money(0),
            valueDelta: negate(correction),
            avgCostAfter: after.avgCost,
          });
        toInventory = money(toInventory + incoming.value - correction);
        toCogs = money(toCogs + correction);
      }
      // More pieces returned: out at the average, as a return (§5.2).
      if (c.added.qty > 0) {
        const before = s.costNow(c.itemId);
        if (before.avgCost === null && !flagged.has(c.itemId)) {
          flagged.add(c.itemId);
          exceptions.push({ kind: 'no_cost', details: { itemId: c.itemId } });
        }
        const going = qty(c.added.qty);
        const unit = before.avgCost ?? line.unitCost;
        const value = mulQty(going, unit);
        s.costs[c.itemId] = { avgCost: before.avgCost, onHand: qty(before.onHand - going) };
        const balance = s.move(line.locationId, c.itemId, qty(0 - going));
        if (balance < 0)
          exceptions.push({
            kind: 'negative_stock',
            details: { itemId: c.itemId, locationId: line.locationId, balance },
          });
        movements.push({
          ...at,
          qtyDelta: qty(0 - going),
          unitCost: unit,
          valueDelta: negate(value),
          avgCostAfter: before.avgCost,
        });
        toInventory = money(toInventory - value);
      }
    }
    // Balanced: the change in the debit note = the change in stock + cost of goods sold + the variance.
    const toVariance = money(owedBefore - owedAfter - toInventory - toCogs);
    const lines: JournalLine[] = [
      ...signed(inventory, null, toInventory),
      ...(toCogs === 0 ? [] : signed(roleOf(context, 'COGS'), null, toCogs)),
      ...(toVariance === 0 ? [] : signed(roleOf(context, 'PURCHASE_PRICE_VARIANCE'), null, toVariance)),
      ...(owedBefore === 0 ? [] : [credit(ap, previous.supplierId, owedBefore)]),
      ...(owedAfter === 0 ? [] : [debit(ap, current.supplierId, owedAfter)]),
    ];
    const partyEntries: PartyEntry[] = [
      { partyId: previous.supplierId, role: 'supplier', amount: owedBefore, dueDate: entryDate },
      { partyId: current.supplierId, role: 'supplier', amount: negate(owedAfter), dueDate: entryDate },
    ];
    return {
      ok: true,
      posting: {
        entryDate,
        journal: { branchId: current.branchId, memo: `${current.number} ${previous.number}`, lines },
        movements,
        partyEntries: partyEntries.filter((p) => p.amount !== 0),
        exceptions,
        state: { costs: s.costs, balances: s.balances },
      },
    };
  });
}

/** Dr AP_CONTROL (the supplier) / Cr the bank's account, or CASH_SAFE (D-160). */
export function postSupplierPayment(doc: PostingSupplierPayment, context: PostingContext): PostingResult {
  return guarded(() => {
    const ap = roleOf(context, 'AP_CONTROL');
    const bank = placeOf(context, doc.bankAccountId);
    const { entryDate, exceptions } = dated(doc.businessDate, context);
    return {
      ok: true,
      posting: {
        entryDate,
        journal: {
          branchId: doc.branchId,
          memo: doc.number,
          lines: [debit(ap, doc.supplierId, doc.amount), credit(bank, null, doc.amount)],
        },
        movements: [],
        partyEntries: [
          { partyId: doc.supplierId, role: 'supplier', amount: negate(doc.amount), dueDate: entryDate },
        ],
        exceptions,
        state: { costs: {}, balances: {} },
      },
    };
  });
}
