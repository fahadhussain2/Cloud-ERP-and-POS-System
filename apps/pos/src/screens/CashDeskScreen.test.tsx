import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { CounterBillView } from '@erp/contracts';
import {
  DomainError,
  money,
  type CashHandoverDocument,
  type CashMovementDocument,
  type CashSessionDocument,
  type CustomerCollectionDocument,
  type QueueEntry,
  type RoleGrant,
} from '@erp/domain';

import type { CounterCustomer } from '../db/customers';
import type { DeskLookups, DeskState, HandoverRequest } from '../db/desk';
import { i18n } from '../i18n';
import type { StaffUser } from '../unlock/unlock';
import { CashDeskScreen, type CashDeskCounter } from './CashDeskScreen';

// The Cash desk screen (W1-10, cash desk spec, CSH-01…CSH-04) over a fake desk: the queue by salesman, Enter, E, a
// scan of a queued bill, a scan of one not in the queue, the session, and offline.

const person = (id: string, fullName: string): StaffUser => ({
  id,
  fullName,
  shortCode: null,
  pinVerifier: 'v',
  pinMustChange: false,
  status: 'active',
  deletedAt: null,
});
const ALI = person('ali', 'Ali');
const IMRAN = person('imran', 'Imran');
const BILAL = person('bilal', 'Bilal');
const CASHIER: RoleGrant[] = [
  {
    permissions: ['cash.handover.receive', 'cash.refund.pay', 'cash.session.close'],
    limits: { maxDiscountBp: 0, voidWindow: 'none' },
    branchId: null,
  },
];

const bill = (number: string, sellerId: string, cashDue: number, over: Partial<QueueEntry> = {}) => ({
  id: `id-${number}`,
  number,
  deviceId: 'c3',
  sellerId,
  createdAt: '2026-11-02T10:15:30.000Z',
  cashDue: money(cashDue),
  cashReceived: money(500000),
  changeDue: money(500000 - cashDue),
  handoverStatus: 'pending' as const,
  status: 'finalized' as const,
  ...over,
});

const SESSION = {
  id: 's1',
  number: 'D01-Z000001',
  cashierId: 'ali',
  openedAt: '2026-11-02T05:02:00.000Z',
  openingFloat: money(500000),
  status: 'open' as const,
  handedIn: money(0),
  paidOut: money(0),
  collected: money(0),
  cashOut: money(0),
  fromSafe: money(0),
  paidBack: money(0),
  expected: money(500000),
  countedCash: null,
  variance: null,
  leftInDrawer: null,
};

const CUSTOMER: CounterCustomer = {
  id: 'c1',
  code: 'C0042',
  name: 'Ali Autos',
  phones: [],
  city: null,
  account: { tierId: 't1', creditAllowed: true, creditLimit: null, offlineDailyCap: money(0) },
  balance: money(1250000),
};
const LOOKUPS: DeskLookups = {
  methods: [
    { id: 'm1', code: 'cash', name: 'Cash', isCash: true, requiresReference: false, isActive: true },
    // W2-23: a method that takes two banks.
    {
      id: 'm2',
      code: 'bank_transfer',
      name: 'Bank transfer',
      isCash: false,
      requiresReference: true,
      isActive: true,
      banks: ['b1', 'b2'],
      bankOptions: [
        { id: 'b1', name: 'Meezan 1' },
        { id: 'b2', name: 'Meezan 2' },
      ],
    },
  ],
  categories: [{ id: 'e7', name: 'General expenses', isActive: true }],
  suppliers: [],
  // W2-39 part C: what the desk can pay each fitter now.
  fitters: [
    { partyId: 'f1', code: 'F01', name: 'Akram', owed: money(350000), payableNow: money(150000) },
    { partyId: 'f2', code: 'F02', name: 'Rafiq', owed: money(0), payableNow: money(0) },
  ],
  // W2-50: fitters who owe the shop.
  fittersOwing: [],
  banks: [],
  currency: 'PKR',
};

