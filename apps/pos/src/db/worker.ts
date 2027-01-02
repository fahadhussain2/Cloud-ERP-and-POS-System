/// <reference lib="webworker" />
import { verifyPin, type PushResult, type SeriesState } from '@erp/contracts';
import { businessDate, money, type Money } from '@erp/domain';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';

import type { OpenBill } from '../bill/open-bill';
import { CLIENT_VERSION } from '../version';
import { SearchIndex, type SearchOptions } from '../search/search-index';
import type { Sort } from '../search/sort';
import * as checkout from './checkout';
import * as customers from './customers';
import * as desk from './desk';
import * as held from './held';
import * as labour from './labour';
import * as findBill from './find-bill';
import * as returns from './returns';
import { costPricesFor } from './cost-prices';
import { stockFor } from './stock';
import { stockPosition } from './stock-position';
import * as voids from './void';
import { currentVersion, migrate } from './migrate';
import * as outbox from './outbox';
import { openPool } from './pool';
import * as repo from './repo';
import { wrapOo1, type SqlDb } from './sql';

// The only code that touches the counter's database (POS spec §1, D-039, D-089): SQLite WASM on OPFS with the
// opfs-sahpool VFS, in this dedicated worker. The UI calls the operations below through client.ts. The search index
// (POS spec §9) lives here too: loaded once from the local catalog, patched with every pulled page.

let db: SqlDb | null = null;
const index = new SearchIndex();
let indexLoaded = false;

const open = (): SqlDb => {
  if (!db) throw new Error('the database is not open');
  return db;
};

