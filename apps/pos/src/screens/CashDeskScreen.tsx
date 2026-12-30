import { denominations, heldNumber, money, parseBillCode, sum, type Money } from '@erp/domain';
import { formatMoney, Panel, useShortcuts, type MoneyFormat } from '@erp/ui';
import { Check, FileText, LockOpen, Search, UserRound, Wrench } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { keepKeys } from '../counter/keep-keys';
import { Key } from '../counter/Key';
import { useMessages } from '../counter/use-messages';
import type { Counter } from '../counter';
import type { CounterCustomer } from '../db/customers';
import type { DeskLookups, DeskState, VoidCashRow } from '../db/desk';
import { BillAtHand, type AtHand, type CashEdit } from '../desk/BillAtHand';
import { CashOut } from '../desk/CashOut';
import { CloseDay } from '../desk/CloseDay';
import { DeskBar } from '../desk/DeskBar';
import { DeskBills, readBooks, type BillBooks, type DeskBillsCounter } from '../desk/DeskBills';
import { fitterGroups, mostOf } from '../desk/fitter-list';
import { FitterAtHand } from '../desk/FitterAtHand';
import { MainButton } from '../desk/MainButton';
import { OpenSession } from '../desk/OpenSession';
import { queueList, typedDigits, type WaitingBill } from '../desk/queue-list';
import { QueuePanel, type DeskTab } from '../desk/QueuePanel';
import { Quiet } from '../desk/Quiet';
import { ReceivePayment } from '../desk/ReceivePayment';
import { TodaysCash } from '../desk/TodaysCash';
import { useDeskWork } from '../desk/use-desk-work';
import { amountText, readAmount } from '../popup/amount-text';
import { varianceApprovers, voidCashApprovers } from '../unlock/approve';
import type { StaffUser } from '../unlock/unlock';
import { ApprovalDialog } from './ApprovalDialog';

// The cash desk (W1-10, W2-66, D-174, cash desk spec, CSH-01…CSH-04, PRD W4, W7): the bills that wait on the left, one
// bill and one amount on the right. The scan box always has the keys. Enter takes the cash as shown; E changes the cash
// received in its place; a scan or the last digits pick a bill, and digits only ever pick. A scanned bill that isn't in
// the list yet (its counter hasn't synced, or this desk is offline) shows on the right, and Enter records it from the
// code (owner answer 2 to W1-10). V shows the whole bill, Alt+P any other. F has the fitters in the bills' place (W2-68,
// D-176): one fitter and their amount, which Enter takes to Cash out; B, Esc, a scan or a bill's digits go back. What is written and printed is in `desk/use-desk-work.ts`.

export type CashDeskCounter = Pick<
  Counter,
  | 'deskState'
  | 'heldBills'
  | 'openSession'
  | 'closeSession'
  | 'confirmHandover'
  | 'grants'
  | 'log'
  | 'deskLookups'
  | 'deskCustomer'
  | 'receiveCollection'
  | 'recordCashMovement'
  | 'giveBackVoidCash'
  | 'printDesk'
  | 'getPinState'
  | 'setPinState'
  | 'verifyPin'
  | 'recordPinEvent'
> &
  DeskBillsCounter;

type Dialog =
  | { kind: 'open' }
  | { kind: 'today' }
  /** The bill at hand as an invoice, or any bill (W2-66 part C). */
  | { kind: 'bill'; start: WaitingBill; books: BillBooks }
  | { kind: 'findBill'; books: BillBooks }
  | { kind: 'count'; currency: string; held: { count: number; total: Money } | null }
  | { kind: 'collect'; customers: CounterCustomer[]; lookups: DeskLookups }
  /** `fitterId`: opened by Pay fitter, for them (W2-68). */
  | { kind: 'cashOut'; lookups: DeskLookups; fitterId?: string }
  /** Giving back the cash taken for a voided bill, after a manager's PIN (W1-23, D-111). */
  | { kind: 'giveBack'; row: Pick<VoidCashRow, 'number' | 'voidNumber' | 'amount'> };