function fakeDesk(state: Partial<DeskState> = {}) {
  const calls: Omit<HandoverRequest, 'id' | 'createdAtMs' | 'clientVersion'>[] = [];
  const sessions: string[] = [];
  const deskCalls: string[] = [];
  const prints: string[] = [];
  /** The server's whole bills, by number (W2-50: a corrected bill prints from it). */
  const views: Record<string, CounterBillView> = {};
  let desk: DeskState = {
    session: SESSION,
    queue: [
      bill('C03-S000412', 'imran', 432000),
      bill('C03-S000415', 'imran', -45000, { cashReceived: null }),
    ],
    local: [],
    voidCash: [],
    fitters: [],
    ...state,
  };
  const counter: CashDeskCounter = {
    deskState: () => Promise.resolve(desk),
    grants: () => Promise.resolve(CASHIER),
    log: () => Promise.resolve(),
    openSession: (req) => {
      sessions.push(`open ${req.openingFloat}`);
      desk = { ...desk, session: SESSION };
      return Promise.resolve({ number: 'D01-Z000002' } as CashSessionDocument);
    },
    closeSession: (req) => {
      sessions.push(
        `close ${JSON.stringify(req.counts)} ${req.reason ?? '-'} ${req.acknowledgerId ?? '-'} ${req.leftInDrawer}`,
      );
      desk = { ...desk, session: { ...SESSION, status: 'closed' } };
      const counted = Object.entries(req.counts).reduce((s, [d, c]) => s + Number(d) * c, 0);
      return Promise.resolve({
        number: 'D01-Z000003',
        variance: money(counted - 500000),
        countedCash: money(counted),
        leftInDrawer: req.leftInDrawer,
        acknowledgedByUserId: req.acknowledgerId,
      } as CashSessionDocument);
    },
    customers: () => Promise.resolve([CUSTOMER]),
    deskLookups: () => Promise.resolve(LOOKUPS),
    deskCustomer: () =>
      Promise.resolve({
        partyId: 'c1',
        code: 'C0042',
        name: 'Ali Autos',
        phones: [],
        balance: money(1250000),
        lastCollection: null,
      }),
    receiveCollection: (req) => {
      // The worker's check (W2-23): a method with several banks needs one.
      if (req.methodId === 'm2' && !req.bankAccountId)
        return Promise.reject(new DomainError('bank_required', 'no bank'));
      deskCalls.push(
        `collect C0042 ${req.amount} ${req.methodId === 'm1' ? 'cash' : req.methodId}${req.bankAccountId ? ` into ${req.bankAccountId}` : ''}`,
      );
      return Promise.resolve({
        number: 'D01-R000001',
        amount: req.amount,
        customerName: 'Ali Autos',
        customerCode: 'C0042',
        methodId: req.methodId,
        methodCode: 'cash',
        balanceBefore: money(1250000),
      } as CustomerCollectionDocument);
    },
    recordCashMovement: (req) => {
      deskCalls.push(
        `out ${req.kind} ${req.amount} ${req.overDrawerConfirmed ? 'confirmed' : 'unconfirmed'}${req.fitterId ? ` to ${req.fitterId}` : ''}`,
      );
      // The worker's check (W2-39): never more than the fitter can be paid now.
      if (req.kind === 'fitter_payment' && req.amount > 150000)
        return Promise.reject(new DomainError('over_payable', 'over'));
      // W2-50: never more than the fitter owes the shop.
      if (req.kind === 'fitter_payback' && req.amount > 100000)
        return Promise.reject(new DomainError('over_owed', 'over'));
      if (!req.overDrawerConfirmed && req.amount > 500000)
        return Promise.reject(new DomainError('over_drawer', 'over'));
      return Promise.resolve({
        number: 'D01-M000001',
        kind: req.kind,
        amount: req.amount,
        targetName: req.fitterId === 'f2' ? 'Rafiq' : null,
      } as CashMovementDocument);
    },
    giveBackVoidCash: (req) => {
      deskCalls.push(`give back ${req.billNumber} approved by ${req.approverId}`);
      desk = { ...desk, voidCash: desk.voidCash.filter((v) => v.number !== req.billNumber) };
      return Promise.resolve({
        number: 'D01-M000012',
        kind: 'void_cash',
        amount: money(100000),
        billNumber: req.billNumber,
      } as CashMovementDocument);
    },
    printDesk: (job) => prints.push(`${job.slip.kind} ${job.slip.doc.number}`),
    print: (job) =>
      void prints.push(
        `bill ${job.document.number}${job.corrected ? ` corrects ${job.corrected.replaces} due ${job.corrected.cashDue}` : ''}`,
      ),
    serverBill: (number) => Promise.resolve(views[number] ?? null),
    checkout: () => Promise.resolve(null),
    getPinState: () => Promise.resolve({ failures: 0, locked: false }),
    setPinState: () => Promise.resolve(),
    verifyPin: () => Promise.resolve(false),
    recordPinEvent: () => Promise.resolve(),
    confirmHandover: (req) => {
      calls.push(req);
      if (desk.local.some((h) => h.billNumber === req.billNumber))
        return Promise.reject(new DomainError('already_handed_over', 'again'));
      const queued = desk.queue.find((b) => b.number === req.billNumber);
      const cashDue = queued?.cashDue ?? req.code!.cashDue;
      const amount = Math.abs(cashDue);
      const received = req.cashReceived ?? queued?.cashReceived ?? null;
      desk = {
        ...desk,
        local: [
          ...desk.local,
          {
            billNumber: req.billNumber,
            kind: cashDue < 0 ? 'payout' : 'in',
            number: 'D01-H000001',
            cashierId: 'ali',
            at: '2026-11-02T10:16:00.000Z',
          },
        ],
      };
      return Promise.resolve({
        kind: cashDue < 0 ? 'payout' : 'in',
        amount: money(amount),
        changeGiven: cashDue < 0 || received === null ? null : money(received - amount),
      } as CashHandoverDocument);
    },
  };
  return { counter, calls, sessions, views, desk: () => deskCalls, printed: () => prints };
}