const ops = {
  /** Opens the database, migrates it and reports its health (POS spec §3). */
  open: async () => {
    if (!db) {
      const sqlite3 = await sqlite3InitModule();
      const pool = await openPool(sqlite3);
      db = wrapOo1(new pool.OpfsSAHPoolDb('/erp-pos.sqlite3'));
    }
    const quickCheck = String(db.selectValue('PRAGMA quick_check'));
    if (quickCheck !== 'ok') return { schemaVersion: currentVersion(db), quickCheck, outboxCount: null };
    const schemaVersion = migrate(db);
    let outboxCount: number | null;
    try {
      outboxCount = repo.outboxStats(db).count;
    } catch {
      outboxCount = null;
    }
    repo.log(db, 'storage.checked', { schemaVersion, quickCheck, outboxCount });
    try {
      held.adoptHeld(db, CLIENT_VERSION);
    } catch (err) {
      // They stay where they are, and selling goes on: the next start tries again.
      repo.log(db, 'held.adopt_failed', { error: String(err) });
    }
    if (!indexLoaded) {
      const started = performance.now();
      index.apply(repo.loadCatalog(db));
      index.warm();
      indexLoaded = true;
      repo.log(db, 'search.loaded', { items: index.size, ms: Math.round(performance.now() - started) });
    }
    return { schemaVersion, quickCheck, outboxCount };
  },
  getDevice: () => repo.getDevice(open()),
  setDevice: (d: repo.DeviceInfo) => repo.setDevice(open(), d),
  getSync: (key: string) => repo.getSync(open(), key),
  setSync: (key: string, value: string) => repo.setSync(open(), key, value),
  /** A pulled page: stored with its cursor, then patched into the search index. */
  applyPull: (...args: Parameters<typeof repo.applyPull> extends [unknown, ...infer R] ? R : never) => {
    repo.applyPull(open(), ...args);
    index.apply(args[0]);
    // After the last page of a pull, not each page: a first load is ~125 pages.
    if (args[2]) index.warm();
  },
  /** The search (POS spec §9) with each result's Shop and Godown stock, read for the shown results only (W1-27). */
  search: (text: string, opts?: SearchOptions) => {
    const results = index.search(text, opts);
    const stock = stockFor(
      open(),
      results.map((r) => r.id),
    );
    return results.map((r) => ({ ...r, stock: stock.get(r.id) ?? [] }));
  },
  /** The Stock position's rows, sorted by a column (D-179). */
  stockPosition: (text: string, sort: Sort | null) => stockPosition(open(), index, text, sort),
  /** The Stock position's cost prices (W2-48), for the results it shows. */
  costPrices: (itemIds: string[]) => costPricesFor(open(), itemIds),
  /** The bill (POS spec §10): what a line takes from the catalog, the tiers, and each person's open bill. */
  tiers: () => index.tiers(),
  billItem: (itemId: string, tierId: string | null) => index.billItem(itemId, tierId),
  tierPrices: (itemIds: string[], tierId: string) => index.tierPrices(itemIds, tierId),
  loadOpenBill: (userId: string) => repo.loadOpenBill(open(), userId),
  saveOpenBill: (userId: string, bill: OpenBill) => repo.saveOpenBill(open(), userId, bill),
  /** Held bills (POS spec §17, W2-71, D-180): each change is one transaction with its step, signed after it. */
  clearOpenBill: (req: Parameters<typeof held.clearOpenBill>[1]) => held.clearOpenBill(open(), req),
  holdBill: (req: held.HoldRequest) => held.holdBill(open(), req),
  heldBills: () => held.heldBills(open()),
  heldAtNumber: (number: string, answer: Parameters<typeof held.heldAtNumber>[2]) =>
    held.heldAtNumber(open(), number, answer),
  openHeld: (req: held.OpenHeldRequest) => held.openHeld(open(), req),
  giveBackLost: (made: Parameters<typeof held.giveBackLost>[1]) => held.giveBackLost(open(), made),
  openOver: (req: held.OpenOverRequest) => held.openOver(open(), req),
  deleteHeld: (req: held.DeleteHeldRequest) => held.deleteHeld(open(), req),
  markPickListPrinted: (req: Parameters<typeof held.markPickListPrinted>[1]) =>
    held.markPickListPrinted(open(), req),
  /** Voiding a bill of this counter (POS spec §18, W1-12): one transaction with its outbox row. */
  voidableBills: (filter: string) => voids.voidableBills(open(), Date.now(), filter),
  localDeskStatus: (billNumber: string) => voids.localDeskStatus(open(), billNumber),
  voidBill: (req: voids.VoidRequest) => voids.voidBill(open(), req),
  voidOf: (saleId: string) => voids.voidOf(open(), saleId),
  /** Paying, finalizing and reprinting (POS spec §12–§13). */
  checkoutSettings: () => checkout.checkoutSettings(open()),
  finalizeSale: (req: checkout.FinalizeRequest) => checkout.finalizeSale(open(), req),
  setSignature: (documentId: string, signature: string) =>
    checkout.setSignature(open(), documentId, signature),
  loadDocument: (id: string) => checkout.loadDocument(open(), id),
  recordReprint: (r: Omit<checkout.Reprint, 'id' | 'pushedAt'>) => checkout.recordReprint(open(), r),
  /** Customers and credit (POS spec §15, W1-09). */
  customers: () => customers.listCustomers(open()),
  recentCustomers: () => customers.recentCustomers(open()),
  /** The figures the On account popup shows, for today's business date: the same ones finalize uses. */
  creditFigures: (customerId: string, offline: boolean) => {
    const s = checkout.checkoutSettings(open());
    if (s === null) throw new Error('this counter is not set up yet');
    const today = businessDate(Date.now(), s.timeZone, s.cutoffHour);
    return customers.creditFigures(open(), customerId, offline, today);
  },
  /** The cash desk (W1-10, W1-11): its session, the pulled queue, its documents; each write is one transaction. */
  deskState: () => desk.deskState(open()),
  deskBill: (number: string) => desk.deskBill(open(), number),
  openSession: (req: desk.DeskRequest & { openingFloat: Money }) => desk.openSession(open(), req),
  closeSession: (req: desk.CloseRequest) => desk.closeSession(open(), req),
  confirmHandover: (req: desk.HandoverRequest) => desk.confirmHandover(open(), req),
  deskLookups: () => desk.deskLookups(open()),
  deskCustomer: (partyId: string) => desk.deskCustomer(open(), partyId),
  receiveCollection: (req: desk.CollectionRequest) => desk.receiveCollection(open(), req),
  recordCashMovement: (req: desk.CashMovementRequest) => desk.recordCashMovement(open(), req),
  giveBackVoidCash: (req: desk.VoidCashRequest) => desk.giveBackVoidCash(open(), req),
  /** Push (sync spec §6.2–§7, W1-07): the outbox, the answer, re-queue after a restore, audit events, health. */
  outboxBatch: () => outbox.outboxBatch(open()),
  ackPush: (results: PushResult[], at: string) => outbox.ackPush(open(), results, at),
  requeue: (series: SeriesState[]) => outbox.requeue(open(), series, Date.now()),
  pendingEvents: () => outbox.pendingEvents(open()),
  ackEvents: (ids: string[], at: string) => outbox.ackEvents(open(), ids, at),
  localHealth: () => outbox.localHealth(open()),
  quarantinedRows: () => outbox.quarantinedRows(open()),
  retryQuarantined: (id: string) => outbox.retryQuarantined(open(), id),
  // The 90-day bills (W1-13) go with the 30-day documents, at start-up.
  pruneDocuments: () => {
    const pruned = outbox.pruneDocuments(open(), Date.now());
    const s = checkout.checkoutSettings(open());
    if (s !== null) returns.pruneBills(open(), businessDate(Date.now(), s.timeZone, s.cutoffHour));
    return pruned;
  },
  /** Returns (W1-13, POS spec §19): the bill search, what a bill can give back, the no-receipt price, the policy. */
  findBills: (query: string) => {
    const t = repo.tenantSettings(open());
    return returns.findBills(open(), query, money(10 ** (t?.minorUnits ?? 2)));
  },
  returnableBill: (id: string) => returns.returnableBill(open(), id),
  /**
   * Find bill (W2-49, D-158, POS spec §21): any counter's bill of the branch, also by an item on it (W2-77, D-186), and one
   * bill for the invoice.
   */
  findBillList: (ask: findBill.FindBillAsk, split: string) => {
    const s = checkout.checkoutSettings(open());
    const t = repo.tenantSettings(open());
    return findBill.findBillList(open(), ask, {
      unit: money(10 ** (t?.minorUnits ?? 2)),
      today: s === null ? '' : businessDate(Date.now(), s.timeZone, s.cutoffHour),
      split,
      index,
    });
  },
  findBillRows: (ids: string[], itemId?: string) => findBill.findBillRows(open(), ids, itemId),
  findBillDetail: (id: string) => findBill.findBillDetail(open(), id),
  /** Labour Charges (W2-39 part B): the shop's fitters as pulled. */
  fitters: () => labour.listFitters(open()),
  noReceiptPrice: (itemId: string) => {
    const s = checkout.checkoutSettings(open());
    if (s === null) throw new Error('this counter is not set up yet');
    return returns.noReceiptPrice(open(), itemId, businessDate(Date.now(), s.timeZone, s.cutoffHour));
  },
  returnPolicy: (itemIds: string[]) => returns.returnPolicy(open(), itemIds),
  /** Items in the index, and whether a complete pull has loaded the catalog (POS spec §9). */
  catalogStatus: () => ({ items: index.size, ready: repo.getSync(open(), 'pull_complete_at') !== null }),
  listStaff: () => repo.listStaff(open()),
  tenantSettings: () => repo.tenantSettings(open()),
  getPinState: (userId: string) => repo.getPinState(open(), userId),
  setPinState: (...args: Parameters<typeof repo.setPinState> extends [unknown, ...infer R] ? R : never) =>
    repo.setPinState(open(), ...args),
  grantsFor: (userId: string) => repo.grantsFor(open(), userId),
  recordPinEvent: (e: Omit<repo.PinEvent, 'id' | 'pushedAt'>) => repo.recordPinEvent(open(), e),
  outboxStats: () => repo.outboxStats(open()),
  log: (kind: string, detail: Record<string, unknown>) => repo.log(open(), kind, detail),
  diagnosticLog: () => repo.diagnosticLog(open()),
  /** PBKDF2 with 600k iterations (W0-10): run here, so the UI stays responsive. */
  verifyPin: (verifier: string, pin: string) => verifyPin(verifier, pin),
};

export type DbOps = typeof ops;

interface Request {
  id: number;
  op: keyof DbOps;
  args: unknown[];
}

self.onmessage = async (event: MessageEvent<Request>) => {
  const { id, op, args } = event.data;
  try {
    const fn = ops[op] as (...a: unknown[]) => unknown;
    self.postMessage({ id, ok: true, result: await fn(...args) });
  } catch (err) {
    const e = err as Error & { code?: unknown };
    // A broken checkout rule keeps its code, so the screen can say which (DomainError).
    const code = typeof e.code === 'string' ? e.code : undefined;
    self.postMessage({ id, ok: false, error: { name: e.name, message: e.message, code } });
  }
};
