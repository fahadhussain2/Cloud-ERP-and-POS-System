import { uuidv7 } from '@erp/contracts';
import {
  add,
  billLineCount,
  LABOUR_REASONS,
  labourOf,
  labourRefundTotal,
  billFigures,
  pendingLabour,
  pricesApproved,
  removeLabour,
  money as toMoney,
  negate,
  approve,
  billAmounts,
  businessDate,
  can,
  changeTier,
  checkCredit,
  CREDIT_REASONS,
  DomainError,
  effectiveLimits,
  hasListPrice,
  HELD_DELETE_REASONS,
  heldNumber,
  lastHeldLine,
  normalizePhone,
  pendingApprovals,
  pricesSince,
  QTY_SCALE,
  reissueBill,
  RETURN_APPROVAL_REASONS,
  replaceReturn,
  returnNeeds,
  returnTotal,
  removeLine,
  removeReturnLine,
  saleTotal,
  setBillDiscount,
  setQty,
  onAccountAmount,
  withTodaysPrices,
  type ApprovalTarget,
  type Bill,
  type BillReturn,
  type CreditApproval,
  type CreditNeed,
  type CreditReason,
  type CreditView,
  type DomainErrorCode,
  type HeldDeleteReason,
  type LabourReason,
  type OverrideReason,
  type Money,
  type PendingApproval,
  type PriceSince,
  type Qty,
  type ReturnApprovalBy,
  type ReturnApprovalKind,
  type ReturnApprovalReason,
  type ReturnedRow,
  type RoleGrant,
  type SaleDocument,
  type Tender,
  type VoidReason,
  VOID_REASONS,
  answeredParts,
  isRefund,
  paymentParts,
  returnWouldBeVoid,
  sentRefund,
  voidOrReturn,
  type PaymentAnswer,
  type PaymentMethodCode,
  type PaymentPart,
} from '@erp/domain';
import { itemName } from '@erp/print';
import { formatMoney, moveSelection, useShortcuts, type MoneyFormat } from '@erp/ui';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type SetStateAction } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';

import {
  addItem,
  addLabourLine,
  formatQty,
  quantityPrefix,
  returnedRows,
  setCustomer,
  tryEdit,
} from '../bill/bill-state';
import type { BillCustomer, OpenBill } from '../bill/open-bill';
import { useOpenBill, type BillCounter } from '../bill/use-open-bill';
import type { Counter } from '../counter';
import { BillActions } from '../counter/BillActions';
import type { Lit } from '../counter/BillLines';
import { BottomBar, type BarAction } from '../counter/BottomBar';
import { lineKey, type LineKey } from '../counter/box-keys';
import { methodNameIn } from '../counter/method-name';
import { PaymentPad, type PadMode } from '../counter/PaymentPad';
import { printedBill, type PrintedBill } from '../counter/printed-bill';
import { SearchPanel } from '../counter/SearchPanel';
import { useLineBox } from '../counter/use-line-box';
import { useMessages } from '../counter/use-messages';
import type { CheckoutSettings, PaymentMethodRow } from '../db/checkout';
import { billPrinter } from '../print/bill-printer';
import type { PickListJob } from '../print/PickListPrint';
import type { CounterCustomer } from '../db/customers';
import type { CounterFitter } from '../db/labour';
import type { HeldBill, JustHeld, ScannedHeld } from '../db/held';
import { heldWhen } from '../bill/held-list';
import type { VoidListBill } from '../db/void';
import type { DeskCheck } from '../sync/bills';
import { maskPhone } from '../search/customer-search';
import type { BillItem, SearchResult } from '../search/search-index';
import {
  approversHere,
  checkApprover,
  checkCreditApprover,
  checkHeldApprover,
  checkLabourApprover,
  checkReturnApprover,
  checkVoidApprover,
  creditApprovers,
  heldOwners,
  labourApprovers,
  priceApprovers,
  returnApprovers,
  voidApprovers,
  type ApproverRule,
} from '../unlock/approve';
import type { StaffUser } from '../unlock/unlock';
import { ApprovalDialog, type ApprovalAsk, type ApprovalAttempt } from './ApprovalDialog';
import { ConfirmDialog, DiscountDialog, NewPriceDialog, TierDialog } from './BillDialogs';
import { BillPanel } from './BillPanel';
import { CustomerDialog, type CustomerChoice } from './CustomerDialog';
import { CashDialog, MethodDialog, OnAccountDialog, RefundDialog } from './PaymentDialogs';
import {
  HoldDialog,
  PricesSinceDialog,
  RecallDialog,
  type RecallAnswer,
  type RecallQuestion,
} from './HoldDialogs';
import { LabourDialog } from './LabourDialog';
import { PaymentQuestionDialog } from './PaymentQuestionDialog';
import { ReturnDialog, type ReturnChoice } from './ReturnDialog';
import { SplitDialog } from './SplitDialog';
import { CLIENT_VERSION } from '../version';
import { FindBillDialog } from './FindBillDialog';
import { StockPositionDialog } from './StockPositionDialog';
import { ReissueDialog, VoidDialog } from './VoidDialog';

// The counter screen (POS spec §9–§11, §15, POS-02, POS-03, POS-04, POS-05, POS-07, PLT-07): search on the left, the bill on the right,
// a few buttons and the messages along the bottom (W2-59). Every key press searches the local catalog; an older answer
// never replaces a newer one. Enter (a scan) or a click adds an item; Tab moves to the bill lines, where single keys
// change a line. A quantity, price or discount is typed on its line (`useLineBox`): every action first keeps what is
// being typed (`first`).

const CATALOG_POLL_MS = 1000;
/** Within this time of a click, the next one belongs to the same double click. */
const DOUBLE_CLICK_MS = 500;
/** The counter's clock at finalize (the document's createdAt). */
const nowMs = () => Date.now();

/** For a bill found by its item (W2-77): the first is the one chosen. */
const LOST_BILL_FIRST: readonly ReturnApprovalReason[] = [
  'lost_bill',
  ...RETURN_APPROVAL_REASONS.filter((r) => r !== 'lost_bill'),
];

type Zone = 'search' | 'bill';

/** The person's answers to the payment questions (W1-23), by method. */
type Answers = Partial<Record<PaymentMethodCode, PaymentAnswer>>;

/** Find bill; `from`: where Return was asked for, its list or an opened bill (W2-76). */
type FindBillState = { kind: 'findBill'; syncedAt: string | null; from?: 'list' | 'bill' };

type DialogState =
  | { kind: 'position'; text: string; itemId: string | null }
  | { kind: 'newPrice'; item: BillItem; qty: Qty }
  | { kind: 'discount' }
  | { kind: 'tier' }
  | { kind: 'clear' }
  | { kind: 'approval'; pending: PendingApproval }
  | { kind: 'cash' }
  | { kind: 'method'; method: PaymentMethodRow }
  | { kind: 'split' }
  | FindBillState
  | { kind: 'hold' }
  /** `start`: opened by a scanned pick list, on its bill and what is asked about it first (W2-72). */
  | { kind: 'recall'; start?: { id: string; ask: RecallQuestion | null } }
  /** A scanned pick list's bill is on its way (W2-72): nothing shows, and only the search has the keys. */
  | { kind: 'opening' }
  /** The list prices that changed since the bill just recalled was held (W2-71). */
  | { kind: 'prices'; since: PriceSince[] }
  | { kind: 'void' }
  | { kind: 'reissue'; sale: SaleDocument }
  | { kind: 'customer'; recent: string[] }
  | { kind: 'onAccount'; figures: CreditView }
  /**
   * `billId` opens on that bill, `foundBy` the item it was found by (W2-77); `marked` is the return already on the bill,
   * opened again to change it; `over`: Find bill, which stays open behind it (W2-76, D-185).
   */
  | {
      kind: 'return';
      windowDays: number;
      billId?: string;
      foundBy?: string;
      marked?: BillReturn;
      startAt?: string;
      over?: FindBillState;
    }
  | { kind: 'refund'; to: 'cash' | 'account' | 'transfer' | 'even' }
  | { kind: 'labour'; fitters: CounterFitter[]; limit: Money };

/** What a pop-up asks before it goes on: an approval or a question, over it (W2-59). Esc gives it back as it was. */
type OverState =
  | {
      kind: 'credit';
      tender: Tender;
      figures: CreditView;
      amount: Money;
      needs: CreditNeed[];
      overLimitBy: Money;
      overCapBy: Money;
    }
  | { kind: 'labour'; fitter: CounterFitter; amount: Money; limit: Money }
  | { kind: 'voidApproval'; bill: VoidListBill; desk: DeskCheck; answers: Answers }
  /** A payment part the counter can't know about (W1-23): asked before a void, or before a return of an unpaid bill. */
  | {
      kind: 'paymentQuestion';
      bill: VoidListBill;
      desk: DeskCheck;
      part: PaymentPart;
      answers: Answers;
      purpose: 'void' | 'return';
    }
  /** Guard 1 (W1-23): a return of this counter's bill of today not yet paid at the desk is a void instead. */
  | { kind: 'voidInstead'; bill: VoidListBill; desk: DeskCheck; answers: Answers }
  | { kind: 'returnApproval'; choice: ReturnChoice; needs: ReturnApprovalKind[]; back: Bill }
  | { kind: 'refundApproval'; tender: Tender }
  /** An owner's PIN over the recall list (W2-71): deleting a bill, or taking it over from a counter with no contact. */
  | { kind: 'heldDelete'; held: HeldBill }
  | { kind: 'heldTake'; held: HeldBill; warned: boolean };

export type CounterScreenCounter = BillCounter &
  Pick<
    Counter,
    | 'search'
    | 'stockPosition'
    | 'costPrices'
    | 'catalog'
    | 'billItem'
    | 'tierPrices'
    | 'grants'
    | 'getPinState'
    | 'setPinState'
    | 'verifyPin'
    | 'recordPinEvent'
    | 'checkout'
    | 'finalize'
    | 'findBillList'
    | 'findBillRows'
    | 'findBillDetail'
    | 'serverBill'
    | 'status'
    | 'bill'
    | 'recordReprint'
    | 'print'
    | 'customers'
    | 'creditFigures'
    | 'holdBill'
    | 'heldBills'
    | 'heldByNumber'
    | 'openHeld'
    | 'deleteHeld'
    | 'openOver'
    | 'markPickListPrinted'
    | 'printPickList'
    | 'voidableBills'
    | 'deskCheck'
    | 'voidBill'
    | 'voidOf'
    | 'findBills'
    | 'returnableBill'
    | 'noReceiptPrice'
    | 'returnPolicy'
    | 'fitters'
    | 'recentCustomers'
  >;

const sameTarget = (a: ApprovalTarget, b: ApprovalTarget) =>
  a === 'bill' || b === 'bill' ? a === b : a.lineId === b.lineId;