const show = (counter: CashDeskCounter, over: { user?: StaffUser; offline?: boolean } = {}) =>
  render(
    <I18nextProvider i18n={i18n}>
      <CashDeskScreen
        counter={counter}
        money={{ locale: 'en-PK', currency: 'PKR', minorUnits: 2 }}
        user={over.user ?? ALI}
        staff={[ALI, IMRAN, BILAL]}
        branchId="b"
        timeZone="Asia/Karachi"
        offline={over.offline ?? false}
        offlineSince={over.offline ? new Date('2026-11-02T09:05:00.000Z') : null}
        syncTick={0}
        onSaved={() => {}}
        onSell={() => {}}
        onLock={() => {}}
      />
    </I18nextProvider>,
  );

const scanField = () => screen.getByRole('textbox', { name: 'Scan a bill' });
const press = (key: string) => fireEvent.keyDown(scanField(), { key });
const typeScan = (text: string) => {
  fireEvent.change(scanField(), { target: { value: text } });
  press('Enter');
};

afterEach(() => cleanup());

describe('the cash desk screen', () => {
  it('lists the queue under its salesman, with what they bring and are owed', async () => {
    show(fakeDesk().counter);
    const group = await screen.findByRole('rowgroup', { name: 'Imran' });
    expect(within(group).getByText('C03-S000412')).toBeTruthy();
    expect(within(group).getByText(/Bring/)).toBeTruthy();
    expect(within(group).getByText(/Pay out .*450/, { selector: 'td' })).toBeTruthy();
  });

  it('confirms the selected bill with Enter, as the salesman entered it', async () => {
    const f = fakeDesk();
    show(f.counter);
    await screen.findByText('C03-S000412');
    press('Enter');
    await screen.findByText(/Received .*4,320 for C03-S000412 · change .*680/);
    expect(f.calls).toEqual([
      { userId: 'ali', billNumber: 'C03-S000412', cashReceived: null, code: null, method: 'queue' },
    ]);
    await waitFor(() => expect(screen.queryByText('C03-S000412')).toBeNull());
  });

  it('keeps the bill the cashier picked when the queue changes before Enter', async () => {
    // A pull lands between the click and Enter with an older bill in a group above: the highlight and Enter stay on
    // the picked bill, not on whatever row now has its place.
    const f = fakeDesk();
    let queue = [bill('C03-S000412', 'imran', 432000), bill('C03-S000416', 'imran', 90000)];
    const counter: CashDeskCounter = {
      ...f.counter,
      deskState: async () => ({ ...(await f.counter.deskState()), queue }),
    };
    const screenWith = (syncTick: number) => (
      <I18nextProvider i18n={i18n}>
        <CashDeskScreen
          counter={counter}
          money={{ locale: 'en-PK', currency: 'PKR', minorUnits: 2 }}
          user={ALI}
          staff={[ALI, IMRAN, BILAL]}
          branchId="b"
          timeZone="Asia/Karachi"
          offline={false}
          offlineSince={null}
          syncTick={syncTick}
          onSaved={() => {}}
          onSell={() => {}}
          onLock={() => {}}
        />
      </I18nextProvider>
    );
    const { rerender } = render(screenWith(0));
    fireEvent.click((await screen.findByText('C03-S000416')).closest('tr')!);
    queue = [bill('C01-S000100', 'ali', 517500), ...queue];
    rerender(screenWith(1));
    await screen.findByText('C01-S000100');
    expect(screen.getByRole('row', { selected: true }).textContent).toContain('C03-S000416');
    press('Enter');
    await waitFor(() => expect(f.calls[0]).toMatchObject({ billNumber: 'C03-S000416', method: 'queue' }));
  });

  it('E corrects the cash received before confirming', async () => {
    const f = fakeDesk();
    show(f.counter);
    await screen.findByText('C03-S000412');
    press('e');
    const field = await screen.findByRole('textbox', { name: 'Cash received (whole rupees)' });
    fireEvent.change(field, { target: { value: '10000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm handover' }));
    await waitFor(() => expect(f.calls[0]).toMatchObject({ cashReceived: 1000000, method: 'queue' }));
  });

  it('refuses a correction below the amount due', async () => {
    const f = fakeDesk();
    show(f.counter);
    await screen.findByText('C03-S000412');
    press('e');
    const field = await screen.findByRole('textbox', { name: 'Cash received (whole rupees)' });
    fireEvent.change(field, { target: { value: '4000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm handover' }));
    expect(await screen.findByText(/less than the amount due/)).toBeTruthy();
    expect(f.calls).toEqual([]);
  });

  it('a scan of a queued bill selects it; Enter then records it as scanned', async () => {
    const f = fakeDesk();
    show(f.counter);
    await screen.findByText('C03-S000412');
    press('ArrowDown');
    typeScan('C03-S000412 4320');
    expect(f.calls).toEqual([]);
    press('Enter');
    await waitFor(() => expect(f.calls[0]).toMatchObject({ billNumber: 'C03-S000412', method: 'scan' }));
  });

  it('a scan of a bill not in the queue asks before recording it from the code (owner answer 2)', async () => {
    const f = fakeDesk();
    show(f.counter);
    await screen.findByText('C03-S000412');
    typeScan('C04-S000077 1250');
    expect(await screen.findByText('C04-S000077 isn’t in the queue yet')).toBeTruthy();
    expect(f.calls).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /Record .*1,250/ }));
    await waitFor(() =>
      expect(f.calls[0]).toEqual({
        userId: 'ali',
        billNumber: 'C04-S000077',
        cashReceived: null,
        code: { cashDue: 125000 },
        method: 'scan',
      }),
    );
  });

  it('a second scan of a bill already taken here says who took it, and writes nothing', async () => {
    const f = fakeDesk({
      local: [
        {
          billNumber: 'C04-S000077',
          kind: 'in',
          number: 'D01-H000009',
          cashierId: 'ali',
          at: '2026-11-02T10:16:00.000Z',
        },
      ],
    });
    show(f.counter);
    await screen.findByText('C03-S000412');
    typeScan('C04-S000077 1250');
    expect(await screen.findByText(/Already handed over: D01-H000009 by Ali/)).toBeTruthy();
    expect(f.calls).toEqual([]);
  });

  it('refuses something that is not a bill code', async () => {
    show(fakeDesk().counter);
    await screen.findByText('C03-S000412');
    typeScan('ABEA001');
    expect(await screen.findByText('That isn’t a bill code: ABEA001')).toBeTruthy();
  });

  it("shows another cashier's session, and a confirm is refused", async () => {
    const f = fakeDesk();
    f.counter.confirmHandover = () => Promise.reject(new DomainError('not_session_cashier', 'not theirs'));
    show(f.counter, { user: BILAL });
    expect(await screen.findByText(/Ali’s session is open/)).toBeTruthy();
    press('Enter');
    expect(await screen.findByText(/Only the cashier of the open session takes cash/)).toBeTruthy();
  });

  it('opens a session with its float (Alt+O) and counts it to close (Alt+X)', async () => {
    const f = fakeDesk({ session: null });
    show(f.counter);
    await screen.findByText('C03-S000412');
    expect(screen.getByText('No session open on this desk')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'o', altKey: true });
    const field = await screen.findByRole('textbox', { name: 'Opening float (whole rupees)' });
    fireEvent.change(field, { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
    await screen.findByText(/Session D01-Z000002 opened/);
    expect(f.sessions).toEqual(['open 500000']);

    fireEvent.keyDown(window, { key: 'x', altKey: true });
    fireEvent.change(await screen.findByRole('textbox', { name: /5,000.*×/ }), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Count done' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Close & print' }));
    await screen.findByText(/Session D01-Z000003 closed/);
    expect(f.sessions).toEqual(['open 500000', 'close {"500000":1} - - 500000']);
  });

  it("Alt+O opens the dialog at once, before the person's roles have loaded (CI caught it)", async () => {
    const f = fakeDesk({ session: null });
    f.counter.grants = () => new Promise(() => {});
    show(f.counter);
    await screen.findByText('C03-S000412');
    fireEvent.keyDown(window, { key: 'o', altKey: true });
    expect(await screen.findByRole('textbox', { name: 'Opening float (whole rupees)' })).toBeTruthy();
  });

  it('keeps the selected bill in view while ↓ walks down a long queue', async () => {
    const queue = Array.from({ length: 30 }, (_, i) =>
      bill(`C03-S0005${String(i).padStart(2, '0')}`, 'imran', 10000 + i * 100),
    );
    const scrolled: string[] = [];
    // jsdom has no scrollIntoView: record which row asks for it.
    const saved = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: function (this: Element) {
        scrolled.push(this.textContent ?? '');
      },
    });
    try {
      show(fakeDesk({ queue }).counter);
      await screen.findByText('C03-S000529');
      for (let i = 0; i < 29; i++) press('ArrowDown');
      await waitFor(() => expect(scrolled.at(-1)).toContain('C03-S000529'));
    } finally {
      if (saved) Object.defineProperty(Element.prototype, 'scrollIntoView', saved);
      else delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('scrolls only the rows of a long queue: its heading and column headings stay in place', async () => {
    const queue = Array.from({ length: 30 }, (_, i) =>
      bill(`C03-S0005${String(i).padStart(2, '0')}`, 'imran', 10000 + i * 100),
    );
    show(fakeDesk({ queue }).counter);
    await screen.findByText('C03-S000529');
    const panel = screen.getByRole('region', { name: 'Waiting for the cash desk' });
    // jsdom has no layout: the scrolling box is the one with overflow-y-auto.
    const scroller = panel.querySelector('.overflow-y-auto');
    expect(scroller).not.toBeNull();
    expect(scroller!.contains(within(panel).getByRole('heading', { level: 2 }))).toBe(false);
    expect(scroller!.contains(within(panel).getByRole('table'))).toBe(true);
    expect(panel.querySelector('thead')!.className).toContain('sticky');
  });

  it('offline, says the queue is not updating and to scan each bill', async () => {
    show(fakeDesk().counter, { offline: true });
    expect(await screen.findByText(/queue is not updating · scan each bill/)).toBeTruthy();
  });
});