/** The clock behind *34 min*. */
const TICK_MS = 30_000;

export function CashDeskScreen({
  counter,
  money: fmt,
  user,
  staff,
  branchId,
  shopName = '',
  deviceCode = null,
  timeZone,
  offline,
  offlineSince,
  syncTick,
  onSaved,
  onSell,
  onLock,
}: {
  counter: CashDeskCounter;
  money: MoneyFormat;
  user: StaffUser;
  staff: readonly StaffUser[];
  /** For the manager's PIN at the close; the worker checks every other permission (W1-10). */
  branchId: string | null;
  /** On the printed slips. */
  shopName?: string;
  /** This desk's code, on a copy it prints. */
  deviceCode?: string | null;
  timeZone: string;
  offline: boolean;
  offlineSince: Date | null;
  /** Changes after every pull: the queue is read again. */
  syncTick: number;
  /** After a document is written: push it at once (SYN-02) and refresh the status bar. */
  onSaved: () => void;
  onSell: () => void;
  onLock: () => void;
}) {
  const { t } = useTranslation();
  const [desk, setDesk] = useState<DeskState | null>(null);
  /**
   * The picked bill, by id: a pull can add or drop rows above it between the pick and Enter, and Enter must stay on the
   * bill the cashier sees picked. `index` is its place, for when it leaves the queue (the next bill takes its place).
   */
  const [picked, setPicked] = useState<{ id: string | null; index: number }>({ id: null, index: 0 });
  /** A scanned bill that isn't in the list yet: it has the right side until it is recorded or dropped. */
  const [paper, setPaper] = useState<{ number: string; cashDue: Money } | null>(null);
  const [scanned, setScanned] = useState<string | null>(null);
  const [text, setText] = useState('');
  /** The cash received the cashier typed. It belongs to its bill: another bill starts with its salesman's figure. */
  const [cash, setCash] = useState<(CashEdit & { number: string }) | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [tab, setTab] = useState<DeskTab>('bills');
  /** The fitter at hand, by id, so a pull never puts another under the Enter. */
  const [fitterId, setFitterId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const { shown, ok, bad } = useMessages();
  const scan = useRef<HTMLInputElement>(null);

  const unit = money(10 ** fmt.minorUnits);
  const time = (iso: string) =>
    new Intl.DateTimeFormat(fmt.locale, { timeZone, timeStyle: 'short' }).format(new Date(iso));
  const nameOf = (id: string) => staff.find((s) => s.id === id)?.fullName ?? t('desk.unknownSeller');

  const reload = useCallback(async () => setDesk(await counter.deskState()), [counter]);
  useEffect(() => {
    void counter.deskState().then(setDesk);
  }, [counter, syncTick]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const session = desk?.session ?? null;
  const open = session?.status === 'open' ? session : null;
  const mine = open?.cashierId === user.id;
  const work = useDeskWork({
    counter,
    money: fmt,
    user,
    staff,
    branchId,
    shopName,
    timeZone,
    offline,
    open,
    messages: { ok, bad },
    reload,
    onSaved,
    closeDialog: () => setDialog(null),
  });

  const digits = typedDigits(text);
  const listed = (by: string | null) =>
    desk === null
      ? []
      : queueList({
          queue: desk.queue,
          local: desk.local,
          voidCash: desk.voidCash,
          sellers: Object.fromEntries(staff.map((s) => [s.id, s.fullName])),
          digits: by,
        });
  const all = listed(null);
  const boxes = digits === null ? all : listed(digits);
  const bills = boxes.flatMap((b) => b.bills);
  const found = picked.id === null ? -1 : bills.findIndex((b) => b.id === picked.id);
  const index = found >= 0 ? found : Math.max(0, Math.min(picked.index, bills.length - 1));
  const current = bills[index] ?? null;
  // Whatever row is shown picked stays picked by its id, also one that took the place of a bill that left (state
  // adjusted while rendering, so no frame shows another pick).
  if (current !== null && (current.id !== picked.id || index !== picked.index))
    setPicked({ id: current.id, index });
  // The scanned bill has arrived meanwhile: it is picked in the list like any other.
  const arrived =
    paper === null ? undefined : all.flatMap((b) => b.bills).find((b) => b.number === paper.number);
  if (paper !== null && arrived !== undefined) {
    setPaper(null);
    setScanned(paper.number);
    setPicked({ id: arrived.id, index: 0 });
  }

  const fitters = fitterGroups(desk?.fitters ?? []).flatMap((g) => g.fitters);
  const fitter = tab === 'bills' ? null : (fitters.find((f) => f.partyId === fitterId) ?? fitters[0] ?? null);
  if (fitter !== null && fitter.partyId !== fitterId) setFitterId(fitter.partyId);

  const sellerOf = (b: WaitingBill) =>
    boxes.find((x) => x.bills.includes(b))?.sellerName ?? t('desk.unknownSeller');
  const dayAndTime = (iso: string) => {
    const day = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(ms);
    return day(Date.parse(iso)) === day(now)
      ? time(iso)
      : new Intl.DateTimeFormat(fmt.locale, { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(
          new Date(iso),
        );
  };
  const atHand: AtHand | null =
    paper !== null
      ? {
          number: paper.number,
          kind: paper.cashDue < 0 ? 'payout' : 'in',
          amount: money(Math.abs(paper.cashDue)),
          cashReceived: null,
          about: t('desk.fromPaper'),
          note: t(offline ? 'desk.notListedOffline' : 'desk.notListed'),
        }
      : current !== null
        ? {
            number: current.number,
            kind: current.kind,
            amount: current.amount,
            cashReceived: current.cashReceived,
            about: [
              sellerOf(current),
              dayAndTime(current.createdAt),
              current.kind === 'voided' &&
                (current.voidNumber === null
                  ? t('desk.voidCash.voided')
                  : t('desk.voidCash.voidedOn', { number: current.voidNumber })),
              current.replaces !== null && t('desk.corrects', { number: current.replaces }),
            ]
              .filter(Boolean)
              .join(' · '),
            note: current.kind === 'voided' ? t('desk.voidCash.note') : null,
          }
        : null;
  const edit = cash !== null && cash.number === atHand?.number ? cash : null;
  const editing = edit?.open === true;

  // The scan box has the keys whenever no pop-up is open and no figure is typed (a scanner types into it).
  useEffect(() => {
    if (dialog === null && !editing) scan.current?.focus();
  }, [dialog, desk, editing]);

  /** Another bill at hand: what was typed for the last one goes. */
  const pick = (bill: WaitingBill, at: number, byScan = false) => {
    setPicked({ id: bill.id, index: at });
    setPaper(null);
    setScanned(byScan ? bill.number : null);
    setCash((c) => (c?.number === bill.number ? c : null));
  };

  /** Only the cashier of the open session moves cash; says why when it isn't this person's. */
  const may = (): boolean => {
    if (open === null) bad(t('handover.no_session'));
    else if (!mine) bad(t('handover.not_session_cashier'));
    return open !== null && mine;
  };

  const startEdit = () => {
    if (atHand?.kind !== 'in' || !mine) return;
    setCash({
      number: atHand.number,
      text: edit?.text ?? amountText(atHand.cashReceived ?? atHand.amount, fmt),
      open: true,
      problem: false,
    });
  };

  /** Another tab. The fitters start with the first to pay; a figure typed for a bill waits for it, put away. */
  const goTab = (next: DeskTab) => {
    if (next === tab) return;
    setTab(next);
    setFitterId(null);
    setCash((c) => c && { ...c, open: false });
  };

  /** Enter: the cash of the bill at hand changes hands. */
  const go = async () => {
    if (atHand === null || !may()) return;
    if (atHand.kind === 'voided') return setDialog({ kind: 'giveBack', row: current! });
    let cashReceived: Money | null = null;
    if (atHand.kind === 'in' && edit !== null) {
      const typed = readAmount(edit.text, fmt.minorUnits);
      if (typed.kind !== 'ok' || typed.value < atHand.amount) {
        bad(t(typed.kind === 'ok' ? 'handover.received_short' : 'handover.received_not_rounded'));
        return setCash({ ...edit, number: atHand.number, open: true, problem: true });
      }
      cashReceived = typed.value;
    }
    const written = await work.record(atHand.number, {
      cashReceived,
      code: paper === null ? null : { cashDue: paper.cashDue },
      method: paper !== null || scanned === atHand.number ? 'scan' : 'queue',
    });
    if (!written) return;
    setScanned(null);
    setPaper(null);
    setCash(null);
  };

  /** A scan (PRD W4, CSH-03): its bill is picked; one not in the list shows on the right. A pick list is no bill (W2-72). */
  const onScan = (raw: string) => {
    let code;
    try {
      code = parseBillCode(raw, unit);
    } catch {
      return bad(heldNumber(raw) === null ? t('desk.invalidCode', { text: raw.trim() }) : t('desk.heldBill'));
    }
    goTab('bills');
    const i = bills.findIndex((b) => b.number === code.number);
    if (i >= 0) {
      bad(null);
      return pick(bills[i]!, i, true);
    }
    const done = desk?.local.find((h) => h.billNumber === code.number);
    if (done)
      return bad(
        t('handover.already_handed_over_by', {
          number: done.number,
          name: nameOf(done.cashierId),
          time: time(done.at),
        }),
      );
    const known = desk?.queue.find((e) => e.number === code.number);
    if (known && known.handoverStatus !== 'pending') return bad(t('handover.already_handed_over'));
    if (code.cashDue === 0) return bad(t('handover.nothing_to_collect'));
    bad(null);
    setScanned(null);
    setCash(null);
    setPaper({ number: code.number, cashDue: code.cashDue });
  };

  const onText = (value: string) => {
    setText(value);
    if (typedDigits(value) === null) return;
    goTab('bills');
    // The first bill that ends in them is the one shown.
    setPicked({ id: null, index: 0 });
    setPaper(null);
    setScanned(null);
    setCash(null);
  };

  /** V: the bill at hand as an invoice. Anyone unlocked may look, with or without a session (D-158, owner answer 1). */
  const viewBill = async () => {
    if (current !== null) setDialog({ kind: 'bill', start: current, books: await readBooks(counter) });
  };
  const openFindBill = async () => setDialog({ kind: 'findBill', books: await readBooks(counter) });

  const openCashOut = async (forFitter?: string) => {
    if (!may()) return;
    const lookups = await counter.deskLookups();
    setDialog({ kind: 'cashOut', lookups, ...(forFitter === undefined ? {} : { fitterId: forFitter }) });
  };
  /** Pay fitter, or Take cash: Cash out opens for them. It pays nothing by itself. */
  const payFitter = () => {
    if (fitter !== null && mostOf(fitter) > 0) void openCashOut(fitter.partyId);
  };

  /** The keys on the Fitters tab, while the scan box is empty. */
  const onFitterKey = ({ key, repeat }: Pick<KeyboardEvent, 'key' | 'repeat'>): boolean => {
    if (key === 'Escape') goTab('bills');
    else if (key === 'Enter') {
      // Held down since the pop-up that paid the last one: it opens nothing.
      if (!repeat) payFitter();
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      const at = fitters.findIndex((f) => f.partyId === fitter?.partyId);
      setFitterId(fitters[at + (key === 'ArrowDown' ? 1 : -1)]?.partyId ?? fitterId);
    } else return false;
    return true;
  };

  /** The keys of the scan box. True when the key did its work here. */
  const onKey = (e: Pick<KeyboardEvent, 'key' | 'repeat' | 'altKey' | 'ctrlKey' | 'metaKey'>): boolean => {
    if (e.altKey || e.ctrlKey || e.metaKey) return false;
    if (text === '') {
      const to = { b: 'bills', f: 'fitters' }[e.key.toLowerCase()] as DeskTab | undefined;
      if (to !== undefined) {
        goTab(to);
        return true;
      }
      if (tab === 'fitters') return onFitterKey(e);
    }
    if (e.key === 'Enter') {
      setText('');
      if (text.trim() === '') void go();
      // Digits only ever pick: cash is never taken by a typed number.
      else if (digits === null) onScan(text);
      else if (current === null) {
        setPicked({ id: null, index: 0 });
        bad(`${t('desk.noneEndsIn', { digits })}. ${t('desk.lookInFindBill')}`);
      }
      return true;
    }
    if (e.key === 'Escape') {
      if (text !== '') setText('');
      else if (edit !== null) setCash(null);
      else if (paper !== null) setPaper(null);
      else return false;
      return true;
    }
    if (text !== '' && digits === null) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const next = bills[index + (e.key === 'ArrowDown' ? 1 : -1)];
      // From a scanned bill, first back to the list.
      if (paper !== null) setPaper(null);
      else if (next) pick(next, bills.indexOf(next));
      return true;
    }
    if (text !== '') return false;
    if (e.key === 'e' || e.key === 'E') {
      if (atHand?.kind !== 'in' || !mine) return false;
      startEdit();
      return true;
    }
    if (e.key === 'v' || e.key === 'V') {
      if (paper !== null || current === null) return false;
      void viewBill();
      return true;
    }
    return false;
  };

  // A key pressed while nothing has the keys goes to the scan box: a scan is never lost.
  const stray = useRef(onKey);
  useEffect(() => {
    stray.current = onKey;
  });
  useEffect(() => {
    if (dialog !== null) return;
    const onStray = (e: KeyboardEvent) => {
      if (e.target !== document.body || ['Alt', 'Control', 'Meta', 'Shift', 'Tab'].includes(e.key)) return;
      scan.current?.focus();
      if (stray.current(e)) e.preventDefault();
    };
    window.addEventListener('keydown', onStray);
    return () => window.removeEventListener('keydown', onStray);
  }, [dialog]);

  const openCollect = async () => {
    if (!may()) return;
    const [customers, lookups] = await Promise.all([counter.customers(), counter.deskLookups()]);
    setDialog({ kind: 'collect', customers, lookups });
  };
  const openToday = () => may() && setDialog({ kind: 'today' });
  /** Whoever may close a session may count it (the worker checks): its cashier may have gone home. */
  const openCount = async () => {
    if (open === null) return bad(t('handover.no_session'));
    const [{ currency }, all] = await Promise.all([counter.deskLookups(), counter.heldBills()]);
    const listed = all.filter((h) => h.pickListAt !== null);
    setDialog({
      kind: 'count',
      currency,
      held: listed.length === 0 ? null : { count: listed.length, total: sum(listed.map((h) => h.total)) },
    });
  };

  /** What the session decides on. Asked before the desk has read its session, it waits for it: nobody can say yet. */
  const openers = {
    session: () => {
      if (open === null) setDialog({ kind: 'open' });
    },
    count: () => void openCount(),
    collect: () => void openCollect(),
    cashOut: () => void openCashOut(),
    today: () => void openToday(),
  };
  const early = useRef<keyof typeof openers | null>(null);
  const ask = (what: keyof typeof openers) => {
    if (desk === null) early.current = what;
    else openers[what]();
  };
  const latest = useRef(openers);
  useEffect(() => {
    latest.current = openers;
  });
  useEffect(() => {
    if (desk === null || early.current === null) return;
    const what = early.current;
    early.current = null;
    latest.current[what]();
  }, [desk]);

  useShortcuts(
    {
      // Not gated on the roles, which load after the screen: the worker refuses without the permission
      // (`not_permitted`), and the message says so.
      'Alt+O': () => ask('session'),
      'Alt+X': () => ask('count'),
      'Alt+R': () => ask('collect'),
      'Alt+M': () => ask('cashOut'),
      'Alt+P': () => void openFindBill(),
      'Alt+T': () => ask('today'),
      'Alt+Q': onSell,
      'Alt+L': onLock,
    },
    dialog === null,
  );
  useShortcuts({ 'Alt+X': () => void openCount() }, dialog?.kind === 'today');

  /** The right side when there is no cash to move, or nobody here who may move it. */
  const quiet = () => {
    if (open === null)
      return (
        <Quiet large icon={LockOpen} title={t('desk.noSession')} text={t('desk.noSessionHelp')}>
          <MainButton keys="Alt+O" className="mt-6 w-[320px]" onClick={() => setDialog({ kind: 'open' })}>
            {t('desk.keys.open')}
          </MainButton>
        </Quiet>
      );
    if (!mine)
      return (
        <Quiet
          large
          icon={UserRound}
          title={t('desk.otherSession', { name: nameOf(open.cashierId) })}
          text={t('desk.otherSessionHelp', { time: dayAndTime(open.openedAt) })}
        >
          <MainButton keys="Alt+X" out className="mt-6 w-[320px]" onClick={() => void openCount()}>
            {t('desk.keys.close')}
          </MainButton>
        </Quiet>
      );
    if (tab === 'fitters')
      return <Quiet large icon={Wrench} title={t('desk.fitters.none')} text={t('desk.fitters.noneHand')} />;
    return digits === null ? (
      <Quiet large good icon={Check} title={t('desk.allIn')} text={t('desk.allInHelp')} />
    ) : (
      <Quiet large icon={Search} title={t('desk.noSuchBill')} text={t('desk.noSuchBillHelp')} />
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,470px)_minmax(0,1fr)] gap-2.5 max-[780px]:grid-cols-1">
        <QueuePanel
          tab={tab}
          waiting={all.reduce((n, b) => n + b.bills.length, 0)}
          toPay={open === null ? 0 : fitters.filter((f) => f.payableNow > 0).length}
          fitters={fitters}
          fitterId={fitter?.partyId ?? null}
          onTab={(next) => {
            goTab(next);
            scan.current?.focus();
          }}
          onPickFitter={(id) => {
            setFitterId(id);
            scan.current?.focus();
          }}
          boxes={boxes}
          loaded={desk !== null}
          currentId={paper === null ? (current?.id ?? null) : null}
          digits={digits}
          text={text}
          now={now}
          offline={offline}
          offlineSince={offlineSince}
          money={fmt}
          time={time}
          inputRef={scan}
          onText={onText}
          onKeyDown={(e) => {
            if (onKey(e)) e.preventDefault();
          }}
          onPick={(id) => {
            const at = bills.findIndex((b) => b.id === id);
            if (at >= 0) pick(bills[at]!, at);
            scan.current?.focus();
          }}
        />
        <Panel
          aria-label={t(tab === 'fitters' ? 'desk.fitters.hand' : 'desk.hand')}
          className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[14px]"
        >
          {desk === null ? null : open === null || !mine ? (
            quiet()
          ) : fitter !== null ? (
            <FitterAtHand
              fitter={fitter}
              day={desk.fitterDays[fitter.partyId]}
              money={fmt}
              at={dayAndTime}
              onGo={payFitter}
            />
          ) : tab === 'fitters' || atHand === null ? (
            quiet()
          ) : (
            <BillAtHand
              bill={atHand}
              edit={edit}
              money={fmt}
              unit={unit}
              onEdit={(next) => setCash({ ...next, number: atHand.number })}
              onStart={startEdit}
              onStop={() => setCash(null)}
              onScan={(keep, keys) => {
                const said = amountText(atHand.cashReceived ?? atHand.amount, fmt);
                setCash(
                  keep === null || keep === said
                    ? null
                    : { number: atHand.number, text: keep, open: false, problem: false },
                );
                onText(keys.toUpperCase());
                scan.current?.focus();
              }}
              onGo={() => void go()}
              action={
                paper === null && (
                  <button
                    type="button"
                    {...keepKeys}
                    aria-keyshortcuts="V"
                    onClick={() => void viewBill()}
                    className="inline-flex h-10 flex-none cursor-pointer items-center gap-2.5 rounded-[10px] border border-line bg-surface px-3.5 font-medium hover:border-muted-foreground"
                  >
                    <FileText aria-hidden className="size-[18px] text-muted-foreground" />
                    {t('desk.keys.view')} <Key aria-hidden>V</Key>
                  </button>
                )
              }
            />
          )}
        </Panel>
      </div>
      <DeskBar
        message={shown}
        onCollect={() => ask('collect')}
        onCashOut={() => ask('cashOut')}
        onFindBill={() => void openFindBill()}
        onToday={() => ask('today')}
        onSell={onSell}
      />

      {(dialog?.kind === 'bill' || dialog?.kind === 'findBill') && (
        <DeskBills
          counter={counter}
          books={dialog.books}
          view={dialog.kind === 'bill' ? { start: dialog.start, rows: bills } : null}
          waiting={new Set(all.flatMap((b) => b.bills.filter((x) => x.kind !== 'voided').map((x) => x.id)))}
          money={fmt}
          timeZone={timeZone}
          shopName={shopName}
          deviceCode={deviceCode}
          offline={offline}
          user={user}
          nameOf={nameOf}
          onMove={(id) => {
            const at = bills.findIndex((b) => b.id === id);
            if (at >= 0) pick(bills[at]!, at);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'open' && (
        <OpenSession
          stayed={session?.leftInDrawer ?? null}
          money={fmt}
          onOpen={(float) => {
            setDialog(null);
            void work.openSession(float);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'today' && open && (
        <TodaysCash
          session={open}
          money={fmt}
          since={dayAndTime(open.openedAt)}
          onCount={() => void openCount()}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'count' && open && (
        <CloseDay
          denominations={denominations(dialog.currency)}
          expected={open.expected}
          float={open.openingFloat}
          held={dialog.held}
          money={fmt}
          approvers={work.among(varianceApprovers(branchId, open.cashierId))}
          onConfirm={work.confirmVariance}
          onCloseSession={work.closeSession}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'collect' && (
        <ReceivePayment
          customers={dialog.customers}
          methods={dialog.lookups.methods}
          money={fmt}
          at={dayAndTime}
          load={(id) => counter.deskCustomer(id)}
          onReceive={(input) => work.receive(input, dialog.lookups.methods)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'cashOut' && open && (
        <CashOut
          categories={dialog.lookups.categories}
          suppliers={dialog.lookups.suppliers}
          banks={dialog.lookups.banks}
          fitters={desk?.fitters ?? []}
          startFitterId={dialog.fitterId}
          expected={open.expected}
          money={fmt}
          onRecord={work.recordOut}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'giveBack' && (
        <ApprovalDialog
          ask={{
            why: [t('desk.voidCash.approve')],
            by: user.fullName,
            rows: [
              { name: t('desk.voidCash.bill'), value: dialog.row.number },
              { name: t('desk.voidCash.void'), value: dialog.row.voidNumber ?? '—' },
            ],
            total: { label: t('desk.voidCash.amount'), value: formatMoney(dialog.row.amount, fmt) },
          }}
          approvers={work.among(voidCashApprovers(branchId, open?.cashierId ?? user.id))}
          reasons={[]}
          onApprove={work.giveBack(dialog.row)}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
