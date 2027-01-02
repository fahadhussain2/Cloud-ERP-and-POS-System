import type { CounterBillView, CounterPinChangeRequest } from '@erp/contracts';
import type {
  CashHandoverDocument,
  CashMovementDocument,
  CashSessionDocument,
  CustomerCollectionDocument,
  CreditView,
  Money,
  PinState,
  RoleGrant,
  AnySaleDocument,
  ItemPolicy,
  SaleVoidDocument,
} from '@erp/domain';
import type { PrintJob } from '@erp/print/bill';

import type { OpenBill } from './bill/open-bill';
import type { CheckoutSettings, FinalizeRequest, Finalized, Reprint } from './db/checkout';
import type { CostPrice } from './db/cost-prices';
import type { CounterCustomer } from './db/customers';
import type {
  CashMovementRequest,
  CloseRequest,
  CollectionRequest,
  DeskCustomer,
  DeskLookups,
  DeskBill,
  DeskState,
  HandoverRequest,
  VoidCashRequest,
} from './db/desk';
import type { FindBillAsk, FindBillDetail, FindBillRow, FoundBills } from './db/find-bill';
import type { DeleteHeldRequest, HeldBill, JustHeld, OpenedHeld, ScannedHeld } from './db/held';
import type { FoundBill, ReturnableBill } from './db/returns';
import type { CounterFitter } from './db/labour';
import type { LocalHealth, QuarantinedRow } from './db/outbox';
import type { VoidListBill, VoidRequest } from './db/void';
import type { DiagnosticsResult } from './sync/diagnostics';
import type { DeviceInfo, PinEvent, TenantSettings } from './db/repo';
import type { EnrollResult } from './device/session';
import type { DeskPrintJob } from './print/DeskSlipPrint';
import type { PickListJob } from './print/PickListPrint';
import type { BillItem, Position, SearchOptions, SearchResult, Tier } from './search/search-index';
import type { Sort } from './search/sort';
import type { CheckResult } from './storage/checks';
import type { DeskCheck } from './sync/bills';
import type { PinChangeResult } from './sync/pin';
import type { PullResult } from './sync/pull';
import type { PushOutcome } from './sync/push';
import type { StaffUser } from './unlock/unlock';

// Everything the counter screens need from the PC and the server, in one place, so the screens can be tested with a
// fake. The real one is browserCounter() (counter-browser.ts).

export interface CounterStatus {
  /** Bills not yet on the server, refused ones included. */
  outboxCount: number;
  lastSyncAt: string | null;
  /** The last successful push or pull: the offline warnings count from it (SYN-06). */
  lastContactAt: string | null;
  /** Bills the server refused (Needs attention). */
  attention: number;
}

export interface CounterHealth extends LocalHealth {
  appVersion: string;
  schemaVersion: number;
  /** From the browser; null when it can't say. */
  storagePersisted: boolean | null;
  storageUsage: number | null;
  storageQuota: number | null;
  /** The server's clock minus this counter's, at the last push; null before one. */
  serverOffsetMs: number | null;
}