// W1-11 (cash desk spec): a customer's payment (Alt+R), a cash-out (Alt+M), and the blind count (Alt+X).
// The shortcuts work only once the open session has loaded, so each test waits for it before pressing one (the key
// was lost in CI on W1-11 and W1-14 when the session loaded after the queue); a loaded runner still needs over 5 s.
describe('collections, cash-out and the count (W1-11)', { timeout: 15_000 }, () => {
  it('receives a payment from a customer found by name, and prints the receipt', async () => {
    const f = fakeDesk();
    show(f.counter);
    await screen.findByText('C03-S000412');
    // Alt+R, Alt+M and Alt+X work once the open session has loaded, which may come after the queue.
    await screen.findAllByText('Receive payment');
    fireEvent.keyDown(window, { key: 'r', altKey: true });
    // The dialog opens after two reads from the desk: give a loaded run time.
    fireEvent.change(
      await screen.findByRole('combobox', { name: 'Name, phone or code' }, { timeout: 5000 }),
      {
        target: { value: 'ali autos' },
      },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Choose customer' }));
    expect(await screen.findByText('Ali Autos (C0042)')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount received' }), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Receive & print' }));
    await screen.findByText(/Received Rs\.?\s?5,000(\.00)? from Ali Autos · D01-R000001/);
    expect(f.desk()).toEqual(['collect C0042 500000 cash']);
    expect(f.printed()).toEqual(['collection D01-R000001']);
  });

  it('W2-23: a payment by bank transfer names the bank it went into', async () => {
    const f = fakeDesk();
    show(f.counter);
    await screen.findByText('C03-S000412');
    await screen.findAllByText('Receive payment');
    fireEvent.keyDown(window, { key: 'r', altKey: true });
    fireEvent.change(
      await screen.findByRole('combobox', { name: 'Name, phone or code' }, { timeout: 5000 }),
      { target: { value: 'ali autos' } },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Choose customer' }));
    await screen.findByText('Ali Autos (C0042)');
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount received' }), { target: { value: '5000' } });
    expect(screen.queryByRole('group', { name: 'Bank' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Bank transfer' }));
    const banks = screen.getByRole('group', { name: 'Bank' });
    expect(
      within(banks)
        .getAllByRole('radio')
        .map((r) => (r as HTMLInputElement).checked),
    ).toEqual([false, false]);
    fireEvent.change(screen.getByRole('textbox', { name: /Reference/ }), { target: { value: 'TRF-5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Receive & print' }));
    expect(await screen.findByText('Choose the bank it went into.')).toBeTruthy();
    fireEvent.click(within(banks).getByRole('radio', { name: 'Meezan 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Receive & print' }));
    await screen.findByText(/D01-R000001/);
    expect(f.desk()).toEqual(['collect C0042 500000 m2 into b2']);
  });

  it('asks before paying out more than the drawer should hold, then pays on the second Enter', async () => {
    const f = fakeDesk();
    show(f.counter);
    await screen.findByText('C03-S000412');
    // Alt+R, Alt+M and Alt+X work once the open session has loaded, which may come after the queue.
    await screen.findAllByText('Receive payment');
    fireEvent.keyDown(window, { key: 'm', altKey: true });
    fireEvent.change(await screen.findByRole('combobox', { name: 'Expense category' }, { timeout: 5000 }), {
      target: { value: 'e7' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount (whole rupees)' }), {
      target: { value: '9000' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: /Note: what it was for/ }), {
      target: { value: 'diesel' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Pay out & print' }));
    expect(await screen.findByText(/should be in the drawer. Pay out anyway/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pay out anyway' }));
    await screen.findByText(/Paid out .*9,000.* · D01-M000001/);
    expect(f.desk()).toEqual(['out expense 900000 unconfirmed', 'out expense 900000 confirmed']);
    expect(f.printed()).toEqual(['cash_out D01-M000001']);
  });

  it('counts blind: the expected cash shows only after the count; a variance needs a reason and a manager, or later', async () => {
    const f = fakeDesk();
    show(f.counter);
    await screen.findByText('C03-S000412');
    // Alt+R, Alt+M and Alt+X work once the open session has loaded, which may come after the queue.
    await screen.findAllByText('Receive payment');
    fireEvent.keyDown(window, { key: 'x', altKey: true });
    const fiveThousands = await screen.findByRole('textbox', { name: /5,000.*×/ }, { timeout: 5000 });
    expect(screen.queryByText(/Expected in the drawer/)).toBeNull();
    fireEvent.change(fiveThousands, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Count done' }));
    // Float Rs 5,000 expected, Rs 5,000 counted.
    expect(await screen.findByText('Exact')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close & print' }));
    await screen.findByText(/Session D01-Z000003 closed/);
    expect(f.sessions).toEqual(['close {"500000":1} - - 500000']);
  });

  it("gives back the cash taken for a voided bill after a manager's PIN, never the cashier's (W1-23)", async () => {
    const f = fakeDesk({
      voidCash: [
        {
          number: 'C03-S000051',
          voidNumber: 'C03-V000004',
          amount: money(100000),
          createdAt: '2026-11-02T10:10:00.000Z',
        },
      ],
    });
    const MANAGER: RoleGrant[] = [{ ...CASHIER[0]!, permissions: ['pos.void'] }];
    f.counter.grants = (id) => Promise.resolve(id === 'imran' ? MANAGER : CASHIER);
    f.counter.verifyPin = () => Promise.resolve(true);
    show(f.counter);
    const section = within(await screen.findByRole('region', { name: 'Cash taken for voided bills' }));
    expect(section.getByText('C03-S000051')).toBeTruthy();
    expect(section.getByText('voided on C03-V000004')).toBeTruthy();
    await screen.findAllByText('Receive payment');
    fireEvent.click(section.getByRole('button', { name: /Give back .*1,000/ }));
    const approval = within(await screen.findByRole('dialog'));
    // Only who may void is offered, never the session's cashier (W2-22).
    await approval.findByRole('button', { name: /Imran/ });
    expect(approval.queryByRole('button', { name: /^Ali/ })).toBeNull();
    expect(approval.queryByRole('button', { name: /Bilal/ })).toBeNull();
    fireEvent.click(approval.getByRole('button', { name: /Imran/ }));
    fireEvent.change(approval.getByLabelText(/PIN/), { target: { value: '1234' } });
    fireEvent.submit(approval.getByLabelText(/PIN/).closest('form')!);
    await screen.findByText(/given back for C03-S000051 \(D01-M000012\)/);
    expect(f.desk()).toEqual(['give back C03-S000051 approved by imran']);
    expect(f.printed()).toEqual(['cash_out D01-M000012']);
    expect(screen.queryByRole('region', { name: 'Cash taken for voided bills' })).toBeNull();
  });

  it('a short count lists only who may acknowledge it: the manager, not the salesman (W2-22)', async () => {
    const f = fakeDesk();
    const MANAGER: RoleGrant[] = [{ ...CASHIER[0]!, permissions: ['cash.variance.approve'] }];
    const SALESMAN: RoleGrant[] = [{ ...CASHIER[0]!, permissions: ['pos.sale.create'] }];
    f.counter.grants = (id) =>
      Promise.resolve(id === 'bilal' ? MANAGER : id === 'imran' ? SALESMAN : CASHIER);
    show(f.counter);
    await screen.findByText('C03-S000412');
    await screen.findAllByText('Receive payment');
    fireEvent.keyDown(window, { key: 'x', altKey: true });
    fireEvent.change(await screen.findByRole('textbox', { name: /1,000.*×/ }, { timeout: 5000 }), {
      target: { value: '4' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Count done' }));
    expect(await screen.findByText(/Short .*1,000/)).toBeTruthy();
    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByRole('button', { name: /Bilal/ })).toBeTruthy();
    expect(dialog.queryByRole('button', { name: /Imran/ })).toBeNull();
    expect(dialog.queryByRole('button', { name: /^Ali/ })).toBeNull();
  });

  const countShort = async () => {
    await screen.findByText('C03-S000412');
    await screen.findAllByText('Receive payment');
    fireEvent.keyDown(window, { key: 'x', altKey: true });
    fireEvent.change(await screen.findByRole('textbox', { name: /1,000.*×/ }, { timeout: 5000 }), {
      target: { value: '4' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Count done' }));
    expect(await screen.findByText(/Short .*1,000/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Not known' }));
    return within(screen.getByRole('dialog'));
  };

  it('the owner closing their own drawer short acknowledges it with their own PIN (W2-22, D-130)', async () => {
    const f = fakeDesk();
    const OWNER: RoleGrant[] = [{ ...CASHIER[0]!, permissions: ['*'] }];
    f.counter.grants = (id) => Promise.resolve(id === 'ali' ? OWNER : CASHIER);
    f.counter.verifyPin = () => Promise.resolve(true);
    show(f.counter);
    const dialog = await countShort();
    fireEvent.click(await dialog.findByRole('button', { name: /^Ali/ }));
    fireEvent.change(dialog.getByLabelText(/Ali’s PIN/), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close & print' }));
    expect(await screen.findByText('Acknowledged by Ali')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close & print' }));
    await screen.findByText(/closed, variance/);
    expect(f.sessions).toEqual(['close {"100000":4} unknown ali 400000']);
  });

  it("a manager closing their own drawer short isn't offered; another manager is (D-130)", async () => {
    const f = fakeDesk();
    const MANAGER: RoleGrant[] = [
      { ...CASHIER[0]!, permissions: ['cash.session.close', 'cash.variance.approve'] },
    ];
    f.counter.grants = (id) => Promise.resolve(id === 'ali' || id === 'bilal' ? MANAGER : CASHIER);
    show(f.counter);
    const dialog = await countShort();
    expect(await dialog.findByRole('button', { name: /Bilal/ })).toBeTruthy();
    expect(dialog.queryByRole('button', { name: /^Ali/ })).toBeNull();
  });

  it('a short count needs its reason; with nobody here to acknowledge it, Acknowledge later is ticked (W2-22)', async () => {
    const f = fakeDesk();
    show(f.counter);
    await screen.findByText('C03-S000412');
    // Alt+R, Alt+M and Alt+X work once the open session has loaded, which may come after the queue.
    await screen.findAllByText('Receive payment');
    fireEvent.keyDown(window, { key: 'x', altKey: true });
    fireEvent.change(await screen.findByRole('textbox', { name: /1,000.*×/ }, { timeout: 5000 }), {
      target: { value: '4' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Count done' }));
    expect(await screen.findByText(/Short .*1,000/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close & print' }));
    expect(await screen.findByText('Choose why the drawer is short or over.')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Not known' }));
    // Only cashiers on this counter: nobody may acknowledge, so it waits for the back office.
    expect(await screen.findByText(/No one on this counter can acknowledge it/)).toBeTruthy();
    const later = screen.getByRole<HTMLInputElement>('checkbox', { name: /Acknowledge later/ });
    expect(later.checked).toBe(true);
    expect(later.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close & print' }));
    await screen.findByText(/closed, variance/);
    expect(f.sessions).toEqual(['close {"100000":4} unknown - 400000']);
    expect(f.printed()).toEqual(['close D01-Z000003']);
  });
});

describe('Fitters to pay (W2-39 part C, D-149)', { timeout: 15_000 }, () => {
  const FITTERS = [
    {
      partyId: 'f1',
      code: 'F01',
      name: 'Akram',
      owed: money(350000),
      waiting: money(200000),
      payableNow: money(150000),
      jobs: 2,
      paidToday: money(0),
      lastPaidAt: null,
    },
    {
      partyId: 'f2',
      code: 'F02',
      name: 'Rafiq',
      owed: money(0),
      waiting: money(0),
      payableNow: money(0),
      jobs: 1,
      paidToday: money(80000),
      lastPaidAt: '2026-11-02T10:30:00.000Z',
    },
  ];

  it('lists each fitter with his jobs, what can be paid now and what is waiting; Pay fills the cash-out', async () => {
    const f = fakeDesk({ fitters: FITTERS });
    show(f.counter);
    const panel = await screen.findByRole('region', { name: 'Fitters to pay' });
    const akram = within(panel).getByText('Akram').closest('li')!;
    expect(akram.textContent).toMatch(/F01/);
    expect(akram.textContent).toMatch(/2 jobs/);
    expect(akram.textContent).toMatch(/Can be paid Rs\s?1,500/);
    expect(akram.textContent).toMatch(/Rs\s?2,000 waiting/);
    const rafiq = within(panel).getByText('Rafiq').closest('li')!;
    expect(rafiq.textContent).toMatch(/Paid Rs\s?800 at 3:30/);
    expect(within(rafiq).getByRole<HTMLButtonElement>('button', { name: 'Pay Rafiq' }).disabled).toBe(true);

    fireEvent.click(within(panel).getByRole('button', { name: 'Pay Akram' }));
    expect((await screen.findByRole<HTMLInputElement>('radio', { name: 'Fitter payment' })).checked).toBe(
      true,
    );
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Fitter' }).value).toBe('f1');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount (whole rupees)' }).value).toBe(
      '1500',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Pay out & print' }));
    await screen.findByText(/Paid out .*1,500.* · D01-M000001/);
    expect(f.desk()).toEqual(['out fitter_payment 150000 unconfirmed to f1']);
    expect(f.printed()).toEqual(['cash_out D01-M000001']);
  });

  it('hides the panel when no fitter is owed or worked today', async () => {
    show(fakeDesk().counter);
    await screen.findByText('C03-S000412');
    expect(screen.queryByRole('region', { name: 'Fitters to pay' })).toBeNull();
  });

  it('refuses more than the fitter can be paid now, saying what can be (answer 1)', async () => {
    const f = fakeDesk();
    show(f.counter);
    await screen.findAllByText('Receive payment');
    fireEvent.keyDown(window, { key: 'm', altKey: true });
    fireEvent.click(await screen.findByRole('radio', { name: 'Fitter payment' }, { timeout: 5000 }));
    const fitter = screen.getByRole('combobox', { name: 'Fitter' });
    expect(
      within(fitter).getByRole('option', {
        name: /Akram \(F01\) · can be paid Rs\s?1,500 · owed Rs\s?3,500/,
      }),
    ).toBeTruthy();
    fireEvent.change(fitter, { target: { value: 'f1' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount (whole rupees)' }), {
      target: { value: '2000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Pay out & print' }));
    expect(await screen.findByText(/Akram can be paid only Rs\s?1,500 now/)).toBeTruthy();
    expect(f.printed()).toEqual([]);
  });

  // W2-50 (D-159): a bill corrected in the back office, and a fitter who owes the shop.
  describe('corrections (W2-50)', () => {
    const correction = bill('C03-S000412-1', 'imran', 60000, {
      cashReceived: null,
      changeDue: null,
      replaces: 'C03-S000412',
    });
    const view = (number: string, replaces: string, cashDue: number) =>
      ({
        money: { locale: 'en-PK', currency: 'PKR', minorUnits: 2 },
        values: false,
        canTrace: false,
        bill: {
          id: `id-${number}`,
          number,
          kind: 'sale',
          status: 'finalized',
          businessDate: '2026-11-02',
          createdAt: '2026-11-02T12:00:00.000Z',
          device: 'C03',
          priceTier: 'Retail',
          salesman: 'Imran',
          customer: null,
          walkinPhone: null,
          code: null,
          returnOfDate: null,
          noReceiptRef: null,
        },
        sheet: { shopName: 'Delux Autos', headerLines: [], policy: null },
        handover: { status: 'pending', number: null, desk: null, cashier: null, at: null },
        void: null,
        lines: [],
        labour: [],
        totals: { lines: 0, billDiscount: 0, rounding: 0, tax: 0, labour: 0, total: 0 },
        billApprovals: [],
        payments: [],
        cost: null,
        related: { returns: [], returnOf: null, reissueOf: null, approvals: [], journal: null },
        correction: {
          replaces: { id: 'old', number: replaces },
          replacedBy: null,
          reason: 'wrong_qty',
          note: null,
          by: 'Owner',
          at: '2026-11-02T12:00:00.000Z',
          paidBefore: { number: replaces, total: 432000, payments: [] },
          cashDue,
        },
        copies: 0,
      }) as unknown as CounterBillView;

    it('tags the correction under its salesman; Enter collects the difference and prints the corrected bill', async () => {
      const f = fakeDesk({ queue: [correction] });
      f.views['C03-S000412-1'] = view('C03-S000412-1', 'C03-S000412', 60000);
      show(f.counter);
      const group = await screen.findByRole('rowgroup', { name: 'Imran' });
      expect(within(group).getByText('Correction of C03-S000412')).toBeTruthy();
      press('Enter');
      await screen.findByText(/Received .*600 for C03-S000412-1/);
      await waitFor(() => expect(f.printed()).toEqual(['bill C03-S000412-1 corrects C03-S000412 due 60000']));
    });

    it("offline, the difference is still collected; the corrected bill doesn't print and the message says where to", async () => {
      const f = fakeDesk({ queue: [correction] });
      show(f.counter, { offline: true });
      await screen.findByText('Correction of C03-S000412');
      press('Enter');
      expect(await screen.findByText(/print it from the back office/)).toBeTruthy();
      expect(f.printed()).toEqual([]);
    });

    it('a fitter who owes the shop: Owes the shop, and Pays back takes the cash in and prints a receipt', async () => {
      const f = fakeDesk({
        fitters: [
          {
            partyId: 'f2',
            code: 'F02',
            name: 'Rafiq',
            owed: money(-100000),
            waiting: money(0),
            payableNow: money(0),
            jobs: 0,
            paidToday: money(0),
            lastPaidAt: null,
          },
        ],
      });
      f.counter.deskLookups = () =>
        Promise.resolve({
          ...LOOKUPS,
          fittersOwing: [{ partyId: 'f2', code: 'F02', name: 'Rafiq', owes: money(100000) }],
        });
      show(f.counter);
      const panel = await screen.findByRole('region', { name: 'Fitters to pay' });
      const rafiq = within(panel).getByText('Rafiq').closest('li')!;
      expect(rafiq.textContent).toMatch(/Owes the shop Rs\s?1,000/);
      expect(within(rafiq).queryByRole('button', { name: 'Pay Rafiq' })).toBeNull();
      fireEvent.click(within(rafiq).getByRole('button', { name: 'Rafiq pays back' }));
      expect((await screen.findByRole<HTMLInputElement>('radio', { name: 'Fitter pays back' })).checked).toBe(
        true,
      );
      expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Fitter' }).value).toBe('f2');
      expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount (whole rupees)' }).value).toBe(
        '1000',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Take in & print' }));
      await screen.findByText(/Took in .*1,000.* from Rafiq · D01-M000001/);
      expect(f.desk()).toEqual(['out fitter_payback 100000 unconfirmed to f2']);
      expect(f.printed()).toEqual(['cash_out D01-M000001']);
    });

    it('refuses a pay back above what the fitter owes, saying what they owe', async () => {
      const f = fakeDesk();
      f.counter.deskLookups = () =>
        Promise.resolve({
          ...LOOKUPS,
          fittersOwing: [{ partyId: 'f2', code: 'F02', name: 'Rafiq', owes: money(100000) }],
        });
      show(f.counter);
      await screen.findAllByText('Receive payment');
      fireEvent.keyDown(window, { key: 'm', altKey: true });
      fireEvent.click(await screen.findByRole('radio', { name: 'Fitter pays back' }, { timeout: 5000 }));
      const fitter = screen.getByRole('combobox', { name: 'Fitter' });
      expect(
        within(fitter).getByRole('option', { name: /Rafiq \(F02\) · owes the shop Rs\s?1,000/ }),
      ).toBeTruthy();
      fireEvent.change(fitter, { target: { value: 'f2' } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Amount (whole rupees)' }), {
        target: { value: '1500' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Take in & print' }));
      expect(await screen.findByText(/Rafiq owes the shop only Rs\s?1,000/)).toBeTruthy();
      expect(f.printed()).toEqual([]);
    });

    it('offers no pay back while no fitter owes the shop', async () => {
      show(fakeDesk().counter);
      await screen.findAllByText('Receive payment');
      fireEvent.keyDown(window, { key: 'm', altKey: true });
      await screen.findByRole('radio', { name: 'Fitter payment' }, { timeout: 5000 });
      expect(screen.queryByRole('radio', { name: 'Fitter pays back' })).toBeNull();
    });
  });
});