export function CounterScreen({
  counter,
  money,
  user,
  staff,
  branchId,
  shopName,
  deviceCode = null,
  offline,
  syncTick,
  onRefresh,
  onLock,
  onOpenHealth,
  onSaved,
}: {
  counter: CounterScreenCounter;
  money: MoneyFormat;
  /** The person selling: every bill is theirs (POS spec §5). */
  user: StaffUser;
  /** Who may be picked as an approver (unlockable staff). */
  staff: StaffUser[];
  branchId: string | null;
  /** Printed at the top of every bill. */
  shopName: string;
  /** This counter's code, on the pick list (W2-28). */
  deviceCode?: string | null;
  /** What the status bar shows: while offline, the offline daily cap applies (POS spec §15). */
  offline: boolean;
  /** Goes up after every pull: a payment method hidden or shown since changes the pay buttons (W2-69). */
  syncTick: number;
  /** Pulls now: the recall list wants the latest (W2-71). */
  onRefresh?: () => Promise<unknown>;
  onLock: () => void;
  /** Counter health (`Alt+S`, POS spec §14), from More. */
  onOpenHealth: () => void;
  /** A bill was saved: the unsynced count goes up (POS spec §7). */
  onSaved?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  const phoneBox = useRef<HTMLInputElement>(null);
  const noteBox = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [selected, setSelected] = useState(0);
  const [catalog, setCatalog] = useState<{ items: number; ready: boolean } | null>(null);
  const latest = useRef(0);
  /** The answer for the text in the box, so Enter right after typing (a scan) adds the right item. */
  const answer = useRef<Promise<SearchResult[]>>(Promise.resolve([]));
  /** What was scanned while a held bill is opening (W2-72), for that bill; null when none is. */
  const later = useRef<string[] | null>(null);
  const shown = useRef({ results, selected });
  useEffect(() => {
    shown.current = { results, selected };
  }, [results, selected]);

  const { openBill: kept, tiers, change, clear, load, get, saveFailed } = useOpenBill(counter, user.id);
  /** How many bills of the branch are held and open nowhere (POS spec §17), shown on the recall key. */
  const [heldCount, setHeldCount] = useState(0);
  const [zone, setZone] = useState<Zone>('search');
  const [lineSel, setLineSel] = useState(0);
  const [lit, setLit] = useState<Lit | null>(null);
  const [dialog, showDialog] = useState<DialogState | null>(null);
  const [over, setOver] = useState<OverState | null>(null);
  /** Another pop-up, or none: what was over the last one goes with it. */
  const setDialog = (next: SetStateAction<DialogState | null>) => {
    setOver(null);
    setVoidRefusal(null);
    showDialog(next);
  };
  /** Why the bill chosen in the Void pop-up can't be voided: said over its list, which stays (W2-59 part D). */
  const [voidRefusal, setVoidRefusal] = useState<string | null>(null);
  /** What the last key came to (W2-59): `setMessage` for what it could not do, `say` for what it did. */
  const { shown: message, ok: say, bad: setMessage } = useMessages();
  /** The bill just printed, until the next one starts (POS spec §12, after the commit). */
  const [printed, setPrinted] = useState<PrintedBill | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  /** Rounding, payment methods and the print profile; null before the first pull. */
  const [settings, setSettings] = useState<CheckoutSettings | null>(null);
  /** The seller's discount limit; null until their roles have loaded, and no approval is judged before then. */
  const [maxDiscountBp, setMaxDiscountBp] = useState<number | null>(null);
  const [sellerGrants, setSellerGrants] = useState<RoleGrant[]>([]);
  /** This counter's customers (POS spec §15), refreshed whenever the customer dialog opens. */
  const [customers, setCustomers] = useState<CounterCustomer[]>([]);
  /** The fitters' names by id (W2-39), for printed Labour Charges; refreshed whenever Alt+B opens. */
  const [fitterNames, setFitterNames] = useState<Record<string, string>>({});
  const knowFitters = (list: readonly CounterFitter[]) =>
    setFitterNames(Object.fromEntries(list.map((f) => [f.id, f.name])));

  const errorKey = (code: DomainErrorCode) =>
    i18n.exists(`error.${code}`) ? `error.${code}` : 'error.other';
  const show = (code: DomainErrorCode) => setMessage(t(errorKey(code)));

  const box = useLineBox({
    bill: kept,
    change,
    minorUnits: money.minorUnits,
    onKept: () => setMessage(null),
    onProblem: (code, field) =>
      code === 'discount_too_large'
        ? setMessage(t(field === 'price' ? 'line.priceUnderDiscount' : 'line.discountTooLarge'))
        : show(code),
    toLines: () => focusLines(),
    toSearch: (keys) => toSearch(keys),
    onEntered: (lineId) => askApproval({ lineId }),
    onNoDiscount: () => setMessage(t('line.noDiscount')),
    // Nothing to discount on a bill that only takes back, as its button says.
    onBillDiscount: () => first(() => (get()?.bill.lines.length ? openDiscount() : undefined)),
  });
  /** An action, once what is being typed on a line is kept; when it can't be, the bar says why and nothing happens. */
  const first = (run: () => unknown) => {
    if (box.keep()) run();
  };
  /** With what is being typed on it; approvals are judged on what is kept. */
  const openBill = box.shown;

  const lines = openBill?.bill.lines ?? [];
  /** Labour Charges (W2-39): rows after the items; the selection runs over both. */
  const labour = openBill ? labourOf(openBill.bill) : [];
  const rowCount = lines.length + labour.length;
  /** What comes back, above them (W2-66): the selection counts it below 0, its last row being −1. */
  const backCount = openBill ? returnedRows(openBill.bill).length : 0;
  const tierId = openBill?.bill.tierId;
  const amounts = openBill ? billAmounts(openBill.bill) : null;
  const pending = kept && maxDiscountBp !== null ? pendingApprovals(kept.bill, maxDiscountBp) : [];
  const total = openBill && settings ? saleTotal(openBill.bill, settings.increment) : null;
  /** Its pick list can't show prices yet (W2-73, D-182). */
  const pricesWait =
    pending.length > 0 ||
    (openBill !== null && settings !== null && pendingLabour(openBill.bill, settings.labourLimit).length > 0);
  /** What comes back on this bill (W1-13, POS spec §19). */
  const returns = openBill?.bill.returns ?? null;
  /** The pad pays, refunds or settles an even exchange (POS-17, D-053). */
  const padMode: PadMode =
    returns === null || total === null
      ? 'pay'
      : total.total < 0
        ? 'refund'
        : total.total === 0
          ? 'even'
          : 'pay';

  // Read again after each pull (W2-69), but never under an open pop-up: what is typed in a split payment stays, and
  // finalizing checks the methods again anyway.
  const popupOpen = dialog !== null;
  /** Find bill, by itself or behind the return it opened: the same one, so it comes back as it was (W2-76). */
  const findBill =
    dialog?.kind === 'findBill' ? dialog : dialog?.kind === 'return' ? (dialog.over ?? null) : null;
  useEffect(() => {
    if (popupOpen) return;
    let stop = false;
    void counter.checkout().then((s) => {
      if (!stop) setSettings(s);
    });
    return () => {
      stop = true;
    };
  }, [counter, syncTick, popupOpen]);

  // The seller's discount limit, from their roles in this branch (PRD §4).
  useEffect(() => {
    let stop = false;
    void counter.grants(user.id).then((g) => {
      if (stop) return;
      setMaxDiscountBp(effectiveLimits(g, branchId).maxDiscountBp);
      setSellerGrants(g);
    });
    return () => {
      stop = true;
    };
  }, [counter, user.id, branchId]);

  useEffect(() => {
    let stop = false;
    void counter.fitters().then((list) => {
      if (!stop) setFitterNames(Object.fromEntries(list.map((f) => [f.id, f.name])));
    });
    return () => {
      stop = true;
    };
  }, [counter]);

  useEffect(() => {
    let stop = false;
    void counter.customers().then((list) => {
      if (!stop) setCustomers(list);
    });
    return () => {
      stop = true;
    };
  }, [counter]);

  // The person's held bills on this counter; reading them sweeps the expired ones (POS spec §17).
  const heldList = useCallback(() => counter.heldBills(), [counter]);
  const waiting = (list: readonly HeldBill[]) => list.filter((h) => h.open === null).length;
  /** Goes up with every change made to a held bill here: the list and the count are read again. */
  const [heldTick, setHeldTick] = useState(0);
  /** A step was written: read again, and sent at once like a bill. */
  const heldChanged = () => {
    setHeldTick((n) => n + 1);
    onSaved?.();
  };
  useEffect(() => {
    let stop = false;
    void heldList().then((list) => {
      if (!stop) setHeldCount(waiting(list));
    });
    return () => {
      stop = true;
    };
  }, [heldList, syncTick, heldTick]);

  // Who the bill is for, and whether it may go on account (POS spec §15).
  const billCustomer = openBill?.customer ?? null;
  const customerRow = billCustomer ? customers.find((c) => c.id === billCustomer.id) : undefined;
  /** What tells them apart from another of the same name; the balance is in the On account pop-up. */
  const customerDetails = [
    billCustomer?.code,
    customerRow?.city,
    customerRow?.phones[0] && maskPhone(customerRow.phones[0]),
  ]
    .filter(Boolean)
    .join(' · ');
  const maySellCredit = can(sellerGrants, 'pos.credit.sell', branchId);
  const onAccountBlocked = !customerRow?.account.creditAllowed
    ? t('credit.needsCustomer')
    : !maySellCredit
      ? t('credit.notPermitted')
      : null;

  /** The lines of a bill as its pop-ups count them: what is sold, its Labour Charges, and what comes back. */
  const linesOf = (b: Bill) =>
    billLineCount(b) + (b.returns?.lines.length ?? 0) + (b.returns?.labour?.length ?? 0);

  // Until the first catalog load has finished, show its progress instead of the search (POS spec §9).
  const ready = catalog?.ready ?? false;
  useEffect(() => {
    if (ready) return;
    let stop = false;
    const check = async () => {
      const c = await counter.catalog();
      if (!stop) setCatalog(c);
    };
    void check();
    const timer = setInterval(() => void check(), CATALOG_POLL_MS);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [counter, ready]);

  // The bill lines take the keyboard when their zone is on. In the search, a pop-up closed with Esc gives the keys back
  // to it, or the next scan would go nowhere (a pop-up whose own field took the keys at once leaves them with nobody).
  const covered = dialog !== null && dialog.kind !== 'opening';
  useEffect(() => {
    if (covered) return;
    // A box of a line, or a button beside it, has them already.
    if (zone === 'bill') {
      if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
    } else if (document.activeElement === document.body) input.current?.focus();
  }, [zone, covered]);

  const type = (value: string, tier = tierId) => {
    setText(value);
    const request = ++latest.current;
    const { query } = quantityPrefix(value);
    if (query.trim() === '') {
      answer.current = Promise.resolve([]);
      setResults([]);
      return;
    }
    const found = counter.search(query, tier ? { tierId: tier } : undefined);
    answer.current = found;
    void found.then((r) => {
      if (request !== latest.current) return;
      setResults(r);
      setSelected(0);
    });
  };

  const focusSearch = () => {
    setZone('search');
    input.current?.focus();
    input.current?.select();
  };
  /** From a box of the bill to the search; the keys of a scan that landed in the box start it (W2-59). */
  const toSearch = (keys: string | null) => {
    focusSearch();
    if (keys !== null) type(keys);
  };
  const focusLines = () => {
    setZone('bill');
    panel.current?.focus();
  };
  /** A row goes or its numbers change: keys that were in it go to the lines. False when they are elsewhere. */
  const leaveRow = (id: string) => {
    if (!document.getElementById(`line-${id}`)?.contains(document.activeElement)) return false;
    focusLines();
    return true;
  };
  const light = (id: string) => setLit((now) => ({ id, beat: now?.beat === 'a' ? 'b' : 'a' }));
  const clearSearch = () => {
    type('');
    input.current?.focus();
  };
  const move = (key: string) => {
    const next = moveSelection(selected, key, results.length);
    if (next !== null) setSelected(next);
    return next !== null;
  };
  const toLines = () => {
    const ob = get();
    const n = ob ? billLineCount(ob.bill) : 0;
    const back = ob ? returnedRows(ob.bill).length : 0;
    if (n + back === 0) return;
    // On the last new item, as before; with only a return, on the first thing that comes back.
    setLineSel((s) => (n === 0 && s >= 0 ? -back : Math.max(-back, Math.min(s, n - 1))));
    setZone('bill');
  };

  /** Opens the approval a target still needs, if any (POS spec §10). */
  const askApproval = (target: ApprovalTarget) => {
    const ob = get();
    if (!ob || maxDiscountBp === null) return;
    const p = pendingApprovals(ob.bill, maxDiscountBp).find((x) => sameTarget(x.target, target));
    if (p) setDialog({ kind: 'approval', pending: p });
  };

  /**
   * Adds an item; the broken rule comes back, e.g. `price_required` for an item without a list price. `waited`: it was
   * scanned a while ago (W2-72), and what is in the search by now is the next scan.
   */
  const addBillItem = (
    item: BillItem,
    qty: Qty,
    unitPrice?: Money,
    waited = false,
  ): DomainErrorCode | null => {
    const id = uuidv7();
    const err = change((ob) => addItem(ob, item, qty, id, unitPrice));
    if (err) return err;
    setMessage(null);
    setPrinted(null);
    const now = get()!.bill.lines;
    const added = now.findIndex((l) => l.id === id);
    const at = added >= 0 ? added : now.findLastIndex((l) => l.itemId === item.itemId);
    setLineSel(at);
    light(now[at]!.id);
    if (!waited) type('');
    if (unitPrice !== undefined) askApproval({ lineId: id });
    return null;
  };

  /**
   * Enter (or a scan): the selected result, once the search for what is in the box has answered. `typed`: what was put in
   * the box this very moment, before the screen shows it.
   */
  const addSelected = async (typed = text) => {
    if (later.current !== null) {
      // A held bill is opening: this is for that one.
      if (typed.trim() !== '') later.current.push(typed);
      return type('');
    }
    const number = heldNumber(typed);
    if (number !== null)
      return first(() => {
        type('');
        void openScanned(number);
      });
    const request = latest.current;
    const { qty, query } = quantityPrefix(typed);
    if (query.trim() === '' || !openBill) return;
    const list = await answer.current;
    if (request !== latest.current) return;
    const { results: onScreen, selected: sel } = shown.current;
    const r = list[list === onScreen ? sel : 0];
    if (!r) return;
    const item = await counter.billItem(r.id, openBill.bill.tierId);
    if (!item) return;
    // Whether the item has a price is the domain's call: without one, the salesman types it (POS spec §10).
    const err = addBillItem(item, qty);
    if (err === 'price_required') setDialog({ kind: 'newPrice', item, qty });
    else if (err) show(err);
  };

  /** One click on a result adds it (W2-59); the second click of a double click adds nothing more. */
  const clicked = useRef({ at: 0, adding: false });
  const addClicked = async (index: number) => {
    input.current?.focus();
    if (clicked.current.adding) return;
    clicked.current = { at: Date.now(), adding: true };
    setSelected(index);
    shown.current = { results, selected: index };
    try {
      await addSelected();
    } finally {
      clicked.current.adding = false;
    }
  };

  /**
   * Stock position (`Alt+I`, W2-48): opens on the search text and the selected result, or on the selected bill line's
   * item when the lines have the keys.
   */
  const openPosition = () => {
    const ob = get();
    const returned = ob?.bill.returns?.lines ?? [];
    const line =
      zone !== 'bill' ? undefined : lineSel < 0 ? returned[lineSel + backCount] : ob?.bill.lines[lineSel];
    if (ob && line)
      return setDialog({ kind: 'position', text: ob.items[line.itemId]?.code ?? '', itemId: line.itemId });
    const { results: onScreen, selected: sel } = shown.current;
    setDialog({ kind: 'position', text: quantityPrefix(text).query, itemId: onScreen[sel]?.id ?? null });
  };

  /** Enter on the Stock position: one of the item at the bill's tier, as from the search (POS spec §10). */
  const addFromPosition = async (itemId: string) => {
    setDialog(null);
    const ob = get();
    if (!ob) return;
    const item = await counter.billItem(itemId, ob.bill.tierId);
    if (!item) return;
    const one = 1000 as Qty;
    const err = addBillItem(item, one);
    if (err === 'price_required') setDialog({ kind: 'newPrice', item, qty: one });
    else if (err) show(err);
  };

  const editLine = (edit: Parameters<typeof tryEdit>[1]) => {
    const err = change((ob) => tryEdit(ob, edit));
    if (err) show(err);
    else setMessage(null);
    return err;
  };

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      clearSearch();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void addSelected();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      if (later.current === null) toLines();
    } else if (move(e.key)) e.preventDefault();
  };

  /** One more or one less; the least is 1. */
  const step = (index: number, by: 1 | -1) => {
    const line = get()?.bill.lines[index];
    if (!line || (by < 0 && line.qty <= QTY_SCALE)) return;
    leaveRow(line.id);
    editLine((b) => setQty(b, line.id, (line.qty + by * QTY_SCALE) as Qty));
  };
  /** The row of what comes back that a selection below 0 is on (W2-66). */
  const returnedAt = (index: number): ReturnedRow | undefined => {
    const rows = returnedRows(get()?.bill);
    return rows[index + rows.length];
  };
  /** Takes one row of what comes back off (W2-66, D-174); with the last one the return is off. */
  const removeReturned = (index: number) => {
    const row = returnedAt(index);
    if (!row) return;
    const hadKeys =
      leaveRow(row.kind === 'item' ? row.id : `labour-${row.originalLineNo}`) || zone === 'bill';
    editLine((b) => removeReturnLine(b, row));
    const now = get()!.bill;
    // The rows above it count one less from the first new one, and the one after it takes its place.
    const back = returnedRows(now).length;
    const rows = billLineCount(now);
    if (back + rows > 0) setLineSel((s) => Math.max(-back, Math.min(s <= index ? s + 1 : s, rows - 1)));
    else if (hadKeys) focusSearch();
  };
  /** Takes a row off: an item, Labour Charges (W2-39), or something that comes back. */
  const removeRow = (index: number) => {
    // Whatever is being typed goes with the row, or is kept on another.
    box.settle();
    if (index < 0) return removeReturned(index);
    const ob = get();
    if (!ob) return;
    const line = ob.bill.lines[index];
    const charge = labourOf(ob.bill)[index - ob.bill.lines.length];
    if (!line && !charge) return;
    // The last line of a recalled bill stays: only an owner makes a held bill go away (owner, 2026-12-29).
    if (ob.held && lastHeldLine(ob.bill)) return setMessage(t('recall.lastLine'));
    const hadKeys = leaveRow((line ?? charge)!.id) || zone === 'bill';
    editLine((b) => (line ? removeLine(b, line.id) : removeLabour(b, charge!.id)));
    const left = billLineCount(get()!.bill);
    // Above the new ones, what comes back can still be selected.
    if (left + backCount > 0)
      setLineSel((s) => Math.max(-backCount, Math.min(index < s ? s - 1 : s, left - 1)));
    // The search keeps the keys when it had them.
    else if (hadKeys) focusSearch();
  };

  const lineAction = (key: string) => {
    const ob = get();
    if (!ob) return;
    if (key === 'Delete') return removeRow(lineSel);
    if (lineSel < 0) return setMessage(t('return.rowKeys'));
    // Labour Charges: the amount once, nothing to change but take it off.
    if (lineSel >= ob.bill.lines.length && labourOf(ob.bill).length > 0)
      return setMessage(t('labour.onlyRemove'));
    const line = ob.bill.lines[lineSel];
    if (!line) return;
    step(lineSel, key === '+' ? 1 : -1);
  };

  /** `Q`, `P`, `D` or `Shift+D` on the selected row (W2-80, D-189). */
  const letter = (e: KeyboardEvent<HTMLElement>, to: LineKey) => {
    const line = get()?.bill.lines[lineSel];
    if (line || to === 'bill') return box.go(e, line?.id ?? '', to);
    // A row without boxes: `Q` opens *Change* on what comes back, once no scan can have begun with it.
    if (lineSel < 0 && to === 'qty') return box.began(e, () => void openReturn(undefined, lineSel));
    setMessage(t(lineSel < 0 ? 'return.rowKeys' : 'labour.onlyRemove'));
    box.began(e);
  };

  const onBillKey = (e: KeyboardEvent<HTMLElement>) => {
    if (dialog !== null || e.ctrlKey || e.metaKey || e.altKey || e.target !== panel.current) return;
    if (box.goesOn(e)) return;
    const k = e.key;
    const to = lineKey(k, e.shiftKey);
    const next = moveSelection(lineSel + backCount, k, backCount + rowCount);
    if (next !== null) {
      e.preventDefault();
      setLineSel(next - backCount);
    } else if (k === 'Escape' || k === 'Tab') {
      e.preventDefault();
      focusSearch();
    } else if (k === '+' || k === '=' || k === '-') {
      e.preventDefault();
      lineAction(k === '=' ? '+' : k);
    } else if (k === 'Delete' || k === 'Backspace') {
      e.preventDefault();
      lineAction('Delete');
    } else if (to !== null) {
      e.preventDefault();
      if (!e.repeat) letter(e, to);
    } else if (k.length === 1) {
      // Any other letter types into the search (POS spec §11).
      e.preventDefault();
      focusSearch();
      type(text + k);
    }
  };

  /** A walk-in's phone that isn't one stops the payment, and the cursor goes to it (W2-59, POS spec §15). */
  const wrongPhone = (phone: string | null | undefined) =>
    (phone ?? '').trim() !== '' && normalizePhone(phone!) === null;
  const phoneStops = (phone: string | null | undefined) => {
    if (!wrongPhone(phone)) return false;
    setMessage(t('bill.badPhone'));
    phoneBox.current?.focus();
    phoneBox.current?.select();
    return true;
  };

  /** Opens a payment popup (POS spec §12): never for an empty bill, nor while a price waits for an approval. */
  const openPay = async (kind: 'cash' | 'split' | PaymentMethodRow) => {
    const ob = get();
    const empty = ob !== null && billLineCount(ob.bill) === 0 && (ob.bill.returns ?? null) === null;
    if (!ob || empty || maxDiscountBp === null || phoneStops(ob.walkinPhone)) return;
    if (pendingApprovals(ob.bill, maxDiscountBp).length > 0) return setMessage(t('pay.approveFirst'));
    // Fresh each time: the first pull may have brought the methods since the screen opened.
    const s = await counter.checkout();
    setSettings(s);
    if (!s || s.methods.length === 0) return setMessage(t('pay.notReady'));
    // A limit lowered since a charge went on: it waits for an approval (W2-39); take it off and add it again.
    if (pendingLabour(ob.bill, s.labourLimit).length > 0) return setMessage(t('labour.approveFirst'));
    if (typeof kind === 'string') {
      setMessage(null);
      return setDialog({ kind });
    }
    // Hidden in the back office since the button was drawn (W2-69): it goes, and says why.
    const method = s.methods.find((x) => x.code === kind.code);
    if (!method) return setMessage(t('tender.unknown_method'));
    setMessage(null);
    setDialog({ kind: 'method', method });
  };

  /** F9 on a return: refund cash at the desk, or finalize an even exchange (POS-17). */
  const payOrRefund = () => {
    if (padMode === 'refund') return openRefund('cash');
    if (padMode === 'even') return openRefund('even');
    void openPay('cash');
  };
  const openRefund = (to: 'cash' | 'account' | 'transfer' | 'even') => {
    const ob = get();
    if (!ob || (ob.bill.returns ?? null) === null || !settings || phoneStops(ob.walkinPhone)) return;
    if (maxDiscountBp !== null && pendingApprovals(ob.bill, maxDiscountBp).length > 0)
      return setMessage(t('pay.approveFirst'));
    setMessage(null);
    setDialog({ kind: 'refund', to });
  };
  /** A refund to account needs a customer with an account (PRD W7); the customer list only has such customers. */
  const refundAccountBlocked = customerRow ? null : t('refund.needsCustomer');

  const methodName = (code: string) => methodNameIn(settings, code);
  const tenantZone = () => settings?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const nameOf = (id: string) =>
    staff.find((u) => u.id === id)?.fullName ?? (id === user.id ? user.fullName : id);
  const { itemsOf, printDocument, printCopy } = billPrinter({
    counter,
    settings,
    shopName,
    money,
    timeZone: tenantZone(),
    customers,
    fitters: fitterNames,
    deviceCode,
    user,
    nameOf,
    t,
    onSettings: setSettings,
  });

  /**
   * Finalize & print (POS spec §12): saved first, in one local transaction; printed only after the commit. An
   * on-account part over the customer's limit or the offline cap first asks for an approval (POS spec §15).
   */
  const pay = async (
    tender: Tender,
    creditApproval: CreditApproval | null = null,
    refundApproval: ReturnApprovalBy | null = null,
  ): Promise<string | null> => {
    const ob = get();
    const customerId = ob?.customer?.id ?? null;
    const amount = onAccountAmount(tender.payments);
    if (amount > 0 && creditApproval === null) {
      if (customerId === null) return 'tender.on_account_needs_customer';
      const figures = await counter.creditFigures(customerId, offline);
      const c = checkCredit({ ...figures, amount });
      if (!c.allowed) return 'tender.on_account_needs_customer';
      if (c.needs.length > 0) {
        setOver({
          kind: 'credit',
          tender,
          figures,
          amount,
          needs: c.needs,
          overLimitBy: c.overLimitBy,
          overCapBy: c.overCapBy,
        });
        return null;
      }
    }
    let saved;
    try {
      saved = await counter.finalize({
        userId: user.id,
        id: uuidv7(),
        createdAtMs: nowMs(),
        clientVersion: CLIENT_VERSION,
        tender,
        offline,
        creditApproval,
        refundApproval,
      });
    } catch (err) {
      if (err instanceof DomainError) return errorKey(err.code);
      void counter.log('bill.finalize_failed', { sellerId: user.id, error: String(err) });
      return 'pay.failed';
    }
    const { document, repeated } = saved;
    setDialog(null);
    await clear();
    // A second Enter gets the same bill back: it was printed the first time.
    if (!repeated)
      printDocument(
        document,
        Object.fromEntries(
          Object.entries(ob?.items ?? {}).map(([id, i]) => [
            id,
            { code: i.code, name: itemName(i), unit: i.unit ?? null },
          ]),
        ),
        null,
      );
    // The balances on screen stay as pulled; the next pull brings this bill into them.
    void counter.customers().then(setCustomers);
    setPrinted(printedBill(document, { methodName, customerName: ob?.customer?.name ?? null }));
    onSaved?.();
    focusSearch();
    return null;
  };

  /** Find bill (`Alt+P`, W2-49, D-158): opens with the last sync's time, which the list and the balance show. */
  const openFindBill = async () =>
    setDialog({ kind: 'findBill', syncedAt: (await counter.status()).lastSyncAt });

  const openTier = () => tiers.length > 0 && setDialog({ kind: 'tier' });
  const openCustomer = async () => {
    const [list, recent] = await Promise.all([counter.customers(), counter.recentCustomers()]);
    setCustomers(list);
    setDialog({ kind: 'customer', recent });
  };
  /** Picks the bill's customer (or walk-in) and their tier, as F7 would change it (POS spec §15). */
  const chooseCustomer = async (choice: CustomerChoice) => {
    const ob = get();
    if (!ob) return;
    const fallback = tiers.find((x) => x.isDefault)?.id ?? ob.bill.tierId;
    const theirs = choice.customer?.account.tierId;
    const tier =
      theirs !== undefined ? (tiers.some((x) => x.id === theirs) ? theirs : ob.bill.tierId) : fallback;
    const prices = await counter.tierPrices([...new Set(ob.bill.lines.map((l) => l.itemId))], tier);
    const c = choice.customer;
    const err = change((x) =>
      setCustomer(
        x,
        { customer: c && { id: c.id, code: c.code, name: c.name }, walkinPhone: choice.walkinPhone },
        tier,
        prices,
      ),
    );
    if (err) return show(err);
    setDialog(null);
    setMessage(null);
    type(text, tier);
    focusSearch();
  };
  const openOnAccount = async () => {
    const ob = get();
    const id = ob?.customer?.id;
    if (!ob || !id || billLineCount(ob.bill) === 0 || maxDiscountBp === null || onAccountBlocked !== null)
      return;
    if (pendingApprovals(ob.bill, maxDiscountBp).length > 0) return setMessage(t('pay.approveFirst'));
    const s = await counter.checkout();
    setSettings(s);
    if (!s) return setMessage(t('pay.notReady'));
    if (pendingLabour(ob.bill, s.labourLimit).length > 0) return setMessage(t('labour.approveFirst'));
    setDialog({ kind: 'onAccount', figures: await counter.creditFigures(id, offline) });
  };
  const lineCount = () => {
    const ob = get();
    return ob ? billLineCount(ob.bill) : 0;
  };
  /** Clear (`Alt+C`): the whole bill, a marked return with nothing sold too (POS spec §19). */
  const openClear = () => {
    box.settle();
    if (lineCount() > 0 || (get()?.bill.returns ?? null) !== null) setDialog({ kind: 'clear' });
  };
  /** `Alt+B` Labour Charges (W2-39, D-149): the active fitters, under the shop's limit as this counter knows it. */
  const openLabour = async () => {
    if (!get()) return;
    const s = settings ?? (await counter.checkout());
    if (!s) return setMessage(t('pay.notReady'));
    const all = await counter.fitters();
    knowFitters(all);
    const fitters = all.filter((f) => f.active);
    setMessage(null);
    setDialog({ kind: 'labour', fitters, limit: s.labourLimit });
  };
  /** Puts the charge on the bill; `by` is the approval above the limit. */
  const putLabour = (
    fitter: CounterFitter,
    amount: Money,
    limit: Money,
    by: Parameters<typeof addLabourLine>[5],
  ) => {
    const id = uuidv7();
    const err = change((ob) => addLabourLine(ob, fitter, amount, id, limit, by));
    if (err) return err;
    setMessage(null);
    setPrinted(null);
    setDialog(null);
    setLineSel(billLineCount(get()!.bill) - 1);
    light(id);
    focusSearch();
    return null;
  };

  /** Hold (`F8`, POS spec §17): only a bill with lines, by someone who may hold. */
  const openHold = () => {
    if (!can(sellerGrants, 'pos.sale.hold', branchId)) return setMessage(t('hold.notPermitted'));
    if (lineCount() === 0) return setMessage(t('hold.empty'));
    setDialog({ kind: 'hold' });
  };
  /**
   * What a held bill's list may say in money (W2-73, D-182): its own figures, unless whoever held it unticked them, or
   * `waits`: a price past their limit still needs an approval, and no customer may hold a price nobody has allowed.
   */
  const pricesFor = async (held: OpenBill): Promise<{ prices: PickListJob['prices']; waits: boolean }> => {
    if (held.pickListPrices === false) return { prices: null, waits: false };
    const [now, grants] = await Promise.all([
      settings ?? counter.checkout(),
      counter.grants(held.bill.sellerId),
    ]);
    if (now === null) return { prices: null, waits: false };
    const { maxDiscountBp } = effectiveLimits(grants, branchId);
    if (!pricesApproved(held.bill, { maxDiscountBp, labourLimit: now.labourLimit }))
      return { prices: null, waits: true };
    return { prices: { figures: billFigures(held.bill, now.increment), money }, waits: false };
  };
  /** A held bill's pick list (W2-28, D-140): the racks read now, from this counter's items; paper only, so a print that
   * fails changes nothing and Alt+K in the recall list prints it again. True when its prices are still to be approved. */
  const printPickList = async (held: Omit<JustHeld['held'], 'number'>, number: string): Promise<boolean> => {
    try {
      const { prices, waits } = await pricesFor(held.bill);
      const ids = [...new Set(held.bill.bill.lines.map((l) => l.itemId))];
      const racks = Object.fromEntries(
        await Promise.all(
          ids.map(async (id) => [id, (await counter.billItem(id, null))?.bin ?? null] as const),
        ),
      );
      counter.printPickList({
        number,
        bill: held.bill,
        label: held.label,
        heldAt: held.heldAt,
        deviceCode: held.heldOn,
        sellerName: nameOf(held.heldBy),
        racks,
        prices,
        profile: settings?.printProfile ?? null,
        shopName,
        locale: money.locale,
        timeZone: tenantZone(),
      });
      return waits;
    } catch (err) {
      void counter.log('bill.pick_list_failed', { sellerId: user.id, error: String(err) });
      return false;
    }
  };
  const holdNow = async (
    label: string | null,
    pickList: boolean,
    prices: boolean,
  ): Promise<string | null> => {
    try {
      const held = await counter.holdBill({ userId: user.id, label, pickList, prices });
      await clear();
      setDialog(null);
      setMessage(null);
      // Printed after the hold is kept, as a bill prints after it is committed.
      if (pickList) await printPickList(held, held.number);
      const name = held.label ?? held.bill.customer?.name ?? t('hold.walkin');
      say(t(pickList ? 'hold.donePickList' : 'hold.done', { name }));
      heldChanged();
      focusSearch();
      return null;
    } catch (err) {
      if (err instanceof DomainError) return holdErrorKey(err.code);
      void counter.log('bill.hold_failed', { sellerId: user.id, error: String(err) });
      return 'hold.failed';
    }
  };
  const holdErrorKey = (code: DomainErrorCode) =>
    i18n.exists(`hold.error.${code}`) ? `hold.error.${code}` : errorKey(code);
  /**
   * Recall (`Shift+F8`): a held bill becomes the open bill, on this counter only; a bill with lines is held first. An
   * owner's PIN (`approvedBy`) takes it over from a counter with no contact. `paper`: the number of the pick list that was
   * scanned for it (W2-72).
   */
  const recallHeld = async (
    held: HeldBill,
    warned: boolean,
    approvedBy: string | null = null,
    paper: string | null = null,
  ): Promise<RecallAnswer> => {
    const swap = lineCount() > 0;
    // Before the server is asked: it would hold the bill for this counter.
    if (!swap && (get()?.bill.returns ?? null) !== null) return { say: t('hold.error.return_open') };
    try {
      const r = await counter.openHeld({ id: held.id, userId: user.id, swap, warned, approvedBy });
      if (!r.ok) {
        setHeldTick((n) => n + 1);
        if (r.problem === 'holder_offline') return { ask: 'holderOffline' };
        const now = r.held ?? held;
        if (r.problem === 'needs_owner') {
          // The PIN is asked over the list, which has to be there first: of two pop-ups that open together the one below
          // would hide the one on top from a screen reader.
          if (paper !== null)
            flushSync(() => setDialog({ kind: 'recall', start: { id: now.id, ask: null } }));
          setOver({ kind: 'heldTake', held: now, warned });
          return null;
        }
        if (r.problem === 'billed' && paper !== null) {
          // Billed on another counter a moment ago: the server says on which bill.
          const over = await counter.heldByNumber(paper);
          if (over.status !== 'held') return { say: whyNotHeld(over) };
        }
        return {
          say: t(`recall.problem.${r.problem}`, {
            counter: r.problem === 'needs_internet' ? now.contentOn : (now.open?.on ?? ''),
            name: nameOf(now.open?.by ?? ''),
          }),
        };
      }
      load(r.bill);
      setDialog(null);
      setMessage(null);
      setPrinted(null);
      if (swap) say(t('recall.held'));
      else if (paper !== null)
        say(
          t('recall.scan.opened', {
            name: r.bill.held?.label ?? r.bill.customer?.name ?? t('hold.walkin'),
          }),
        );
      heldChanged();
      const { lines, tierId } = r.bill.bill;
      const since = pricesSince(
        r.bill.bill,
        await counter.tierPrices([...new Set(lines.map((l) => l.itemId))], tierId),
      );
      if (since.length > 0) setDialog({ kind: 'prices', since });
      // After a scan the search has the keys already, and maybe half of the next scan.
      else if (paper === null) focusSearch();
      return null;
    } catch (err) {
      if (err instanceof DomainError) return { say: t(holdErrorKey(err.code)) };
      void counter.log('bill.recall_failed', { sellerId: user.id, error: String(err) });
      return { say: t('hold.failed') };
    }
  };
  const whyNotHeld = (found: Exclude<ScannedHeld, { status: 'held' }>): string => {
    if (found.status === 'no_answer') return t('recall.scan.noAnswer', { counter: found.printedOn });
    if (found.status === 'unknown') return t('recall.scan.unknown');
    if (found.status === 'billed' && found.saleNumber !== null)
      return t('recall.scan.billed', { number: found.saleNumber });
    return t(`recall.problem.${found.status}`);
  };
  /**
   * Opens the held bill of a scanned pick list by the rules of Recall (W2-72, D-181); what Recall asks first is asked in
   * its list, on that bill. True once the bill is on the screen.
   */
  const openByNumber = async (number: string): Promise<boolean> => {
    setDialog({ kind: 'opening' });
    say(t('recall.scan.opening'));
    const refuse = (why: string) => {
      setDialog(null);
      setMessage(why);
      return false;
    };
    const askInList = (id: string, ask: RecallQuestion) => {
      openRecall({ id, ask });
      return false;
    };
    try {
      const found = await counter.heldByNumber(number);
      if (found.status !== 'held') return refuse(whyNotHeld(found));
      const { held } = found;
      if (get()?.held?.id === held.id) {
        setDialog(null);
        say(t('recall.scan.onScreen'));
        return true;
      }
      // Somebody else has it on this same counter: it comes with what they changed, so it is asked.
      if (held.open?.here) return askInList(held.id, 'take');
      const answer = await recallHeld(held, false, null, number);
      if (answer === null) return get()?.held?.id === held.id;
      return 'ask' in answer ? askInList(held.id, answer.ask) : refuse(answer.say);
    } catch (err) {
      void counter.log('bill.recall_failed', { sellerId: user.id, error: String(err) });
      return refuse(t('hold.failed'));
    }
  };
  /**
   * A pick list is scanned. Until its bill is open, what is scanned next waits: a part goes on that bill, never on the one
   * before. When it doesn't open they go on no bill, and the message says why.
   */
  const openScanned = async (number: string) => {
    setZone('search');
    later.current = [];
    const left: string[] = [];
    let open = await openByNumber(number);
    while (open && later.current.length > 0) {
      const next = later.current.shift()!;
      const another = heldNumber(next);
      if (another !== null) open = await openByNumber(another);
      // One that fails is said below; the search must never stay waiting.
      else if (!(await addWaited(next).catch(() => false))) left.push(next);
    }
    later.current = null;
    if (open && left.length > 0) setMessage(t('recall.scan.notAdded', { codes: left.join(', ') }));
  };
  /** A part that waited for its bill, as Enter adds it; false when there is none, or its price has to be typed. */
  const addWaited = async (typed: string): Promise<boolean> => {
    const { qty, query } = quantityPrefix(typed);
    const tier = get()?.bill.tierId;
    if (tier === undefined) return false;
    const [found] = await counter.search(query, { tierId: tier });
    const item = found && (await counter.billItem(found.id, tier));
    return !!item && addBillItem(item, qty, undefined, true) === null;
  };
  /**
   * `Alt+K` in the recall list: prints the held bill's pick list again; the bill stays held. Its step comes first: the
   * paper's barcode is that step's number (W2-72).
   */
  const pickListAgain = async (held: HeldBill): Promise<string | null> => {
    const number = await counter.markPickListPrinted(held.id, user.id);
    if (number === null) return t('hold.error.not_found');
    heldChanged();
    return (await printPickList(held, number)) ? t('pickList.withoutPrices') : null;
  };
  const openRecall = (start?: { id: string; ask: RecallQuestion }) => {
    setDialog({ kind: 'recall', ...(start && { start }) });
    // A held bill is found by its customer's phone too.
    void counter.customers().then(setCustomers);
  };

  /** Void (`Alt+V`, POS spec §18): one of this counter's bills of today; the desk is asked first. */
  const openVoid = () => {
    foundBy.current = null;
    setDialog({ kind: 'void' });
  };
  const voidList = useCallback((filter: string) => counter.voidableBills(filter), [counter]);
  /** A bill that can't be voided: said over the list it was chosen from, or below when it came from a return. */
  const refuseVoid = (why: string) => {
    if (dialog?.kind === 'void') {
      setOver(null);
      return setVoidRefusal(why);
    }
    setDialog(null);
    setMessage(why);
    focusSearch();
  };
  const chooseVoid = async (bill: VoidListBill, answers: Answers = {}) => {
    setVoidRefusal(null);
    const desk: DeskCheck =
      bill.cashDue === 0
        ? { status: 'not_applicable', at: null, cashierName: null }
        : await counter.deskCheck(bill.number);
    if (desk.status === 'received' || desk.status === 'paid_out') {
      // A return's refund the desk has paid out (W2-54) is said as such.
      const refund = bill.cashDue < 0;
      return refuseVoid(
        desk.at === null
          ? t(refund ? 'void.refundPaidOutHere' : 'void.handedOverHere', { number: bill.number })
          : t(refund ? 'void.refundPaidOut' : 'void.handedOver', {
              number: bill.number,
              at: clock(desk.at),
              by: desk.cashierName ?? '',
            }),
      );
    }
    askOrDecide(bill, desk, answers, 'void');
  };
  /**
   * The next payment part to ask about (W1-23, D-111), or the decision once every part is known: before a void, each
   * part that brings money in; before a return of an unpaid bill (guard 1), only its cash.
   */
  const askOrDecide = (bill: VoidListBill, desk: DeskCheck, answers: Answers, purpose: 'void' | 'return') => {
    // A return refunded by bank, wallet or card (W2-54): the money left the shop at the counter.
    const sent = purpose === 'void' ? sentRefund(bill.payments) : null;
    if (sent !== null)
      return refuseVoid(t('void.refundSent', { number: bill.number, method: methodName(sent.method) }));
    const parts = paymentParts(bill.payments, desk.status).filter(
      (p) => purpose === 'void' || p.method === 'cash',
    );
    const part = parts.find((p) => p.known === null && answers[p.method] === undefined);
    if (part) return setOver({ kind: 'paymentQuestion', bill, desk, part, answers, purpose });
    if (purpose === 'return') return returnOrVoidInstead(bill, desk, answers);
    const checks = answeredParts(paymentParts(bill.payments, desk.status), answers) ?? [];
    const d = voidOrReturn(checks);
    if (d.decision === 'void') return setOver({ kind: 'voidApproval', bill, desk, answers });
    // A return whose refund was paid out (W2-54): it stays as it is; nothing to return.
    if (isRefund(bill.payments)) return refuseVoid(t('void.refundPaid', { number: bill.number }));
    if (d.decision === 'return') {
      // The money has reached the shop: the refund must be recorded, which only a return does.
      returnCleared.current = bill.id;
      setDialog(null);
      say(t('void.moneyArrived', { number: bill.number }));
      return void openReturn(bill.id);
    }
    refuseVoid(t('void.paymentMissing', { method: methodName(d.method), amount: m(d.amount) }));
  };
  const answerPayment = (arrived: boolean) => {
    if (over?.kind !== 'paymentQuestion') return;
    const answers: Answers = { ...over.answers, [over.part.method]: arrived ? 'arrived' : 'not_arrived' };
    askOrDecide(over.bill, over.desk, answers, over.purpose);
  };
  /** A bill cleared for a return by its payment answers: the return dialog doesn't ask again (W1-23). */
  const returnCleared = useRef<string | null>(null);
  /**
   * Guard 1 (W1-23, D-111), when the return dialog opens a bill: this counter's own cash bill of today that the desk
   * hasn't been paid for is voided and reissued instead. Another counter's bill goes on: only its own counter may
   * void it, and the desk keeps its refund until the bill is paid (guard 2). True to go on with the return. `wanted`:
   * false once nobody waits for the answer.
   */
  const returnGuard = async (
    b: { id: string; number: string },
    wanted: () => boolean = () => true,
  ): Promise<boolean> => {
    if (returnCleared.current === b.id) return true;
    const own = (await counter.voidableBills(b.number)).find((x) => x.id === b.id);
    if (!own || !own.payments.some((p) => p.method === 'cash' && p.amount > 0)) return true;
    const desk = await counter.deskCheck(own.number);
    if (desk.status === 'received' || desk.status === 'paid_out') return true;
    if (!wanted()) return false;
    askOrDecide(own, desk, {}, 'return');
    return false;
  };
  const returnOrVoidInstead = (bill: VoidListBill, desk: DeskCheck, answers: Answers) => {
    const cash =
      paymentParts(bill.payments, desk.status).find((p) => p.method === 'cash')?.answer ??
      answers.cash ??
      null;
    const today = todayIs();
    if (returnWouldBeVoid({ payments: bill.payments, cash, billBusinessDate: today, today }))
      return setOver({ kind: 'voidInstead', bill, desk, answers });
    returnCleared.current = bill.id;
    void openReturn(bill.id);
  };
  /** The approver's own PIN (`pos.void`, PLT-07), then the void in one local transaction, then the VOID print. */
  const attemptVoid = async (
    bill: VoidListBill,
    desk: DeskCheck,
    answers: Answers,
    ...[approver, pin, reason, note]: Parameters<ApprovalAttempt<VoidReason>>
  ): ReturnType<ApprovalAttempt<VoidReason>> => {
    const [before, grants] = await Promise.all([
      counter.getPinState(approver.id),
      counter.grants(approver.id),
    ]);
    const r = await checkVoidApprover({
      approver,
      approverState: before,
      approverGrants: grants,
      branchId: branchId ?? '',
      pin,
      verify: (v, x) => counter.verifyPin(v, x),
    });
    await counter.setPinState(approver.id, r.approverState);
    if (!before.locked && r.approverState.locked)
      await counter.recordPinEvent({
        kind: 'locked',
        userId: approver.id,
        byUserId: null,
        at: new Date().toISOString(),
      });
    await counter.log(`void.${r.result}`, {
      userId: user.id,
      approverId: approver.id,
      number: bill.number,
    });
    if (r.result === 'approved') {
      try {
        const done = await counter.voidBill({
          userId: user.id,
          approverId: approver.id,
          saleId: bill.id,
          reason,
          note,
          deskStatus: desk.status,
          answers,
        });
        printDocument(done.sale, (await itemsOf(done.sale)).items, null, done.void);
        setMessage(null);
        // Its cash is no longer to be brought to the desk.
        setPrinted(null);
        onSaved?.();
        // A voided return isn't reissued: the return is started again with F3 (W1-13).
        if (done.sale.version === 1) setDialog({ kind: 'reissue', sale: done.sale });
        else {
          setDialog(null);
          say(t('void.done', { number: bill.number }));
          focusSearch();
        }
      } catch (err) {
        setDialog(null);
        if (err instanceof DomainError) setMessage(t(voidErrorKey(err.code)));
        else {
          void counter.log('bill.void_failed', { number: bill.number, error: String(err) });
          setMessage(t('void.failed'));
        }
        focusSearch();
      }
    }
    return { result: r.result, failures: r.approverState.failures };
  };
  const voidErrorKey = (code: DomainErrorCode) =>
    i18n.exists(`void.error.${code}`) ? `void.error.${code}` : errorKey(code);
  /**
   * Reissue (POS spec §18): the voided bill's customer, tier, lines and prices as the open bill, linked to it. An open
   * bill is held first, in the same local transaction (W2-59 part D); when it can't be, the i18n key says why, the
   * pop-up stays, and the void stands.
   */
  const reissue = async (sale: SaleDocument): Promise<string | null> => {
    const { found } = await itemsOf(sale);
    const bill = reissueBill({
      document: sale,
      sellerId: user.id,
      allowsFraction: Object.fromEntries(
        Object.entries(found).flatMap(([id, item]) => (item ? [[id, item.allowsFraction]] : [])),
      ),
      lineIds: sale.lines.map(() => uuidv7()),
      labourIds: (sale.labour ?? []).map(() => uuidv7()),
    });
    // The fitters the Labour Charges name, as this counter has them now (W2-39).
    const charged = new Set((sale.labour ?? []).map((l) => l.fitterId));
    const fitters =
      charged.size === 0
        ? {}
        : Object.fromEntries(
            (await counter.fitters())
              .filter((f) => charged.has(f.id))
              .map((f) => [f.id, { code: f.code, name: f.name }]),
          );
    const c = sale.customerId === null ? undefined : customers.find((x) => x.id === sale.customerId);
    const ob = {
      version: 1 as const,
      bill,
      items: Object.fromEntries(
        Object.entries(found).map(([id, item]) => [
          id,
          item
            ? {
                code: item.code,
                name: item.name,
                variant: item.variant,
                spec: item.spec,
                unit: item.unit ?? null,
              }
            : { code: '', name: id, variant: null, spec: null, unit: null },
        ]),
      ),
      customer:
        sale.customerId === null
          ? null
          : { id: sale.customerId, code: c?.code ?? '', name: c?.name ?? sale.customerId },
      walkinPhone: sale.walkinPhone,
      note: sale.note ?? null,
      reissueOf: { id: sale.id, number: sale.number },
      ...(charged.size > 0 ? { fitters } : {}),
    };
    const swap = lineCount() > 0;
    try {
      await counter.openOver({ userId: user.id, bill: ob, swap });
    } catch (err) {
      if (err instanceof DomainError) return holdErrorKey(err.code);
      void counter.log('bill.reissue_failed', { number: sale.number, error: String(err) });
      return 'hold.failed';
    }
    load(ob);
    setDialog(null);
    say(swap ? t('recall.held') : t('void.reissuing', { number: sale.number }));
    heldChanged();
    focusSearch();
    return null;
  };
  /**
   * `F3` Return / exchange (POS spec §19): on an empty bill; a bill with lines is held first (F8). `at`: the row of what
   * comes back to start on (`Q`, W2-66).
   */
  const openReturn = async (billId?: string, at?: number) => {
    const why = await beginReturn(billId, at);
    if (why === null) return;
    setMessage(t(why));
    if (why === 'return.holdFirst') focusSearch();
  };
  /** The return Find bill asked for, while it is open: closed first, nothing opens after it. */
  const asking = useRef<object | null>(null);
  /**
   * The bill Return was last asked for from Find bill, when it was found by an item (W2-77, D-186): the cash desk or the
   * person may be asked about it first, and its return takes a manager all the same.
   */
  const foundBy = useRef<{ billId: string; itemId: string } | null>(null);
  /** Return from Find bill, over it (W2-76, D-185); answers why it can't start, in Find bill's own words. */
  const returnFromFindBill = async (
    billId: string,
    from: 'list' | 'bill',
    itemId?: string,
  ): Promise<string | null> => {
    const ask = {};
    asking.current = ask;
    foundBy.current = itemId === undefined ? null : { billId, itemId };
    setDialog((d) => (d?.kind === 'findBill' ? { ...d, from } : d));
    const why = await beginReturn(billId, undefined, () => asking.current === ask);
    return why === null ? null : t(why === 'return.holdFirst' ? 'findBill.holdFirst' : why);
  };
  /** Opens Return, over Find bill when that is open; answers the i18n key of why it can't start. */
  const beginReturn = async (
    billId?: string,
    at?: number,
    wanted: () => boolean = () => true,
  ): Promise<string | null> => {
    const ob = get();
    if (!ob) return null;
    // F3 on a marked return changes it (W2-59 part E); a bill found elsewhere starts one, on an empty bill.
    const marked = billId === undefined ? (ob.bill.returns ?? null) : null;
    if (marked === null && (billLineCount(ob.bill) > 0 || (ob.bill.returns ?? null) !== null))
      return 'return.holdFirst';
    const s = settings ?? (await counter.checkout());
    if (!s) return 'pay.notReady';
    if (billId === undefined) setMessage(null);
    else {
      // Not returned here but voided (guard 1): asked over the counter or Find bill, and no return opens.
      const bill = await counter.returnableBill(billId);
      if (bill && !(await returnGuard({ id: bill.id, number: bill.number }, wanted))) return null;
    }
    const { windowDays } = await counter.returnPolicy([]);
    if (!wanted()) return null;
    const by =
      billId !== undefined && foundBy.current?.billId === billId ? foundBy.current.itemId : undefined;
    const start = at === undefined ? undefined : marked?.lines[at + returnedRows(ob.bill).length];
    setDialog((d) => ({
      kind: 'return',
      windowDays,
      ...(marked !== null ? { marked } : billId === undefined ? {} : { billId }),
      ...(by === undefined ? {} : { foundBy: by }),
      ...(start ? { startAt: String(start.originalLineNo ?? start.id) } : {}),
      ...(d?.kind === 'findBill' ? { over: d } : {}),
    }));
    return null;
  };
  const todayIs = () => businessDate(nowMs(), settings?.timeZone ?? tenantZone(), settings?.cutoffHour ?? 4);

  /**
   * Puts the returned lines on the bill, with the original bill's customer (POS spec §19), in place of what was marked
   * before; the new items of an exchange stay (*Change*, W2-59 part E).
   */
  const applyReturn = (
    choice: ReturnChoice,
    needs: ReturnApprovalKind[],
    approval: ReturnApprovalBy | null,
  ): string | null => {
    const source = choice.source;
    const customerId = source.kind === 'bill' ? source.customerId : null;
    const c = customerId === null ? undefined : customers.find((x) => x.id === customerId);
    const customer: BillCustomer | null =
      customerId === null ? null : { id: customerId, code: c?.code ?? '', name: c?.name ?? customerId };
    const err = change((ob) => {
      const r = tryEdit(ob, (b) =>
        replaceReturn(b, {
          source,
          lines: choice.lines,
          ...(choice.labour ? { labour: choice.labour } : {}),
          needs,
          approval,
        }),
      );
      if (!r.ok) return r;
      return {
        ok: true as const,
        bill: {
          ...r.bill,
          items: { ...r.bill.items, ...choice.items },
          ...(choice.fitters ? { fitters: { ...r.bill.fitters, ...choice.fitters } } : {}),
          ...(source.kind === 'bill' ? { customer, walkinPhone: null } : {}),
        },
      };
    });
    if (err) return errorKey(err);
    setDialog(null);
    setPrinted(null);
    setMessage(null);
    focusSearch();
    return null;
  };

  /** What the dialog chose: on the bill at once, or after an approval on the same screen (D-051, PLT-07). */
  const chooseReturn = async (choice: ReturnChoice): Promise<string | null> => {
    const ids = [...new Set(choice.lines.map((l) => l.itemId))];
    const policy = await counter.returnPolicy(ids);
    const check = returnNeeds({
      sellerGrants,
      branchId: branchId ?? '',
      original: choice.source.kind === 'bill' ? { businessDate: choice.source.businessDate } : null,
      today: todayIs(),
      windowDays: policy.windowDays,
      items: choice.lines.map((l) => policy.items[ids.indexOf(l.itemId)] ?? {}),
      refundsLabour: (choice.labour?.length ?? 0) > 0,
      foundByItem: choice.source.kind === 'bill' && choice.source.byItem === true,
    });
    if (check.needs.length === 0) return applyReturn(choice, [], null);
    // The refund as it will be on the bill: the approver sees each line's.
    const ob = get();
    if (!ob) return null;
    const { source, lines: marked, labour: refunded } = choice;
    const as = tryEdit(ob, (b) =>
      replaceReturn(b, {
        source,
        lines: marked,
        ...(refunded ? { labour: refunded } : {}),
        needs: [],
        approval: null,
      }),
    );
    if (!as.ok) return errorKey(as.error);
    setOver({ kind: 'returnApproval', choice, needs: check.needs, back: as.bill.bill });
    return null;
  };

  /** An approver's PIN for a return's needs, or for a refund by transfer (owner answer 1 to W1-13). */
  const attemptReturn = async (
    kinds: ReturnApprovalKind[],
    done: (by: ReturnApprovalBy) => Promise<void> | void,
    ...[approver, pin, reason, note]: Parameters<ApprovalAttempt<ReturnApprovalReason>>
  ): ReturnType<ApprovalAttempt<ReturnApprovalReason>> => {
    const [before, grants] = await Promise.all([
      counter.getPinState(approver.id),
      counter.grants(approver.id),
    ]);
    const r = await checkReturnApprover({
      approver,
      approverState: before,
      approverGrants: grants,
      branchId: branchId ?? '',
      kinds,
      pin,
      verify: (v, x) => counter.verifyPin(v, x),
    });
    await counter.setPinState(approver.id, r.approverState);
    if (!before.locked && r.approverState.locked)
      await counter.recordPinEvent({
        kind: 'locked',
        userId: approver.id,
        byUserId: null,
        at: new Date().toISOString(),
      });
    await counter.log(`approval.return.${r.result}`, { sellerId: user.id, approverId: approver.id, kinds });
    if (r.result === 'approved')
      await done({ approvedBy: approver.id, reason, note, at: new Date().toISOString() });
    return { result: r.result, failures: r.approverState.failures };
  };

  /** A manager's PIN for Labour Charges above the shop's limit (W2-39, answer 5); approved, the charge goes on. */
  const labourAttempt = async (
    fitter: CounterFitter,
    amount: Money,
    limit: Money,
    ...[approver, pin, reason, note]: Parameters<ApprovalAttempt<LabourReason>>
  ): ReturnType<ApprovalAttempt<LabourReason>> => {
    const [before, grants] = await Promise.all([
      counter.getPinState(approver.id),
      counter.grants(approver.id),
    ]);
    const r = await checkLabourApprover({
      approver,
      approverState: before,
      approverGrants: grants,
      branchId,
      pin,
      verify: (v, x) => counter.verifyPin(v, x),
    });
    await counter.setPinState(approver.id, r.approverState);
    if (!before.locked && r.approverState.locked)
      await counter.recordPinEvent({
        kind: 'locked',
        userId: approver.id,
        byUserId: null,
        at: new Date().toISOString(),
      });
    await counter.log(`approval.labour.${r.result}`, {
      sellerId: user.id,
      approverId: approver.id,
      amount,
    });
    if (r.result === 'approved') {
      const err = putLabour(fitter, amount, limit, {
        approvedBy: approver.id,
        reason,
        note,
        at: new Date().toISOString(),
      });
      if (err) {
        setOver(null);
        show(err);
      }
    }
    return { result: r.result, failures: r.approverState.failures };
  };

  /** An owner's own PIN for a held bill (POS spec §17, W2-71); `then` does what was approved. */
  const ownerPin = async (
    what: 'delete' | 'take',
    held: HeldBill,
    approver: StaffUser,
    pin: string,
    then: () => Promise<void>,
  ) => {
    const [before, grants] = await Promise.all([
      counter.getPinState(approver.id),
      counter.grants(approver.id),
    ]);
    const r = await checkHeldApprover({
      approver,
      approverState: before,
      approverGrants: grants,
      branchId: branchId ?? '',
      pin,
      verify: (v, x) => counter.verifyPin(v, x),
    });
    await counter.setPinState(approver.id, r.approverState);
    if (!before.locked && r.approverState.locked)
      await counter.recordPinEvent({
        kind: 'locked',
        userId: approver.id,
        byUserId: null,
        at: new Date().toISOString(),
      });
    await counter.log(`approval.held_${what}.${r.result}`, {
      sellerId: user.id,
      approverId: approver.id,
      heldBillId: held.id,
    });
    if (r.result === 'approved') await then();
    return { result: r.result, failures: r.approverState.failures };
  };
  const heldName = (held: HeldBill) => held.label ?? held.bill.customer?.name ?? t('hold.walkin');
  const deleteHeld = async (
    held: HeldBill,
    approvedBy: string,
    reason: HeldDeleteReason,
    note: string | null,
  ) => {
    setOver(null);
    try {
      await counter.deleteHeld({ id: held.id, userId: user.id, approvedBy, reason, note });
      say(t('heldDelete.done', { name: heldName(held) }));
      heldChanged();
    } catch (err) {
      if (!(err instanceof DomainError))
        void counter.log('bill.held_delete_failed', { sellerId: user.id, error: String(err) });
      setMessage(t(err instanceof DomainError ? holdErrorKey(err.code) : 'hold.failed'));
      setHeldTick((n) => n + 1);
    }
  };

  const ignore = () => {};
  const openDiscount = () => setDialog({ kind: 'discount' });
  const startReturn = () => {
    returnCleared.current = null;
    void openReturn();
  };
  // F1, F3, F5 never reach the browser on the counter (no help page, find bar or reload mid-bill).
  useShortcuts(
    {
      F2: focusSearch,
      F4: () => first(openCustomer),
      F7: () => first(openTier),
      'Alt+C': openClear,
      'Alt+L': onLock,
      F9: () => first(payOrRefund),
      'Shift+F9': () => first(() => openPay('split')),
      'Alt+P': () => first(openFindBill),
      F8: () => first(openHold),
      'Shift+F8': () => first(() => openRecall()),
      'Alt+V': () => first(openVoid),
      'Alt+B': () => first(openLabour),
      'Alt+I': () => first(openPosition),
      'Alt+N': () => first(() => noteBox.current?.focus()),
      F1: () => setMoreOpen((open) => !open),
      F3: () => first(startReturn),
      F5: ignore,
    },
    dialog === null,
  );

  const m = (minor: number) => formatMoney(minor, money);
  const lineOf = (id: string) => openBill?.bill.lines.find((l) => l.id === id);

  /** Who an approval offers: the staff its rule lets approve, with their grants on this counter (W2-22). */
  const among = (rule: ApproverRule) => () => approversHere(counter, staff, rule);

  const attempt =
    (p: PendingApproval): ApprovalAttempt<OverrideReason> =>
    async (approver, pin, reason, note) => {
      const [before, grants] = await Promise.all([
        counter.getPinState(approver.id),
        counter.grants(approver.id),
      ]);
      const r = await checkApprover({
        approver,
        approverState: before,
        approverGrants: grants,
        branchId,
        need: p.need,
        discountBp: p.discountBp,
        pin,
        verify: (v, x) => counter.verifyPin(v, x),
      });
      await counter.setPinState(approver.id, r.approverState);
      if (!before.locked && r.approverState.locked)
        await counter.recordPinEvent({
          kind: 'locked',
          userId: approver.id,
          byUserId: null,
          at: new Date().toISOString(),
        });
      await counter.log(`approval.${r.result}`, {
        sellerId: user.id,
        approverId: approver.id,
        need: p.need,
        target: p.target,
      });
      if (r.result === 'approved') {
        // The dialog opens only once the seller's limit is known (askApproval).
        editLine((b) =>
          approve(b, p.target, maxDiscountBp!, {
            approvedBy: approver.id,
            reason,
            note,
            at: new Date().toISOString(),
          }),
        );
        setDialog(null);
      }
      return { result: r.result, failures: r.approverState.failures };
    };

  /** The credit approval (POS spec §15): an approver with pos.credit.over_limit, then the bill is finalized. */
  const approveCredit = async (
    approver: StaffUser,
    pin: string,
    reason: CreditReason,
    note: string | null,
  ) => {
    if (over?.kind !== 'credit') return { result: 'not_allowed' as const, failures: 0 };
    const { tender } = over;
    const [before, grants] = await Promise.all([
      counter.getPinState(approver.id),
      counter.grants(approver.id),
    ]);
    const r = await checkCreditApprover({
      approver,
      approverState: before,
      approverGrants: grants,
      branchId,
      pin,
      verify: (v, x) => counter.verifyPin(v, x),
    });
    await counter.setPinState(approver.id, r.approverState);
    if (!before.locked && r.approverState.locked)
      await counter.recordPinEvent({
        kind: 'locked',
        userId: approver.id,
        byUserId: null,
        at: new Date().toISOString(),
      });
    await counter.log(`approval.credit.${r.result}`, { sellerId: user.id, approverId: approver.id });
    if (r.result === 'approved') {
      const problem = await pay(tender, {
        requestedBy: user.id,
        approvedBy: approver.id,
        reason,
        note,
        at: new Date().toISOString(),
      });
      if (problem) {
        setOver(null);
        setMessage(t(problem));
      }
    }
    return { result: r.result, failures: r.approverState.failures };
  };

  const clock = (iso: string) =>
    new Intl.DateTimeFormat(money.locale, { timeZone: tenantZone(), timeStyle: 'short' }).format(
      new Date(iso),
    );
  const customerOf = (id: string | null) =>
    id === null ? t('customer.walkIn') : (customers.find((c) => c.id === id)?.name ?? t('approval.customer'));
  const paidBy = (payments: readonly { method: string }[]) =>
    payments.length > 1 ? t('findBill.split') : payments[0] ? methodName(payments[0].method) : '–';

  /** What an approval shows (W2-59 part D): why, who asks, the figures, and the one amount it is about. */
  const priceAsk = (p: PendingApproval): ApprovalAsk => {
    const base = { why: [t(`approval.${p.need}`)], by: user.fullName };
    if (p.target === 'bill')
      return {
        ...base,
        rows: [{ name: t('bill.subtotal'), value: m(amounts?.subtotal ?? 0) }],
        total: { label: t('approval.billDiscount'), value: m(openBill?.bill.billDiscount ?? 0) },
      };
    const line = lineOf(p.target.lineId);
    return {
      ...base,
      rows: line
        ? [
            { name: t('approval.item'), value: openBill?.items[line.itemId]?.name ?? line.itemId },
            { name: t('approval.list'), value: hasListPrice(line.list) ? m(line.list) : t('bill.noList') },
            { name: t('approval.floor'), value: line.floor !== null ? m(line.floor) : t('bill.noFloor') },
          ]
        : [],
      total: { label: t('approval.requested'), value: m(line?.unitPrice ?? 0) },
    };
  };
  const creditAsk = (o: Extract<OverState, { kind: 'credit' }>): ApprovalAsk => {
    const limit = o.figures.account?.creditLimit ?? null;
    const cap = { name: t('approval.overCap'), value: m(o.overCapBy) };
    return {
      why: o.needs.map((n) => t(`approval.${n}`)),
      by: user.fullName,
      rows: [
        { name: t('approval.customer'), value: billCustomer?.name ?? '' },
        { name: t('approval.balance'), value: m(add(o.figures.balance, o.figures.unsynced)) },
        { name: t('approval.thisBill'), value: m(o.amount) },
        ...(limit === null ? [] : [{ name: t('approval.limit'), value: m(limit) }]),
        ...(o.overLimitBy > 0 && o.overCapBy > 0 ? [cap] : []),
      ],
      total:
        o.overLimitBy > 0
          ? { label: t('approval.overLimit'), value: m(o.overLimitBy), tone: 'bad' }
          : { label: cap.name, value: cap.value, tone: 'bad' },
    };
  };
  /** A held bill as its approval shows it: whose it is, who held it, and what was printed for it. */
  const heldAsk = (held: HeldBill, why: string, rows: ApprovalAsk['rows'] = []): ApprovalAsk => {
    const when = (iso: string) => heldWhen(iso, money.locale, tenantZone());
    return {
      why: [why],
      by: user.fullName,
      rows: [
        {
          name: t('heldDelete.heldBy'),
          value: `${nameOf(held.heldBy)} · ${held.heldOn}, ${when(held.heldAt)}`,
        },
        ...rows,
        ...(held.pickListAt === null
          ? []
          : [{ name: t('heldDelete.pickList'), warn: true, value: when(held.pickListAt) }]),
      ],
      total: { label: heldName(held), value: m(held.total) },
    };
  };
  const voidAsk = (o: Extract<OverState, { kind: 'voidApproval' }>): ApprovalAsk => {
    const refund = o.bill.cashDue < 0;
    return {
      why: [t('void.why', { number: o.bill.number })],
      by: user.fullName,
      rows: [
        { name: t('approval.customer'), value: customerOf(o.bill.customerId) },
        { name: t('void.madeBy'), value: `${nameOf(o.bill.sellerId)}, ${clock(o.bill.createdAt)}` },
        ...(o.desk.status !== 'not_applicable'
          ? [
              {
                name: t('void.desk'),
                value: t(`${refund ? 'void.refundStatus' : 'void.deskStatus'}.${o.desk.status}`),
              },
            ]
          : // One payment that was asked about is named with its answer.
            o.bill.payments.length === Object.keys(o.answers).length
            ? []
            : [{ name: t('void.payment'), value: paidBy(o.bill.payments) }]),
        // What was answered (W1-23): the approver sees it before entering their PIN.
        ...Object.entries(o.answers).map(([method, a]) => ({
          name: methodName(method),
          value: t(`${refund ? 'void.refundAnswer' : 'void.answer'}.${a}`),
        })),
      ],
      total: { label: t('void.total'), value: m(o.bill.total) },
    };
  };
  const returnAsk = (o: Extract<OverState, { kind: 'returnApproval' }>): ApprovalAsk => ({
    why: o.needs.map((n) => t(`return.need.${n}`)),
    by: user.fullName,
    rows: [
      ...(o.back.returns?.lines ?? []).map((l) => {
        const each = l.qty === 1000 ? [] : [t('approval.each', { price: m(l.unitPrice) })];
        const lowest =
          l.suggested === null || l.suggested === l.unitPrice
            ? []
            : [t('approval.lowest', { price: m(l.suggested) })];
        return {
          qty: `${formatQty(l.qty, money.locale)} ×`,
          name: o.choice.items[l.itemId]?.name ?? l.itemId,
          note: [...each, ...lowest].join(', '),
          warn: l.suggested !== null && l.unitPrice > l.suggested,
          value: m(l.refund),
        };
      }),
      ...(o.back.returns?.labour ?? []).map((l) => ({
        name: t('labour.line', {
          fitter: o.choice.fitters?.[l.fitterId]?.name ?? t('labour.unknownFitter'),
        }),
        value: m(l.amount),
      })),
    ],
    total: {
      label: t('refund.amount'),
      value: m(add(returnTotal(o.back), labourRefundTotal(o.back))),
      tone: 'back',
    },
  });

  /** The actions used less often, behind More (`F1`, W2-59). */
  const more: BarAction[] = [
    { keys: 'F7', label: t('keys.tier'), run: () => first(openTier) },
    { keys: 'Alt+S', label: t('health.title'), run: onOpenHealth },
  ];

  const tierName = tiers.find((x) => x.id === tierId)?.name;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,3fr)_minmax(0,4fr)] gap-2.5 max-[780px]:grid-cols-1">
        <SearchPanel
          catalog={catalog}
          text={text}
          results={results}
          selected={selected}
          money={money}
          inputRef={input}
          onText={type}
          onFocus={() => setZone('search')}
          onKeyDown={onSearchKey}
          onAdd={(i) => void addClicked(i)}
        />
        <BillPanel
          openBill={openBill}
          amounts={amounts}
          total={total}
          pending={pending}
          pendingLabour={openBill && settings ? pendingLabour(openBill.bill, settings.labourLimit) : []}
          customer={{
            customer: billCustomer && {
              name: billCustomer.name,
              details: customerDetails,
            },
            prices: tierName === undefined ? null : t('bill.tierPrices', { tier: tierName }),
            phone: {
              text: openBill?.walkinPhone ?? '',
              wrong: wrongPhone(openBill?.walkinPhone),
              onText: (value) =>
                void change((ob) => ({
                  ok: true,
                  bill: { ...ob, walkinPhone: value === '' ? null : value },
                })),
              onFocus: () => setZone('search'),
              onDone: toSearch,
            },
            phoneRef: phoneBox,
            fixed: returns?.source.kind === 'bill',
            onChoose: () => first(openCustomer),
            onWalkIn: () => first(() => chooseCustomer({ customer: null, walkinPhone: null })),
          }}
          note={{
            note: {
              text: openBill?.note ?? '',
              onText: (value) =>
                void change((ob) => ({ ok: true, bill: { ...ob, note: value === '' ? null : value } })),
              onFocus: () => setZone('search'),
              onDone: () => toSearch(null),
              onScan: (keys) => {
                toSearch(keys);
                void addSelected(keys);
              },
            },
            noteRef: noteBox,
          }}
          reissueOf={openBill?.reissueOf?.number ?? null}
          selected={lineSel}
          active={zone === 'bill'}
          printed={printed}
          money={money}
          nameOf={nameOf}
          lit={lit}
          boxes={box.boxes}
          actions={
            <BillActions
              noItems={lines.length === 0}
              empty={rowCount === 0 && returns === null}
              recalled={Boolean(openBill?.held)}
              onDiscount={() => first(openDiscount)}
              onLabour={() => first(openLabour)}
              onHold={() => first(openHold)}
              onClear={openClear}
            />
          }
          pad={
            <PaymentPad
              methods={settings?.methods ?? []}
              disabled={rowCount === 0 && returns === null}
              mode={padMode}
              onRefund={(to) => first(() => openRefund(to))}
              refundAccountBlocked={refundAccountBlocked}
              onEven={() => first(() => openRefund('even'))}
              onCash={() => first(() => openPay('cash'))}
              onMethod={(method) => first(() => openPay(method))}
              onAccount={() => first(openOnAccount)}
              onAccountBlocked={onAccountBlocked}
              onSplit={() => first(() => openPay('split'))}
              onBlocked={setMessage}
            />
          }
          panelRef={panel}
          onSelect={(i) => {
            setLineSel(i);
            setZone('bill');
          }}
          onBox={(i) => {
            setLineSel(i);
            setZone('bill');
          }}
          onStep={(i, by) => first(() => step(i, by))}
          onDelete={removeRow}
          onNeedsApproval={(target) => first(() => askApproval(target))}
          onChangeReturn={() => first(() => void openReturn())}
          onKeyDown={onBillKey}
        />
      </div>
      <BottomBar
        more={more}
        moreOpen={moreOpen && dialog === null}
        onMore={setMoreOpen}
        onReturn={() => first(startReturn)}
        onRecall={() => first(openRecall)}
        held={heldCount}
        onPosition={() => first(openPosition)}
        onFindBill={() => first(openFindBill)}
        onVoid={() => first(openVoid)}
        message={saveFailed ? { tone: 'bad', text: t('bill.saveFailed') } : message}
      />

      {dialog?.kind === 'position' && (
        <StockPositionDialog
          position={counter.stockPosition}
          costPrices={counter.costPrices}
          initialText={dialog.text}
          initialItemId={dialog.itemId}
          mayViewCost={can(sellerGrants, 'pos.cost.view', branchId)}
          money={money}
          onAdd={(itemId) => void addFromPosition(itemId)}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog?.kind === 'newPrice' && (
        <NewPriceDialog
          item={dialog.item.name}
          money={money}
          // Opened by a click on the result: the second click of a double click lands beside it.
          onClose={() => Date.now() - clicked.current.at > DOUBLE_CLICK_MS && setDialog(null)}
          onSet={(price) => {
            setDialog(null);
            const err = addBillItem(dialog.item, dialog.qty, price);
            if (err) show(err);
          }}
        />
      )}
      {dialog?.kind === 'discount' && openBill && amounts && (
        <DiscountDialog
          base={add(amounts.total, amounts.billDiscount)}
          current={amounts.billDiscount}
          money={money}
          totalWith={(discount) => {
            const bill = setBillDiscount(openBill.bill, discount);
            return settings ? saleTotal(bill, settings.increment).total : billAmounts(bill).total;
          }}
          onClose={() => setDialog(null)}
          onSet={(discount) => {
            const err = change((ob) => tryEdit(ob, (b) => setBillDiscount(b, discount)));
            if (err) return errorKey(err);
            setMessage(null);
            setDialog(null);
            askApproval('bill');
            return null;
          }}
        />
      )}
      {dialog?.kind === 'tier' && openBill && (
        <TierDialog
          tiers={tiers}
          current={openBill.bill.tierId}
          onClose={() => setDialog(null)}
          onChoose={(id) => {
            void (async () => {
              const ob = get()!;
              const prices = await counter.tierPrices([...new Set(ob.bill.lines.map((l) => l.itemId))], id);
              editLine((b) => changeTier(b, id, prices));
              setDialog(null);
              type(text, id);
            })();
          }}
        />
      )}
      {dialog?.kind === 'clear' && (
        <ConfirmDialog
          title={t(openBill?.held ? 'clear.putBack.title' : 'clear.title')}
          body={t(openBill?.held ? 'clear.putBack.body' : 'clear.body')}
          actionLabel={t(openBill?.held ? 'clear.putBack.action' : 'clear.action')}
          onClose={() => setDialog(null)}
          onConfirm={() => {
            const recalled = Boolean(get()?.held);
            // A failure shows on the bill panel (saveFailed).
            void clear().then(() => (recalled ? heldChanged() : undefined));
            setDialog(null);
            setMessage(null);
            focusSearch();
          }}
        />
      )}
      {dialog?.kind === 'cash' && settings && total && (
        <CashDialog
          settings={settings}
          total={total.total}
          money={money}
          onPay={pay}
          onProblem={setMessage}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'method' && settings && total && (
        <MethodDialog
          method={dialog.method}
          settings={settings}
          total={total.total}
          money={money}
          onPay={pay}
          onProblem={setMessage}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'split' && settings && total && (
        <SplitDialog
          settings={settings}
          total={total.total}
          money={money}
          creditCustomer={onAccountBlocked === null ? (customerRow?.name ?? null) : null}
          onPay={pay}
          onProblem={setMessage}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'hold' && (
        <HoldDialog
          customer={billCustomer?.name ?? null}
          lineCount={openBill ? linesOf(openBill.bill) : 0}
          total={m(total?.total ?? 0)}
          name={openBill?.held?.label ?? null}
          pricesWait={pricesWait}
          onHold={holdNow}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'recall' && (
        <RecallDialog
          list={heldList}
          refresh={onRefresh ?? (() => Promise.resolve())}
          tick={syncTick + heldTick}
          billOpen={rowCount > 0}
          current={openBill?.held?.id ?? null}
          start={dialog.start ?? null}
          names={{
            person: nameOf,
            phones: (id) => customers.find((c) => c.id === id)?.phones ?? [],
            walkIn: t('hold.walkin'),
          }}
          locale={money.locale}
          timeZone={tenantZone()}
          money={m}
          onRecall={recallHeld}
          onDelete={(held) => setOver({ kind: 'heldDelete', held })}
          onPickList={pickListAgain}
          onScan={(number) => void openScanned(number)}
          onClose={() => setDialog(null)}
        />
      )}
      {/* The bill on the screen is about to go: the mouse can't change it (W2-72). */}
      {dialog?.kind === 'opening' && (
        <div
          aria-hidden
          className="fixed inset-0 z-50 cursor-progress"
          onMouseDown={(e) => e.preventDefault()}
        />
      )}
      {dialog?.kind === 'prices' && openBill && (
        <PricesSinceDialog
          since={dialog.since}
          itemName={(id) => {
            const item = openBill.items[id];
            return item === undefined ? id : itemName(item);
          }}
          money={m}
          onKeep={() => {
            setDialog(null);
            focusSearch();
          }}
          onToday={() => {
            editLine((b) => withTodaysPrices(b, dialog.since));
            setDialog(null);
            focusSearch();
          }}
        />
      )}
      {dialog?.kind === 'void' && (
        <VoidDialog
          list={voidList}
          money={money}
          timeZone={tenantZone()}
          customerName={customerOf}
          paidBy={(b) => paidBy(b.payments)}
          refusal={voidRefusal}
          onSeen={() => setVoidRefusal(null)}
          onChoose={chooseVoid}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'reissue' && (
        <ReissueDialog
          number={dialog.sale.number}
          who={customerOf(dialog.sale.customerId)}
          lineCount={dialog.sale.lines.length + (dialog.sale.labour?.length ?? 0)}
          total={m(dialog.sale.amounts.total)}
          billOpen={rowCount > 0}
          onReissue={() => reissue(dialog.sale)}
          onClose={() => {
            setDialog(null);
            say(t('void.done', { number: dialog.sale.number }));
            focusSearch();
          }}
        />
      )}
      {findBill && (
        <FindBillDialog
          counter={counter}
          money={money}
          timeZone={tenantZone()}
          deviceCode={deviceCode}
          offline={offline}
          syncedAt={findBill.syncedAt}
          head={{
            shopName,
            headerLines: settings?.receiptHeader ?? [],
            policy: settings?.printProfile?.policyText ?? null,
          }}
          names={{
            method: methodName,
            person: nameOf,
            fitter: (id) => fitterNames[id] ?? null,
          }}
          onPrint={printCopy}
          onReturn={returnFromFindBill}
          onClose={() => {
            asking.current = null;
            setDialog(null);
            focusSearch();
          }}
        />
      )}
      {dialog?.kind === 'labour' && (
        <LabourDialog
          fitters={dialog.fitters}
          money={money}
          limit={dialog.limit}
          onClose={() => setDialog(null)}
          onAdd={(fitter, amount, needsApproval) => {
            if (needsApproval) {
              setOver({ kind: 'labour', fitter, amount, limit: dialog.limit });
              return null;
            }
            const err = putLabour(fitter, amount, dialog.limit, null);
            return err === null ? null : errorKey(err);
          }}
        />
      )}
      {dialog?.kind === 'approval' && (
        <ApprovalDialog
          ask={priceAsk(dialog.pending)}
          approvers={among(priceApprovers(branchId, dialog.pending.need, dialog.pending.discountBp))}
          onApprove={attempt(dialog.pending)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'customer' && (
        <CustomerDialog
          customers={customers}
          recent={dialog.recent}
          walkInTier={tiers.find((x) => x.isDefault)?.name ?? ''}
          current={billCustomer}
          walkinPhone={openBill?.walkinPhone ?? null}
          onChoose={(choice) => void chooseCustomer(choice)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'onAccount' && total && billCustomer && (
        <OnAccountDialog
          total={total.total}
          money={money}
          customer={{ name: billCustomer.name, details: customerDetails }}
          figures={dialog.figures}
          timeZone={tenantZone()}
          onPay={pay}
          onProblem={setMessage}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'return' && (
        <ReturnDialog
          key={dialog.billId ?? ''}
          counter={counter}
          money={money}
          timeZone={tenantZone()}
          windowDays={dialog.windowDays}
          today={todayIs()}
          customerName={customerOf}
          {...(dialog.billId === undefined ? {} : { initialBillId: dialog.billId })}
          {...(dialog.foundBy === undefined ? {} : { foundBy: dialog.foundBy })}
          {...(dialog.marked === undefined ? {} : { marked: dialog.marked })}
          {...(dialog.over === undefined
            ? {}
            : { backLabel: t(dialog.over.from === 'bill' ? 'return.backToBill' : 'findBill.back') })}
          beforeOpen={(b) => returnGuard(b)}
          onChoose={chooseReturn}
          onClose={() => {
            // Back to Find bill as it was: the pop-up gives it the keys.
            if (dialog.over !== undefined) return setDialog(dialog.over);
            setDialog(null);
            focusSearch();
          }}
        />
      )}
      {dialog?.kind === 'refund' && settings && total && (
        <RefundDialog
          to={dialog.to}
          settings={settings}
          total={total.total}
          money={money}
          customerName={customerRow?.name ?? null}
          onPay={(tender) => {
            // A refund by transfer is approved by a manager first (owner answer 1 to W1-13).
            if (dialog.to === 'transfer') {
              setOver({ kind: 'refundApproval', tender });
              return Promise.resolve(null);
            }
            return pay(tender);
          }}
          onProblem={setMessage}
          onClose={() => setDialog(null)}
        />
      )}
      {over?.kind === 'credit' && (
        <ApprovalDialog
          ask={creditAsk(over)}
          approvers={among(creditApprovers(branchId))}
          reasons={CREDIT_REASONS}
          onApprove={approveCredit}
          onClose={() => setOver(null)}
        />
      )}
      {over?.kind === 'labour' && (
        <ApprovalDialog<LabourReason>
          ask={{
            why: [t('labour.approval')],
            by: user.fullName,
            rows: [
              { name: t('labour.fitter'), value: `${over.fitter.name} · ${over.fitter.code}` },
              { name: t('labour.limit'), value: m(over.limit) },
            ],
            total: { label: t('labour.charge'), value: m(over.amount) },
          }}
          approvers={among(labourApprovers(branchId))}
          reasons={LABOUR_REASONS}
          onApprove={(...a) => labourAttempt(over.fitter, over.amount, over.limit, ...a)}
          onClose={() => setOver(null)}
        />
      )}
      {over?.kind === 'returnApproval' && (
        <ApprovalDialog<ReturnApprovalReason>
          ask={returnAsk(over)}
          approvers={among(returnApprovers(branchId ?? '', over.needs))}
          reasons={over.needs.includes('item_found_return') ? LOST_BILL_FIRST : RETURN_APPROVAL_REASONS}
          onApprove={(...args) =>
            attemptReturn(
              over.needs,
              (by) => {
                const problem = applyReturn(over.choice, over.needs, by);
                if (problem) {
                  setDialog(null);
                  setMessage(t(problem));
                }
              },
              ...args,
            )
          }
          onClose={() => setOver(null)}
        />
      )}
      {over?.kind === 'refundApproval' && (
        <ApprovalDialog<ReturnApprovalReason>
          ask={{
            why: [t('return.need.refund_transfer')],
            by: user.fullName,
            rows: [
              { name: t('approval.customer'), value: billCustomer?.name ?? t('customer.walkIn') },
              { name: t('refund.method'), value: methodName(over.tender.payments[0]?.method ?? '') },
            ],
            total: {
              label: t('refund.amount'),
              value: m(negate(over.tender.payments[0]?.amount ?? toMoney(0))),
              tone: 'back',
            },
          }}
          approvers={among(returnApprovers(branchId ?? '', ['refund_transfer']))}
          reasons={RETURN_APPROVAL_REASONS}
          onApprove={(...args) =>
            attemptReturn(
              ['refund_transfer'],
              async (by) => {
                const problem = await pay(over.tender, null, by);
                if (problem) {
                  setDialog(null);
                  setMessage(t(problem));
                }
              },
              ...args,
            )
          }
          onClose={() => setOver(null)}
        />
      )}
      {over?.kind === 'paymentQuestion' &&
        (() => {
          const { bill, part } = over;
          const ask = part.refund ? 'refund' : part.method === 'cash' ? 'cash' : 'account';
          // The answer decides alone when no other part of the bill brought money in.
          const alone = ask === 'account' && paymentParts(bill.payments, over.desk.status).length === 1;
          return (
            <PaymentQuestionDialog
              // The next part asked about is a new question.
              key={part.method}
              title={t(`void.ask.${ask}Title`)}
              part={t(part.refund ? 'void.ask.refundOf' : 'void.ask.moneyOf', {
                method: methodName(part.method),
                number: bill.number,
              })}
              amount={m(part.amount)}
              help={t(`void.ask.${ask}Help`)}
              yes={t(alone ? 'void.ask.returnIt' : `void.ask.${ask}Yes`)}
              no={t(alone ? 'void.ask.voidIt' : `void.ask.${ask}No`)}
              onAnswer={answerPayment}
              onClose={() => setOver(null)}
            />
          );
        })()}
      {over?.kind === 'voidInstead' && (
        <ConfirmDialog
          title={t('return.unpaidTitle', { number: over.bill.number })}
          body={t('return.unpaid', { number: over.bill.number })}
          actionLabel={t('return.voidInstead')}
          onConfirm={() => {
            // What goes on from here is at the counter, no longer about the list.
            if (dialog?.kind === 'findBill') setDialog(null);
            void chooseVoid(over.bill, over.answers);
          }}
          onClose={() => setOver(null)}
        />
      )}
      {over?.kind === 'heldDelete' && (
        <ApprovalDialog<HeldDeleteReason>
          title={t('heldDelete.title')}
          action={t('heldDelete.action')}
          ask={heldAsk(over.held, t('heldDelete.why'))}
          approvers={among(heldOwners(branchId ?? ''))}
          reasons={HELD_DELETE_REASONS}
          onApprove={(approver, pin, reason, note) =>
            ownerPin('delete', over.held, approver, pin, () =>
              deleteHeld(over.held, approver.id, reason, note),
            )
          }
          onClose={() => setOver(null)}
        />
      )}
      {over?.kind === 'heldTake' && (
        <ApprovalDialog
          title={t('heldTake.title')}
          action={t('heldTake.action')}
          ask={heldAsk(
            over.held,
            t('heldTake.why', { counter: over.held.open?.on ?? '' }),
            over.held.open === null
              ? []
              : [
                  {
                    name: t('heldTake.openedBy'),
                    value: `${nameOf(over.held.open.by)}, ${heldWhen(over.held.open.at, money.locale, tenantZone())}`,
                  },
                ],
          )}
          approvers={among(heldOwners(branchId ?? ''))}
          reasons={[]}
          onApprove={(approver, pin) =>
            ownerPin('take', over.held, approver, pin, async () => {
              const answer = await recallHeld(over.held, over.warned, approver.id);
              if (answer === null) return;
              setOver(null);
              setMessage('say' in answer ? answer.say : t('hold.failed'));
            })
          }
          onClose={() => setOver(null)}
        />
      )}
      {over?.kind === 'voidApproval' && (
        <ApprovalDialog<VoidReason>
          ask={voidAsk(over)}
          approvers={among(voidApprovers(branchId ?? ''))}
          reasons={VOID_REASONS}
          onApprove={(...args) => attemptVoid(over.bill, over.desk, over.answers, ...args)}
          onClose={() => setOver(null)}
        />
      )}
    </div>
  );
}