export interface Counter {
  checkStorage(): Promise<CheckResult>;
  device(): Promise<DeviceInfo | null>;
  enroll(input: { tenantCode: string; code: string }): Promise<EnrollResult>;
  /** Pulls until up to date; `onPage` runs after each page is stored. */
  pull(onPage?: () => void): Promise<PullResult>;
  staff(): Promise<StaffUser[]>;
  settings(): Promise<TenantSettings | null>;
  getPinState(userId: string): Promise<PinState>;
  setPinState(userId: string, state: PinState): Promise<void>;
  verifyPin(verifier: string, pin: string): Promise<boolean>;
  /** A person's roles here, from the pulled roles (the manager unlock checks admin.devices, W1-04). */
  grants(userId: string): Promise<RoleGrant[]>;
  /** Keeps a lock or a manager unlock for the server's audit log (pushed with W1-07). */
  recordPinEvent(event: Omit<PinEvent, 'id' | 'pushedAt'>): Promise<void>;
  changePin(body: CounterPinChangeRequest): Promise<PinChangeResult>;
  status(): Promise<CounterStatus>;
  /** Pushes the outbox, the audit events and the health; an empty outbox is the handshake (sync spec §6.2, W1-07). */
  push(): Promise<PushOutcome>;
  /** Opens the SSE nudge (sync spec §8); returns the close. */
  listen(handlers: { onChanges: () => void; onConnected: (connected: boolean) => void }): () => void;
  /** This counter's health (PLT-09, POS spec §14). */
  health(): Promise<CounterHealth>;
  /** Bills the server refused, waiting under Needs attention. */
  needsAttention(): Promise<QuarantinedRow[]>;
  /** Puts a refused bill back in the queue (a manager's *Try again*). */
  retryBill(id: string): Promise<boolean>;
  /** Drops this counter's documents older than 30 days, never one still to sync (rule 9). */
  prune(): Promise<number>;
  log(kind: string, detail: Record<string, unknown>): Promise<void>;
  /** Sends this counter's log and health to support, as the manager who unlocked it (PLT-12, W1-20). */
  sendDiagnostics(sentByUserId: string): Promise<DiagnosticsResult>;
  /** Omni-search over the local catalog (POS spec §9). */
  search(text: string, opts?: SearchOptions): Promise<SearchResult[]>;
  /** The same search for the Stock position, at the default tier's price: sorted by a column, or the best match (D-179). */
  stockPosition(text: string, sort: Sort | null): Promise<Position>;
  /** The cost prices (last purchase price and date) of these items, for the Stock position (W2-48, D-157). */
  costPrices(itemIds: string[]): Promise<Record<string, CostPrice>>;
  /** How much of the catalog is on this counter, and whether its first load has finished. */
  catalog(): Promise<{ items: number; ready: boolean }>;
  /** The price tiers, in order (POS spec §10). */
  tiers(): Promise<Tier[]>;
  /** An item as a bill line takes it: its price in the tier (or the default tier's), floor and unit. */
  billItem(itemId: string, tierId: string | null): Promise<BillItem | null>;
  /** Items' list prices in another tier, for a tier change. */
  tierPrices(itemIds: string[], tierId: string): Promise<Record<string, Money | null>>;
  /** A person's open bill on this counter, kept across lock and reload (POS spec §10). */
  openBill(userId: string): Promise<OpenBill | null>;
  saveOpenBill(userId: string, bill: OpenBill): Promise<void>;
  /** Takes the person's open bill away; a recalled one goes back to the held bills as it was (W2-71). */
  clearOpenBill(userId: string): Promise<void>;
  /** Holds the person's open bill and leaves an empty one (POS spec §17); refused with checkHold's problem. */
  holdBill(req: {
    userId: string;
    label: string | null;
    pickList?: boolean;
    /** The list shows prices (W2-73). */
    prices?: boolean;
  }): Promise<JustHeld['held']>;
  /** The branch's held bills, newest first; one that is open somewhere stays in the list (W2-71). */
  heldBills(): Promise<HeldBill[]>;
  /** The held bill of a printed pick list, by the number in its barcode (W2-72, D-181); it opens nothing. */
  heldByNumber(number: string): Promise<ScannedHeld>;
  /**
   * Opens a held bill as the person's open bill, once the server agrees (at most 5 seconds; without its answer only one
   * this counter held itself). `swap` holds the open bill first when it has lines; `warned`: the person has seen that
   * the counter it is held on is offline; `approvedBy`: the owner who took it over from one with no contact.
   */
  openHeld(req: {
    id: string;
    userId: string;
    swap: boolean;
    warned: boolean;
    approvedBy: string | null;
  }): Promise<OpenedHeld>;
  /** Opens a reissue; `swap` holds the open bill first when it has lines, in the same transaction (W2-59 part D). */
  openOver(req: { userId: string; bill: OpenBill; swap: boolean }): Promise<void>;
  /** Deletes a held bill for every counter, with an owner's approval; refused as a DomainError. */
  deleteHeld(req: Omit<DeleteHeldRequest, 'atMs' | 'clientVersion'>): Promise<void>;
  /**
   * Notes that a held bill's pick list prints again (W2-28, D-140), before it does: the note's number is the paper's
   * barcode (W2-72). Null when the bill is over.
   */
  markPickListPrinted(id: string, userId: string): Promise<string | null>;
  /** This counter's bills of today that aren't voided, newest first, for the Void dialog (POS spec §18). */
  voidableBills(filter: string): Promise<VoidListBill[]>;
  /** Has the cash desk taken this bill's cash? What this device knows itself, else the live check (unknown offline). */
  deskCheck(billNumber: string): Promise<DeskCheck>;
  /** Voids a bill in one local transaction, then signs the void; refused with checkVoid's problem as a DomainError. */
  voidBill(
    req: Omit<VoidRequest, 'id' | 'createdAtMs' | 'clientVersion'>,
  ): Promise<{ void: SaleVoidDocument; sale: AnySaleDocument }>;
  /** The void of a bill on this counter, for its prints, or null. */
  voidOf(saleId: string): Promise<SaleVoidDocument | null>;
  /** The bills a return search finds: by scanned code or number, date, or phone digits (POS spec §19, W1-13). */
  findBills(query: string): Promise<FoundBill[]>;
  /** A bill with what each of its lines can still give back; null when this counter doesn't have it. */
  returnableBill(id: string): Promise<ReturnableBill | null>;
  /** The shop's fitters as pulled, by code (W2-39 part B): `Alt+B` offers the active ones. */
  fitters(): Promise<CounterFitter[]>;
  /** The refund per unit suggested without a receipt: the lowest price of the last 90 days, else today's price. */
  noReceiptPrice(itemId: string): Promise<Money | null>;
  /** The tenant's return window and each item's category policy. */
  returnPolicy(itemIds: string[]): Promise<{ windowDays: number; items: ItemPolicy[] }>;
  /** Rounding, business day, payment methods and the print profile; null before the first pull (POS spec §12). */
  checkout(): Promise<CheckoutSettings | null>;
  /** Finalizes the person's open bill in one local transaction, then signs it (POS spec §12). */
  finalize(req: FinalizeRequest): Promise<Finalized>;
  /**
   * Find bill (`Alt+P`, W2-49, D-158, POS spec §21): any counter's bill of the branch's last 90 days and this counter's
   * own, by number, scanned code, date, phone or customer, or the bills of a period (W2-76, D-185). All of them in order,
   * by id; the first 100 in full. `split` is the screen's word for a bill paid more than one way, sorted as it reads.
   * With them come the items the text finds that were sold; `ask.item` lists the bills with one of them (W2-77, D-186).
   */
  findBillList(ask: FindBillAsk, split: string): Promise<FoundBills>;
  /** More bills of the list in full, by their ids; `itemId`: with how many each has of it, and at what price. */
  findBillRows(ids: string[], itemId?: string): Promise<FindBillRow[]>;
  /** One bill for the invoice: this counter's whole document, else the pulled summary; null if it has neither. */
  findBillDetail(id: string): Promise<FindBillDetail | null>;
  /** Another counter's whole bill from the server, without cost; null offline or after 5 seconds (sync spec §6.3). */
  serverBill(number: string): Promise<CounterBillView | null>;
  bill(id: string): Promise<AnySaleDocument | null>;
  recordReprint(r: Omit<Reprint, 'id' | 'pushedAt'>): Promise<Reprint>;
  /** The customers the F4 dialog can pick, with their accounts and pulled balances (POS spec §15). */
  customers(): Promise<CounterCustomer[]>;
  /** The ids of the last 10 different customers billed on this counter, newest first (W2-59 part C). */
  recentCustomers(): Promise<string[]>;
  /** A customer's credit figures now, as finalize will read them (POS spec §15). */
  creditFigures(customerId: string, offline: boolean): Promise<CreditView>;
  /** Prints a bill on the default printer (`window.print()` under `--kiosk-printing`, POS spec §13). */
  print(job: PrintJob): void;
  /** Prints a held bill's pick list the same way: paper only, one copy (W2-28, D-140). */
  printPickList(job: PickListJob): void;
  /** The cash desk (W1-10, cash desk spec): its session, the pulled queue and its own handovers. */
  deskState(): Promise<DeskState>;
  /** What became of a bill's cash at the desk (W2-66); null when it never had any here. */
  deskBill(number: string): Promise<DeskBill | null>;
  /** Opens a session with its float; the document is written with its outbox row, then signed. */
  openSession(req: { userId: string; openingFloat: Money }): Promise<CashSessionDocument>;
  /** Closes it with the drawer count (W1-11); refused with the close check's problem as a DomainError. */
  closeSession(req: Omit<CloseRequest, 'id' | 'createdAtMs' | 'clientVersion'>): Promise<CashSessionDocument>;
  /** Records a handover or a payout; refused with the check's problem as a DomainError. */
  confirmHandover(
    req: Omit<HandoverRequest, 'id' | 'createdAtMs' | 'clientVersion'>,
  ): Promise<CashHandoverDocument>;
  /** What the collection and cash-out dialogs offer (W1-11). */
  deskLookups(): Promise<DeskLookups>;
  /** A customer's balance as this desk knows it, and the last collection here. */
  deskCustomer(partyId: string): Promise<DeskCustomer | null>;
  receiveCollection(
    req: Omit<CollectionRequest, 'id' | 'createdAtMs' | 'clientVersion'>,
  ): Promise<CustomerCollectionDocument>;
  /** Gives back the cash taken for a voided bill (W1-23), with the approver's PIN checked by the screen. */
  giveBackVoidCash(
    req: Omit<VoidCashRequest, 'id' | 'createdAtMs' | 'clientVersion'>,
  ): Promise<CashMovementDocument>;
  recordCashMovement(
    req: Omit<CashMovementRequest, 'id' | 'createdAtMs' | 'clientVersion'>,
  ): Promise<CashMovementDocument>;
  /** Prints a receipt, voucher or close slip like a bill. */
  printDesk(job: DeskPrintJob): void;
}
