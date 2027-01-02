import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';

import type { CounterBillView } from '@erp/contracts';
import {
  DomainError,
  money,
  qty,
  type AnySaleDocument,
  type FitterToPay,
  type CashHandoverDocument,
  type CashMovementDocument,
  type CashSessionDocument,
  type CustomerCollectionDocument,
  type QueueEntry,
  type RoleGrant,
} from '@erp/domain';

import type { CounterCustomer } from '../db/customers';
import type { DeskBill, DeskFitterDay, DeskLookups, DeskState, HandoverRequest } from '../db/desk';
import type { FindBillDetail, FindBillRow } from '../db/find-bill';
import type { HeldBill } from '../db/held';
import { i18n } from '../i18n';
import en from '../locales/en.json';
import type { StaffUser } from '../unlock/unlock';
import { CashDeskScreen, type CashDeskCounter } from './CashDeskScreen';

// The Cash desk screen (W1-10, W2-66, cash desk spec, CSH-01…CSH-04) over a fake desk: the list of waiting bills, the
// one amount beside it, Enter, the box for the cash received, a scan, the last digits, the session, and offline.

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
      requiresReference: false,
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

/** A bill as Find bill reads it: the desk's own (`D01-`) whole, another counter's as pulled. */
const found = (number: string, over: Partial<FindBillRow> = {}): FindBillRow => ({
  id: `id-${number}`,
  number,
  counter: number.split('-')[0]!,
  kind: 'sale',
  businessDate: '2026-11-02',
  createdAt: '2026-11-02T10:15:30.000Z',
  customer: null,
  walkinPhone: null,
  lines: 1,
  paidBy: 'cash',
  total: money(432000),
  status: 'finalized',
  replaces: null,
  ...over,
});
const LINE = {
  lineNo: 1,
  itemId: 'i-pads',
  qty: qty(1000),
  unitPrice: money(432000),
  lineTotal: money(432000),
};
const detailOf = (r: FindBillRow): FindBillDetail => ({
  row: r,
  document:
    r.counter !== 'D01'
      ? null
      : ({
          id: r.id,
          number: r.number,
          kind: 'sale',
          createdAt: r.createdAt,
          sellerId: 'imran',
          customerId: null,
          walkinPhone: null,
          lines: [{ ...LINE, listPrice: money(432000), lineDiscount: 0, billShare: 0 }],
          labour: [],
          payments: [
            { method: 'cash', amount: r.total, reference: null, changeDue: money(0), cashReceived: r.total },
          ],
          amounts: { rounding: money(0), total: r.total, billDiscount: money(0) },
        } as unknown as AnySaleDocument),
  voided: null,
  summary:
    r.counter === 'D01'
      ? null
      : {
          ...r,
          status: 'finalized',
          customerId: null,
          returnOf: null,
          lines: [LINE],
          labour: [],
          payments: [{ method: 'cash', amount: r.total }],
        },
  customer: null,
  since: [],
  returns: [],
  copiesHere: 0,
  items: { 'i-pads': { code: 'BRPD001', name: 'BRAKE PADS', unit: 'PCS', oem: null, rack: null } },
});

function fakeDesk(state: Partial<DeskState> = {}, bills: FindBillRow[] = []) {
  const copies: string[] = [];
  const calls: Omit<HandoverRequest, 'id' | 'createdAtMs' | 'clientVersion'>[] = [];
  const sessions: string[] = [];
  const deskCalls: string[] = [];
  /** The next pull brings this. */
  const change = (next: Partial<DeskState>) => (desk = { ...desk, ...next });
  const prints: string[] = [];
  /** The server's whole bills, by number (W2-50: a corrected bill prints from it). */
  const views: Record<string, CounterBillView> = {};
  const rows = () => [...desk.queue.map((b) => found(b.number, { total: b.cashDue })), ...bills];
  let desk: DeskState = {
    session: SESSION,
    queue: [
      bill('C03-S000412', 'imran', 432000),
      bill('C03-S000415', 'imran', -45000, { cashReceived: null }),
    ],
    local: [],
    voidCash: [],
    fitters: [],
    fitterDays: {},
    ...state,
  };
  const counter: CashDeskCounter = {
    deskState: () => Promise.resolve(desk),
    heldBills: () => Promise.resolve([]),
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
    // W2-66 part C: every waiting bill can be read, and `bills` adds more to Find bill's list.
    findBillList: ({ text }) => {
      const found = rows().filter((r) => r.number.includes(text.trim()));
      return Promise.resolve({ today: '2026-11-02', ids: found.map((r) => r.id), rows: found });
    },
    findBillRows: (ids) => Promise.resolve(rows().filter((r) => ids.includes(r.id))),
    findBillDetail: (id) => {
      const r = rows().find((x) => x.id === id);
      return Promise.resolve(r === undefined || r.number === 'C03-S000999' ? null : detailOf(r));
    },
    deskBill: (number) => {
      const queued = desk.queue.find((b) => b.number === number);
      const here = desk.local.find((h) => h.billNumber === number);
      if (!queued && !here) return Promise.resolve(null);
      return Promise.resolve({
        kind: (queued?.cashDue ?? 1) < 0 ? 'payout' : 'in',
        here: here
          ? {
              number: here.number,
              at: here.at,
              cashierId: here.cashierId,
              cashReceived: null,
              changeGiven: null,
              correctedFrom: null,
            }
          : null,
        done: here !== undefined,
        voided: false,
        back: null,
        cashReceived: queued?.cashReceived ?? null,
        changeDue: queued?.changeDue ?? null,
      } satisfies DeskBill);
    },
    billItem: () => Promise.resolve(null),
    voidOf: () => Promise.resolve(null),
    recordReprint: (r) => {
      copies.push(`${r.number} by ${r.userId}`);
      return Promise.resolve({ ...r, id: 'r1', pushedAt: null });
    },
    fitters: () => Promise.resolve([]),
    status: () =>
      Promise.resolve({
        outboxCount: 0,
        lastSyncAt: '2026-11-02T10:20:00.000Z',
        lastContactAt: null,
        attention: 0,
      }),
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
  return { counter, calls, sessions, views, copies, change, desk: () => deskCalls, printed: () => prints };
}

const deskWith = (
  counter: CashDeskCounter,
  over: { user?: StaffUser; offline?: boolean; syncTick?: number } = {},
) => (
  <I18nextProvider i18n={i18n}>
    <CashDeskScreen
      counter={counter}
      money={{ locale: 'en-PK', currency: 'PKR', minorUnits: 2 }}
      user={over.user ?? ALI}
      staff={[ALI, IMRAN, BILAL]}
      branchId="b"
      shopName="Delux Autos"
      deviceCode="D01"
      timeZone="Asia/Karachi"
      offline={over.offline ?? false}
      offlineSince={over.offline ? new Date('2026-11-02T09:05:00.000Z') : null}
      syncTick={over.syncTick ?? 0}
      onSaved={() => {}}
      onSell={() => {}}
      onLock={() => {}}
    />
  </I18nextProvider>
);
const show = (counter: CashDeskCounter, over: { user?: StaffUser; offline?: boolean } = {}) =>
  render(deskWith(counter, over));

const plain = (el: Element | null | undefined) =>
  (el?.textContent ?? '').replaceAll(String.fromCharCode(160), ' ');
const scanField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Scan a bill' });
const press = (key: string) => fireEvent.keyDown(scanField(), { key });
const typeScan = (text: string) => {
  fireEvent.change(scanField(), { target: { value: text } });
  press('Enter');
};
/** The list on the left, and the bill at hand on the right. */
const listed = (text: string | RegExp) =>
  within(screen.getByRole('region', { name: 'Waiting for the cash desk' })).findByText(text);
const picked = () => plain(screen.queryByRole('option', { selected: true }));
const hand = () => screen.getByRole('region', { name: 'The bill at hand' });
const cashBox = () => within(hand()).getByRole<HTMLInputElement>('textbox', { name: 'Cash received' });

afterEach(() => cleanup());

describe('the cash desk screen', () => {
  it('lists the bills in one box per salesman: to receive first, then the refund with a tag and a minus', async () => {
    const f = fakeDesk({
      queue: [
        bill('C03-S000415', 'imran', -45000, { cashReceived: null, createdAt: '2026-11-02T09:00:00.000Z' }),
        bill('C03-S000412', 'imran', 432000),
        bill('C03-S000413', 'imran', 100000),
      ],
    });
    show(f.counter);
    await listed('C03-S000412');
    const box = screen.getByRole('group', { name: 'Imran' });
    expect(plain(box)).toContain('To receive Rs 5,320');
    const rows = within(box).getAllByRole('option').map(plain);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/^C03-S000412.*Rs 4,320$/);
    expect(rows[2]).toMatch(/^C03-S000415Refund-Rs 450$|^C03-S000415Refund−Rs 450$/);
  });

  it('shows one amount: what to receive, the cash received and the change', async () => {
    show(fakeDesk().counter);
    await listed('C03-S000412');
    expect(plain(hand())).toMatch(/C03-S000412Imran · /);
    expect(plain(hand())).toContain('To receiveRs 4,320');
    expect(plain(hand())).toContain('Cash receivedRs 5,000');
    expect(plain(hand())).toContain('Change to giveRs 680');
    // A refund has only its amount.
    press('ArrowDown');
    expect(picked()).toContain('C03-S000415');
    expect(plain(hand())).toContain('Refund to pay outRs 450');
    expect(plain(hand())).not.toContain('Cash received');
    expect(within(hand()).getByRole('button', { name: /Pay out cash/ })).toBeTruthy();
  });

  it('confirms the selected bill with Enter, as the salesman entered it', async () => {
    const f = fakeDesk();
    show(f.counter);
    await listed('C03-S000412');
    press('Enter');
    await screen.findByText(/Received .*4,320 for C03-S000412 · change .*680/);
    expect(f.calls).toEqual([
      { userId: 'ali', billNumber: 'C03-S000412', cashReceived: null, code: null, method: 'queue' },
    ]);
    // The next one is at hand.
    await waitFor(() => expect(picked()).toContain('C03-S000415'));
    expect(screen.queryByText('C03-S000412')).toBeNull();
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
    const { rerender } = render(deskWith(counter, { syncTick: 0 }));
    fireEvent.click(await listed('C03-S000416'));
    queue = [bill('C01-S000100', 'ali', 517500), ...queue];
    rerender(deskWith(counter, { syncTick: 1 }));
    await listed('C01-S000100');
    expect(picked()).toContain('C03-S000416');
    press('Enter');
    await waitFor(() => expect(f.calls[0]).toMatchObject({ billNumber: 'C03-S000416', method: 'queue' }));
  });

  describe('the cash received', () => {
    it('E opens its box in place; Enter receives with the new figure', async () => {
      const f = fakeDesk();
      show(f.counter);
      await listed('C03-S000412');
      press('e');
      expect(cashBox().value).toBe('5,000');
      expect(document.activeElement).toBe(cashBox());
      expect(screen.queryByRole('dialog')).toBeNull();
      fireEvent.change(cashBox(), { target: { value: '10000' } });
      expect(plain(hand())).toContain('Change to giveRs 5,680');
      fireEvent.keyDown(cashBox(), { key: 'Enter' });
      await waitFor(() => expect(f.calls[0]).toMatchObject({ cashReceived: 1000000, method: 'queue' }));
    });

    it('Esc puts the salesman’s figure back', async () => {
      const f = fakeDesk();
      show(f.counter);
      await listed('C03-S000412');
      press('e');
      fireEvent.change(cashBox(), { target: { value: '10000' } });
      fireEvent.keyDown(cashBox(), { key: 'Escape' });
      expect(plain(hand())).toContain('Cash receivedRs 5,000');
      expect(document.activeElement).toBe(scanField());
      press('Enter');
      await waitFor(() => expect(f.calls[0]).toMatchObject({ cashReceived: null }));
    });

    it('a short amount is refused in the box', async () => {
      const f = fakeDesk();
      show(f.counter);
      await listed('C03-S000412');
      press('e');
      fireEvent.change(cashBox(), { target: { value: '4000' } });
      expect(plain(hand())).toContain('Short byRs 320');
      fireEvent.keyDown(cashBox(), { key: 'Enter' });
      expect(await screen.findByText(/less than the amount due/)).toBeTruthy();
      expect(cashBox().getAttribute('aria-invalid')).toBe('true');
      expect(f.calls).toEqual([]);
    });

    it('a quick amount fills it, and the next Enter receives', async () => {
      const f = fakeDesk();
      show(f.counter);
      await listed('C03-S000412');
      fireEvent.click(within(hand()).getByRole('button', { name: /Edit/ }));
      const quick = within(within(hand()).getByRole('group', { name: 'Quick amounts' }));
      expect(quick.getAllByRole('button').map((b) => b.textContent)).toEqual([
        'Exact',
        '4,500',
        '5,000',
        '10,000',
      ]);
      fireEvent.click(quick.getByRole('button', { name: 'Exact' }));
      expect(document.activeElement).toBe(scanField());
      expect(plain(hand())).toContain('Cash receivedRs 4,320');
      press('Enter');
      await waitFor(() => expect(f.calls[0]).toMatchObject({ cashReceived: 432000 }));
    });

    it('a scan while the box is open goes to the scan box, and the figure stays the salesman’s', async () => {
      const f = fakeDesk();
      show(f.counter);
      await listed('C03-S000412');
      press('e');
      fireEvent.keyDown(cashBox(), { key: 'C' });
      expect(document.activeElement).toBe(scanField());
      expect(scanField().value).toBe('C');
      expect(plain(hand())).toContain('Cash receivedRs 5,000');
    });

    it('goes with the bill: another bill starts with its own figure', async () => {
      const f = fakeDesk({
        queue: [bill('C03-S000412', 'imran', 432000), bill('C03-S000413', 'imran', 100000)],
      });
      show(f.counter);
      await listed('C03-S000412');
      press('e');
      fireEvent.change(cashBox(), { target: { value: '10000' } });
      fireEvent.click(await listed('C03-S000413'));
      expect(plain(hand())).toContain('Cash receivedRs 5,000');
      press('Enter');
      await waitFor(() =>
        expect(f.calls[0]).toMatchObject({ billNumber: 'C03-S000413', cashReceived: null }),
      );
    });

    it('a refund has no box to open', async () => {
      show(fakeDesk().counter);
      await listed('C03-S000412');
      press('ArrowDown');
      press('e');
      expect(within(hand()).queryByRole('textbox')).toBeNull();
    });
  });

  describe('the last digits', () => {
    const queue = [
      bill('C03-S000412', 'imran', 432000),
      bill('C03-S000413', 'imran', 100000),
      bill('C01-S000512', 'ali', 90000),
    ];

    it('filter the list; Enter only selects, a second Enter takes the cash', async () => {
      const f = fakeDesk({ queue });
      show(f.counter);
      await listed('C03-S000412');
      fireEvent.change(scanField(), { target: { value: '413' } });
      expect(screen.getAllByRole('option').map(plain)).toEqual([expect.stringContaining('C03-S000413')]);
      expect(plain(hand())).toContain('To receiveRs 1,000');
      press('Enter');
      expect(f.calls).toEqual([]);
      expect(scanField().value).toBe('');
      expect(screen.getAllByRole('option')).toHaveLength(3);
      expect(picked()).toContain('C03-S000413');
      press('Enter');
      await waitFor(() => expect(f.calls[0]).toMatchObject({ billNumber: 'C03-S000413', method: 'queue' }));
    });

    it('the arrows go through what is left of the list', async () => {
      show(fakeDesk({ queue }).counter);
      await listed('C03-S000412');
      fireEvent.change(scanField(), { target: { value: '12' } });
      expect(picked()).toContain('C01-S000512');
      press('ArrowDown');
      expect(picked()).toContain('C03-S000412');
      press('Enter');
      expect(picked()).toContain('C03-S000412');
      expect(screen.getAllByRole('option')).toHaveLength(3);
    });

    it('that no bill ends in: says so, and Enter takes nothing', async () => {
      const f = fakeDesk({ queue });
      show(f.counter);
      await listed('C03-S000412');
      fireEvent.change(scanField(), { target: { value: '999' } });
      expect(await listed('No waiting bill ends in 999')).toBeTruthy();
      expect(plain(hand())).toContain('No such bill waiting');
      press('Enter');
      expect(await screen.findByRole('alert')).toBeTruthy();
      expect(f.calls).toEqual([]);
      expect(scanField().value).toBe('');
      expect(screen.getAllByRole('option')).toHaveLength(3);
    });

    it('Esc gives the whole list back', async () => {
      show(fakeDesk({ queue }).counter);
      await listed('C03-S000412');
      fireEvent.change(scanField(), { target: { value: '413' } });
      press('Escape');
      expect(scanField().value).toBe('');
      expect(screen.getAllByRole('option')).toHaveLength(3);
    });

    it('a number that is typed never says e or v is a key', async () => {
      show(fakeDesk({ queue }).counter);
      await listed('C03-S000412');
      fireEvent.change(scanField(), { target: { value: '41' } });
      press('e');
      expect(within(hand()).queryByRole('textbox')).toBeNull();
    });
  });

  it('a scan of a queued bill selects it; Enter then records it as scanned', async () => {
    const f = fakeDesk();
    show(f.counter);
    await listed('C03-S000412');
    press('ArrowDown');
    typeScan('C03-S000412 4320');
    expect(f.calls).toEqual([]);
    press('Enter');
    await waitFor(() => expect(f.calls[0]).toMatchObject({ billNumber: 'C03-S000412', method: 'scan' }));
  });

  describe('a scan of a bill that isn’t in the list (owner answer 2 to W1-10)', () => {
    it('shows it on the right; Enter records it from the code', async () => {
      const f = fakeDesk();
      show(f.counter);
      await listed('C03-S000412');
      typeScan('C04-S000077 1250');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(plain(hand())).toContain('C04-S000077');
      expect(plain(hand())).toContain('To receiveRs 1,250');
      expect(plain(hand())).toContain('isn’t in the list yet');
      expect(picked()).toBe('');
      expect(f.calls).toEqual([]);
      press('Enter');
      await waitFor(() =>
        expect(f.calls[0]).toEqual({
          userId: 'ali',
          billNumber: 'C04-S000077',
          cashReceived: null,
          code: { cashDue: 125000 },
          method: 'scan',
        }),
      );
      await waitFor(() => expect(picked()).toContain('C03-S000412'));
    });

    it('its cash can be typed too', async () => {
      const f = fakeDesk();
      show(f.counter);
      await listed('C03-S000412');
      typeScan('C04-S000077 1250');
      press('e');
      expect(cashBox().value).toBe('1,250');
      fireEvent.change(cashBox(), { target: { value: '2000' } });
      fireEvent.keyDown(cashBox(), { key: 'Enter' });
      await waitFor(() =>
        expect(f.calls[0]).toMatchObject({ billNumber: 'C04-S000077', cashReceived: 200000 }),
      );
    });

    it('Esc drops it, and Enter is on the list again', async () => {
      const f = fakeDesk();
      show(f.counter);
      await listed('C03-S000412');
      typeScan('C04-S000077 -300');
      expect(plain(hand())).toContain('Refund to pay outRs 300');
      press('Escape');
      expect(plain(hand())).not.toContain('C04-S000077');
      press('Enter');
      await waitFor(() => expect(f.calls[0]).toMatchObject({ billNumber: 'C03-S000412', method: 'queue' }));
    });

    it('is picked in the list when it arrives meanwhile, still as scanned', async () => {
      const f = fakeDesk();
      let queue = [bill('C03-S000412', 'imran', 432000)];
      const counter: CashDeskCounter = {
        ...f.counter,
        deskState: async () => ({ ...(await f.counter.deskState()), queue }),
      };
      const { rerender } = render(deskWith(counter, { syncTick: 0 }));
      await listed('C03-S000412');
      typeScan('C04-S000077 1250');
      queue = [...queue, bill('C04-S000077', 'imran', 125000)];
      rerender(deskWith(counter, { syncTick: 1 }));
      await waitFor(() => expect(picked()).toContain('C04-S000077'));
      expect(plain(hand())).not.toContain('isn’t in the list yet');
      press('Enter');
      await waitFor(() =>
        expect(f.calls[0]).toMatchObject({ billNumber: 'C04-S000077', code: null, method: 'scan' }),
      );
    });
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
    await listed('C03-S000412');
    typeScan('C04-S000077 1250');
    expect(await screen.findByText(/Already handed over: D01-H000009 by Ali/)).toBeTruthy();
    expect(f.calls).toEqual([]);
  });

  it('refuses something that is not a bill code', async () => {
    show(fakeDesk().counter);
    await listed('C03-S000412');
    typeScan('ABEA001');
    expect(await screen.findByText('That isn’t a bill code: ABEA001')).toBeTruthy();
  });

  it('a pick list is a held bill, not a finished one: nothing is taken on it (W2-72)', async () => {
    const f = fakeDesk();
    show(f.counter);
    await listed('C03-S000412');
    typeScan('C03-P000128');
    expect(await screen.findByText(en.desk.heldBill)).toBeTruthy();
    // Nor by an Enter pressed after it: that is the first waiting bill's own.
    expect(plain(hand())).not.toContain('C03-P000128');
    expect(f.calls).toEqual([]);
  });

  it("shows another cashier's session, and a confirm is refused", async () => {
    const f = fakeDesk();
    f.counter.confirmHandover = () => Promise.reject(new DomainError('not_session_cashier', 'not theirs'));
    show(f.counter, { user: BILAL });
    expect(await screen.findByText('Ali’s session is open')).toBeTruthy();
    expect(within(hand()).queryByRole('button', { name: /Receive cash/ })).toBeNull();
    // Whoever may close a session counts it from here too.
    expect(within(hand()).getByRole('button', { name: /Count and close/ })).toBeTruthy();
    press('Enter');
    expect(await screen.findByText(/Only the cashier of the open session takes cash/)).toBeTruthy();
  });

  it('opens a session with its float (Alt+O) and counts it to close (Alt+X)', async () => {
    const f = fakeDesk({ session: null });
    show(f.counter);
    await listed('C03-S000412');
    expect(plain(hand())).toContain('No session open');
    fireEvent.click(within(hand()).getByRole('button', { name: /Open session/ }));
    const field = await screen.findByRole('textbox', { name: 'Cash in the drawer now' });
    fireEvent.change(field, { target: { value: '5000' } });
    fireEvent.submit(field.closest('form')!);
    await screen.findByText(/Session D01-Z000002 opened/);
    expect(f.sessions).toEqual(['open 500000']);

    fireEvent.keyDown(window, { key: 'x', altKey: true });
    fireEvent.change(await screen.findByRole('textbox', { name: /5,000.*×/ }), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Close and print' }));
    await screen.findByText(/Session D01-Z000003 closed/);
    expect(f.sessions).toEqual(['open 500000', 'close {"500000":1} - - 500000']);
  });

  it("Alt+O opens the dialog at once, before the person's roles have loaded (CI caught it)", async () => {
    const f = fakeDesk({ session: null });
    f.counter.grants = () => new Promise(() => {});
    show(f.counter);
    await listed('C03-S000412');
    fireEvent.keyDown(window, { key: 'o', altKey: true });
    expect(await screen.findByRole('textbox', { name: 'Cash in the drawer now' })).toBeTruthy();
  });

  it('the float starts as what stayed at the last close, and says so', async () => {
    const f = fakeDesk({ session: { ...SESSION, status: 'closed', leftInDrawer: money(350000) } });
    show(f.counter);
    await listed('C03-S000412');
    fireEvent.keyDown(window, { key: 'o', altKey: true });
    const field = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Cash in the drawer now' });
    expect(field.value).toBe('3,500');
    expect(plain(screen.getByRole('dialog'))).toContain('Rs 3,500 stayed at the last close.');
    fireEvent.change(field, { target: { value: '-5' } });
    fireEvent.submit(field.closest('form')!);
    expect(within(screen.getByRole('dialog')).getByRole('alert')).toBeTruthy();
    expect(f.sessions).toEqual([]);
    fireEvent.change(field, { target: { value: '3500' } });
    fireEvent.submit(field.closest('form')!);
    await waitFor(() => expect(f.sessions).toEqual(['open 350000']));
  });

  it.each([
    ['t', SESSION, 'Today’s cash'],
    ['x', SESSION, /Count/],
    ['o', null, /Open/],
  ])(
    'Alt+%s pressed before the desk has read its session opens once it has (CI caught it)',
    async (key, session, name) => {
      const f = fakeDesk({ session });
      const read = f.counter.deskState;
      let answer = () => {};
      const ready = new Promise<void>((resolve) => (answer = resolve));
      f.counter.deskState = () => ready.then(read);
      show(f.counter);
      fireEvent.keyDown(window, { key, altKey: true });
      // Nothing is known yet: it neither opens nor says that no session is open.
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      answer();
      expect(await screen.findByRole('dialog', { name })).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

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
      await listed('C03-S000529');
      for (let i = 0; i < 29; i++) press('ArrowDown');
      await waitFor(() => expect(scrolled.at(-1)).toContain('C03-S000529'));
    } finally {
      if (saved) Object.defineProperty(Element.prototype, 'scrollIntoView', saved);
      else delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('nothing waiting: an icon and one line on each side', async () => {
    show(fakeDesk({ queue: [] }).counter);
    expect(await listed('Nothing waiting')).toBeTruthy();
    expect(plain(hand())).toContain('All cash is in');
  });

  it('offline, says that new bills don’t show and to scan each one', async () => {
    show(fakeDesk().counter, { offline: true });
    expect(await screen.findByText(/Offline since .* New bills don’t show here: scan each one/)).toBeTruthy();
  });

  it('a key pressed while nothing has the keys goes to the scan box', async () => {
    show(fakeDesk().counter);
    await listed('C03-S000412');
    scanField().blur();
    fireEvent.keyDown(document.body, { key: 'C' });
    expect(document.activeElement).toBe(scanField());
  });
});

// W2-68 (D-176): the fitters in the bills' place, on a tab of their own.
describe('the Fitters tab', { timeout: 15_000 }, () => {
  const fitter = (partyId: string, name: string, over: Partial<FitterToPay> = {}): FitterToPay => ({
    partyId,
    code: partyId.toUpperCase(),
    name,
    owed: money(0),
    waiting: money(0),
    payableNow: money(0),
    jobs: 0,
    paidToday: money(0),
    lastPaidAt: null,
    ...over,
  });
  const job = (number: string, amount: number, over: Partial<DeskFitterDay['lines'][number]> = {}) => ({
    documentId: `id-${number}`,
    kind: 'job' as const,
    amount: money(amount),
    waiting: false,
    number,
    at: '2026-11-02T05:48:00.000Z',
    ...over,
  });
  const day = (over: Partial<DeskFitterDay> = {}): DeskFitterDay => ({
    lines: [],
    fromBefore: money(0),
    paidToday: money(0),
    paidBack: money(0),
    ...over,
  });
  // The mockup's day.
  const FITTERS: Pick<DeskState, 'fitters' | 'fitterDays'> = {
    fitters: [
      fitter('f1', 'Naveed', { owed: money(70000), waiting: money(70000), jobs: 1 }),
      fitter('f2', 'Rashid', {
        owed: money(295000),
        waiting: money(145000),
        payableNow: money(150000),
        jobs: 3,
      }),
      fitter('f3', 'Imran', {
        owed: money(80000),
        payableNow: money(80000),
        jobs: 2,
        paidToday: money(100000),
        lastPaidAt: '2026-11-02T08:40:00.000Z',
      }),
      fitter('f4', 'Salman', { owed: money(-30000) }),
      fitter('f5', 'Yousuf', { jobs: 1, paidToday: money(50000), lastPaidAt: '2026-11-02T08:50:00.000Z' }),
    ],
    fitterDays: {
      f1: day({ lines: [job('C01-S000388', 70000, { waiting: true })] }),
      f2: day({
        lines: [
          job('C01-S000380', 70000),
          job('C03-S000284', 80000),
          job('C02-S000413', 145000, { waiting: true }),
        ],
      }),
      f3: day({
        lines: [job('C02-S000403', 100000), job('C03-S000288', 60000)],
        fromBefore: money(20000),
        paidToday: money(100000),
      }),
      f4: day({ fromBefore: money(-30000) }),
      f5: day({ lines: [job('C02-S000401', 50000)], paidToday: money(50000) }),
    },
  };
  const tab = (name: 'Bills' | 'Fitters') => screen.getByRole('tab', { name: new RegExp(`^${name}`) });
  const on = () => plain(screen.getByRole('tab', { selected: true }));
  const right = () => screen.getByRole('region', { name: 'The fitter at hand' });
  const open = async (state: Partial<DeskState> = {}, over: { user?: StaffUser } = {}) => {
    const f = fakeDesk({ ...FITTERS, ...state });
    const view = render(deskWith(f.counter, over));
    await screen.findByRole('tab', { name: /^Fitters/ });
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeNull());
    return {
      ...f,
      pull: (next: Partial<DeskState>) => {
        f.change(next);
        view.rerender(deskWith(f.counter, { ...over, syncTick: 1 }));
      },
    };
  };
  const popup = async () => within(await screen.findByRole('dialog', {}, { timeout: 5000 }));
  const amount = (d: Awaited<ReturnType<typeof popup>>) =>
    d.getByRole<HTMLInputElement>('textbox', { name: 'Amount' });

  it('two tabs, each with its number: the bills that wait, the fitters who can be paid; none on Cash out', async () => {
    await open();
    expect(on()).toMatch(/^Bills2B$/);
    expect(plain(tab('Fitters'))).toBe('Fitters2F');
    expect(screen.getByLabelText('2 fitters to pay')).toBeTruthy();
    expect(plain(screen.getByRole('button', { name: /^Cash out/ }))).toBe('Cash out Alt+M');
  });

  it('no number where there is nobody to pay', async () => {
    await open({ fitters: [FITTERS.fitters[0]!] });
    expect(plain(tab('Fitters'))).toBe('FittersF');
  });

  it('F brings the fitters in their groups, B, Esc and a click the bills; the scan box keeps the keys', async () => {
    await open();
    press('f');
    expect(on()).toContain('Fitters');
    const list = screen.getByRole('listbox', { name: 'Fitters' });
    expect(within(list).getAllByRole('group').map(plain)).toEqual([
      'To payRs 2,300Rashid3 jobs-Rs 1,500Imran2 jobs-Rs 800',
      'Owes the shopSalmanRs 300',
      'Waiting for the bill’s cashNaveed1 jobRs 700',
      'Nothing to payYousuf1 jobRs 0',
    ]);
    press('b');
    expect(on()).toContain('Bills');
    expect(picked()).toContain('C03-S000412');
    fireEvent.click(tab('Fitters'));
    expect(on()).toContain('Fitters');
    press('Escape');
    expect(on()).toContain('Bills');
    fireEvent.click(tab('Fitters'));
    fireEvent.click(tab('Bills'));
    expect(on()).toContain('Bills');
    expect(document.activeElement).toBe(scanField());
  });

  it('shows one amount and the jobs behind it, with the one whose bill isn’t paid yet', async () => {
    await open();
    press('F');
    expect(picked()).toContain('Rashid');
    expect(within(right()).getByRole('heading', { name: 'Rashid' })).toBeTruthy();
    expect(plain(within(right()).getByTestId('desk-amount'))).toBe('Rs 1,500');
    const all = plain(right());
    expect(all).toContain('3 jobs today');
    expect(all).toContain('To pay out');
    expect(all).toMatch(/Today’s jobsRs 2,950C01-S000380.*Rs 700C03-S000284.*Rs 800C02-S000413/);
    expect(all).toMatch(/C02-S000413.*Bill not paid yetRs 1,450/);
    expect(all).toContain('Rs 1,450 more can be paid once the bill’s cash is in.');
    expect(all).not.toContain('From before');
    expect(all).not.toContain('Paid today');
  });

  it('what is left from before and what was paid close the gap between the jobs and the amount', async () => {
    await open();
    press('f');
    press('ArrowDown');
    const all = plain(right());
    expect(all).toMatch(/Imran.*2 jobs today · paid Rs 1,000 at .*1:40\s?pm/i);
    expect(plain(within(right()).getByTestId('desk-amount'))).toBe('Rs 800');
    expect(all).toMatch(/Today’s jobsRs 1,600.*From beforeRs 200Paid today-Rs 1,000/);
  });

  it('who owes the shop, who waits, who has nothing: one word for it, and a button only for the first', async () => {
    const f = await open();
    press('f');
    press('ArrowDown');
    press('ArrowDown');
    expect(plain(right())).toContain('Owes the shopRs 300');
    expect(within(right()).getByRole('button', { name: /^Take cash/ })).toBeTruthy();
    press('ArrowDown');
    expect(plain(right())).toMatch(/Naveed.*To pay out nowRs 0/);
    expect(plain(right())).toContain('Rs 700 can be paid once the bill’s cash is in.');
    expect(within(right()).queryByRole('button')).toBeNull();
    press('ArrowDown');
    expect(plain(right())).toMatch(/Yousuf.*To pay out nowRs 0/);
    press('Enter');
    press('ArrowDown');
    expect(picked()).toContain('Yousuf');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(f.desk()).toEqual([]);
  });

  it('nobody to pay: one line on each side', async () => {
    const f = fakeDesk({ fitters: [] });
    show(f.counter);
    await listed('C03-S000412');
    press('f');
    expect(screen.getAllByText('No fitter to pay')).toHaveLength(2);
    press('Enter');
    expect(f.calls).toEqual([]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a bill’s digits bring the bills back, with that bill', async () => {
    const f = await open();
    press('f');
    fireEvent.change(scanField(), { target: { value: '415' } });
    expect(on()).toContain('Bills');
    expect(picked()).toContain('C03-S000415');
    expect(f.calls).toEqual([]);
  });

  it('a scan does too, also of a bill that isn’t in the list', async () => {
    const f = await open();
    press('f');
    typeScan('C03-S000415 -450');
    expect(on()).toContain('Bills');
    expect(picked()).toContain('C03-S000415');
    press('f');
    typeScan('C04-S000077 1250');
    expect(on()).toContain('Bills');
    expect(plain(hand())).toContain('C04-S000077');
    expect(f.calls).toEqual([]);
  });

  it('Enter pays nothing by itself: it opens Cash out filled in, and Enter there pays', async () => {
    const f = await open();
    press('f');
    press('Enter');
    const d = await popup();
    expect(f.desk()).toEqual([]);
    expect(d.getByRole<HTMLSelectElement>('combobox', { name: 'What for' }).value).toBe('fitter_payment');
    expect(d.getByRole<HTMLSelectElement>('combobox', { name: 'Fitter' }).value).toBe('f2');
    expect(amount(d).value).toBe('1,500');
    fireEvent.submit(amount(d).closest('form')!);
    await screen.findByText(/Paid out Rs\s?1,500/);
    expect(f.desk()).toEqual(['out fitter_payment 150000 unconfirmed to f2']);
    // The desk stays on the fitters.
    expect(on()).toContain('Fitters');
    expect(document.activeElement).toBe(scanField());
  });

  it('Enter held down opens it once and nothing more', async () => {
    const f = await open();
    press('f');
    fireEvent.keyDown(scanField(), { key: 'Enter', repeat: true });
    await Promise.resolve();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(f.desk()).toEqual([]);
  });

  it('its button does the same; Esc comes back to the same fitter with nothing paid', async () => {
    const f = await open();
    press('f');
    press('ArrowDown');
    fireEvent.click(within(right()).getByRole('button', { name: /^Pay fitter/ }));
    const d = await popup();
    expect(amount(d).value).toBe('800');
    fireEvent.keyDown(amount(d), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(on()).toContain('Fitters');
    expect(picked()).toContain('Imran');
    expect(f.desk()).toEqual([]);
  });

  it('Take cash takes back what a fitter owes the shop', async () => {
    const f = await open();
    press('f');
    fireEvent.click(screen.getByRole('option', { name: /Salman/ }));
    press('Enter');
    const d = await popup();
    expect(d.getByRole('button', { name: /Take in and print/ })).toBeTruthy();
    fireEvent.submit(amount(d).closest('form')!);
    await screen.findByText(/Took in Rs\s?300/);
    expect(f.desk()).toEqual(['out fitter_payback 30000 unconfirmed to f4']);
  });

  it('stays on the fitter the cashier chose when a pull moves them to another group', async () => {
    const f = await open();
    press('f');
    press('ArrowDown');
    expect(picked()).toContain('Imran');
    f.pull({
      fitters: [
        ...FITTERS.fitters.filter((x) => x.partyId !== 'f3'),
        fitter('f3', 'Imran', { jobs: 2, paidToday: money(180000), lastPaidAt: '2026-11-02T10:20:00.000Z' }),
      ],
    });
    await waitFor(() => expect(screen.getByLabelText('1 fitter to pay')).toBeTruthy());
    expect(picked()).toContain('Imran');
    expect(plain(within(right()).getByTestId('desk-amount'))).toBe('Rs 0');
  });

  it('a refund and a corrected bill say so beside their amount', async () => {
    await open({
      fitterDays: {
        ...FITTERS.fitterDays,
        f2: day({
          lines: [
            job('C01-S000380', 250000),
            job('C01-S000391', -50000, { kind: 'refund' }),
            job('C01-S000380-1', -50000, { kind: 'correction' }),
          ],
          fromBefore: money(-20000),
        }),
      },
    });
    press('f');
    expect(plain(right())).toMatch(
      /C01-S000391.*Refund-Rs 500C01-S000380-1.*Corrected-Rs 500.*Paid or owed before-Rs 200/,
    );
  });

  it('another cashier’s session: the list can be read, and nobody is paid', async () => {
    const f = await open({}, { user: IMRAN });
    press('f');
    expect(screen.getByRole('option', { name: /Rashid/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Pay fitter/ })).toBeNull();
    press('Enter');
    await screen.findByText(/^Only the cashier of the open session/);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(f.desk()).toEqual([]);
  });

  it('a figure being typed for a bill is put away while the fitters show, and is there again after', async () => {
    await open();
    press('e');
    fireEvent.change(cashBox(), { target: { value: '4500' } });
    fireEvent.click(tab('Fitters'));
    expect(document.activeElement).toBe(scanField());
    press('b');
    expect(plain(hand())).toMatch(/Cash receivedRs 4,500/);
  });
});

// W2-66 part C (D-174, the owner, 25 Dec: "the cash desk should also be able to view the complete bills in the bill
// format"): V on the bill at hand, Alt+P for any bill, with what the desk did with it. Read only; no Return here.
describe('bills at the desk (W2-66 part C)', { timeout: 15_000 }, () => {
  const sheet = () => screen.findByTestId('bill-sheet');
  const dialogKey = (key: string) => fireEvent.keyDown(screen.getByRole('dialog'), { key });

  it('V opens the bill at hand as an invoice, with what became of its cash; no Return button', async () => {
    const f = fakeDesk();
    show(f.counter);
    await listed('C03-S000412');
    press('v');
    const page = await sheet();
    expect(screen.getByRole('dialog', { name: 'Bill C03-S000412' })).toBeTruthy();
    expect(plain(page)).toContain('BRAKE PADS');
    expect(plain(within(page).getByRole('region', { name: 'At the cash desk' }))).toContain(
      'Cash not received yet',
    );
    expect(screen.queryByRole('button', { name: /^Return/ })).toBeNull();
    // Looking takes no cash, whatever is pressed.
    dialogKey('Enter');
    dialogKey('F3');
    expect(f.calls).toEqual([]);
    expect(screen.getByTestId('bill-sheet')).toBeTruthy();
  });

  it('its button does the same; the arrows go along the waiting bills and Esc comes back to that one', async () => {
    const f = fakeDesk();
    show(f.counter);
    await listed('C03-S000412');
    fireEvent.click(within(hand()).getByRole('button', { name: /^View bill/ }));
    await sheet();
    expect(screen.getByRole('button', { name: 'Previous bill' }).getAttribute('aria-disabled')).toBe('true');
    dialogKey('ArrowRight');
    await screen.findByRole('dialog', { name: 'Bill C03-S000415' });
    expect(plain(await sheet())).toContain('Refund not paid out yet');
    expect(screen.getByRole('button', { name: 'Next bill' }).getAttribute('aria-disabled')).toBe('true');
    dialogKey('Escape');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(picked()).toContain('C03-S000415');
    await waitFor(() => expect(document.activeElement).toBe(scanField()));
    press('Enter');
    await waitFor(() => expect(f.calls.map((c) => c.billNumber)).toEqual(['C03-S000415']));
  });

  it("P prints a marked copy and logs it; another counter's bill needs the server", async () => {
    const f = fakeDesk({
      queue: [
        bill('D01-S000007', 'imran', 432000, { createdAt: '2026-11-02T10:01:00.000Z' }),
        bill('C03-S000412', 'imran', 432000),
      ],
    });
    show(f.counter, { offline: true });
    await listed('D01-S000007');
    press('v');
    await sheet();
    dialogKey('p');
    await screen.findByText('Copy of D01-S000007 printed');
    expect(f.copies).toEqual(['D01-S000007 by ali']);
    expect(f.printed()).toEqual(['bill D01-S000007']);
    dialogKey('ArrowRight');
    await screen.findByRole('dialog', { name: 'Bill C03-S000412' });
    expect(plain(await sheet())).toContain('Offline');
    dialogKey('p');
    await screen.findByText('Another counter’s bill can only be copied online');
    expect(f.copies).toHaveLength(1);
  });

  it('a waiting bill whose lines have not come yet says so instead of an empty page', async () => {
    show(fakeDesk({ queue: [bill('C03-S000999', 'imran', 432000)] }).counter);
    await listed('C03-S000999');
    press('v');
    expect(await screen.findByText('This bill hasn’t come from its counter yet.')).toBeTruthy();
    dialogKey('Escape');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('V does nothing without a listed bill: none waiting, or one known only from its paper', async () => {
    const f = fakeDesk({ queue: [] });
    show(f.counter, { offline: true });
    await listed('Nothing waiting');
    press('v');
    typeScan('C04-S000077 1250');
    await within(hand()).findByText('C04-S000077');
    expect(within(hand()).queryByRole('button', { name: /^View bill/ })).toBeNull();
    press('v');
    await Promise.resolve();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Alt+P finds any bill: Waiting on those whose cash is still to move, and what the desk did with the others', async () => {
    const f = fakeDesk(
      {
        queue: [bill('C03-S000412', 'imran', 432000)],
        local: [
          {
            billNumber: 'C02-S000406',
            kind: 'in',
            number: 'D01-H000001',
            cashierId: 'bilal',
            at: '2026-11-02T10:16:00.000Z',
          },
        ],
      },
      [found('C02-S000406'), found('C01-S000387', { status: 'voided' })],
    );
    show(f.counter);
    await listed('C03-S000412');
    fireEvent.click(screen.getByRole('button', { name: /^Find bill/ }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Find bill' }));
    const options = await dialog.findAllByRole('option');
    expect(options.map((o) => within(o).getByTestId('status').textContent)).toEqual([
      'Waiting',
      '',
      'Voided',
    ]);
    expect(dialog.queryByRole('button', { name: /^Return/ })).toBeNull();
    fireEvent.change(dialog.getByLabelText('Find a bill'), { target: { value: '406' } });
    await waitFor(() => expect(dialog.getAllByRole('option')).toHaveLength(1));
    dialogKey('Enter');
    expect(plain(await sheet())).toMatch(/Received (at|on) .*3:16 pm by Bilal · D01-H000001/);
    // Esc: back to the list, then to the desk, where the same bill is still picked.
    dialogKey('Escape');
    await dialog.findByLabelText('Find a bill');
    dialogKey('Escape');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(picked()).toContain('C03-S000412');
  });

  it('anyone may look, also without a session of their own', async () => {
    show(fakeDesk({ session: null }).counter);
    await listed('C03-S000412');
    fireEvent.keyDown(window, { key: 'p', altKey: true });
    expect(await screen.findByRole('dialog', { name: 'Find bill' })).toBeTruthy();
  });
});

// W1-11 (cash desk spec): a customer's payment (Alt+R), a cash-out (Alt+M), and the blind count (Alt+X).
// The shortcuts work only once the open session has loaded, so each test waits for it before pressing one (the key
// was lost in CI on W1-11 and W1-14 when the session loaded after the queue); a loaded runner still needs over 5 s.
describe('collections, cash-out and the count (W1-11)', { timeout: 15_000 }, () => {
  // Their pop-ups have tests of their own (desk/ReceivePayment.test.tsx, desk/CashOut.test.tsx): here, that the desk
  // writes, prints and says it.
  const openPopup = async (key: 'r' | 'm') => {
    await screen.findAllByText('Receive payment');
    fireEvent.keyDown(window, { key, altKey: true });
    // It opens after reads from the desk: give a loaded run time.
    return within(await screen.findByRole('dialog', {}, { timeout: 5000 }));
  };
  const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
  const enter = (el: HTMLElement) => fireEvent.submit(el.closest('form')!);
  const forWhat = (d: Awaited<ReturnType<typeof openPopup>>, kind: string) =>
    type(d.getByRole('combobox', { name: 'What for' }), kind);

  it('receives a payment from a customer found by name, and prints the receipt', async () => {
    const f = fakeDesk();
    show(f.counter);
    await listed('C03-S000412');
    const d = await openPopup('r');
    type(d.getByRole('combobox', { name: 'Customer' }), 'ali autos');
    enter(d.getByRole('combobox', { name: 'Customer' }));
    await d.findByText(/C0042 · owes Rs\s?12,500/);
    type(d.getByRole('textbox', { name: 'Amount received' }), '5000');
    enter(d.getByRole('textbox', { name: 'Amount received' }));
    await screen.findByText(/Received Rs\s?5,000 from Ali Autos · D01-R000001/);
    expect(f.desk()).toEqual(['collect C0042 500000 cash']);
    expect(f.printed()).toEqual(['collection D01-R000001']);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('W2-23: a payment by bank transfer names the bank it went into', async () => {
    const f = fakeDesk();
    show(f.counter);
    await listed('C03-S000412');
    const d = await openPopup('r');
    type(d.getByRole('combobox', { name: 'Customer' }), 'ali autos');
    enter(d.getByRole('combobox', { name: 'Customer' }));
    await d.findByText(/C0042 · owes/);
    type(d.getByRole('textbox', { name: 'Amount received' }), '5000');
    fireEvent.click(d.getByRole('radio', { name: 'Bank transfer' }));
    type(d.getByRole('textbox', { name: 'Reference (optional)' }), 'TRF-5');
    enter(d.getByRole('textbox', { name: 'Reference (optional)' }));
    expect(d.getByText('Choose the bank it went into.')).toBeTruthy();
    type(d.getByRole('combobox', { name: 'Bank' }), 'b2');
    enter(d.getByRole('textbox', { name: 'Reference (optional)' }));
    await screen.findByText(/D01-R000001/);
    expect(f.desk()).toEqual(['collect C0042 500000 m2 into b2']);
  });

  it('asks before paying out more than the drawer should hold, then pays on the second Enter', async () => {
    const f = fakeDesk();
    show(f.counter);
    await listed('C03-S000412');
    const d = await openPopup('m');
    type(d.getByRole('combobox', { name: 'Expense category' }), 'e7');
    type(d.getByRole('textbox', { name: 'Amount' }), '9000');
    type(d.getByRole('textbox', { name: 'Note' }), 'diesel');
    enter(d.getByRole('textbox', { name: 'Note' }));
    await d.findByRole('button', { name: 'Pay out anyway' });
    enter(d.getByRole('textbox', { name: 'Note' }));
    await screen.findByText(/Paid out .*9,000.* · D01-M000001/);
    expect(f.desk()).toEqual(['out expense 900000 unconfirmed', 'out expense 900000 confirmed']);
    expect(f.printed()).toEqual(['cash_out D01-M000001']);
  });

  it('cash to and from the safe is said for what it is, and prints nothing', async () => {
    const f = fakeDesk();
    show(f.counter);
    await listed('C03-S000412');
    let d = await openPopup('m');
    forWhat(d, 'to_safe');
    type(d.getByRole('textbox', { name: 'Amount' }), '2000');
    enter(d.getByRole('textbox', { name: 'Amount' }));
    await screen.findByText(/Moved Rs\s?2,000 to the safe · D01-M000001/);
    d = await openPopup('m');
    forWhat(d, 'from_safe');
    type(d.getByRole('textbox', { name: 'Amount' }), '700');
    enter(d.getByRole('textbox', { name: 'Amount' }));
    await screen.findByText(/Took in Rs\s?700 from the safe · D01-M000001/);
    expect(f.desk()).toEqual(['out to_safe 200000 unconfirmed', 'out from_safe 70000 unconfirmed']);
    expect(f.printed()).toEqual([]);
  });

  it('pays a fitter from Cash out itself too, and takes back what one owes the shop', async () => {
    const fitter = (partyId: string, name: string, owed: number) => ({
      partyId,
      code: partyId.toUpperCase(),
      name,
      owed: money(owed),
      waiting: money(0),
      payableNow: money(Math.max(0, owed)),
      jobs: 1,
      paidToday: money(0),
      lastPaidAt: null,
    });
    const f = fakeDesk({ fitters: [fitter('f1', 'Akram', 150000), fitter('f2', 'Rafiq', -100000)] });
    show(f.counter);
    await listed('C03-S000412');
    let d = await openPopup('m');
    forWhat(d, 'fitter_payment');
    type(d.getByRole('combobox', { name: 'Fitter' }), 'f1');
    enter(d.getByRole('textbox', { name: 'Amount' }));
    await screen.findByText(/Paid out Rs\s?1,500/);
    d = await openPopup('m');
    forWhat(d, 'fitter_payment');
    type(d.getByRole('combobox', { name: 'Fitter' }), 'f2');
    enter(d.getByRole('textbox', { name: 'Amount' }));
    await screen.findByText(/Took in Rs\s?1,000 from Rafiq/);
    expect(f.desk()).toEqual([
      'out fitter_payment 150000 unconfirmed to f1',
      'out fitter_payback 100000 unconfirmed to f2',
    ]);
    expect(f.printed()).toEqual(['cash_out D01-M000001', 'cash_out D01-M000001']);
  });

  // The count's own tests are in desk/CloseDay.test.tsx: here, that it closes and prints, and who may confirm it.
  it('counts an exact drawer: the close is written and its slip printed', async () => {
    const f = fakeDesk();
    show(f.counter);
    await listed('C03-S000412');
    await screen.findAllByText('Receive payment');
    fireEvent.keyDown(window, { key: 'x', altKey: true });
    const notes = await screen.findByRole('textbox', { name: '5,000 ×' }, { timeout: 5000 });
    type(notes, '1');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    // Float Rs 5,000 expected, Rs 5,000 counted: no reason, and the float stays.
    fireEvent.click(await screen.findByRole('button', { name: 'Close and print' }));
    await screen.findByText(/Session D01-Z000003 closed/);
    expect(f.sessions).toEqual(['close {"500000":1} - - 500000']);
    expect(f.printed()).toEqual(['close D01-Z000003']);
  });

  it('warns at the close of held bills with a pick list, on any counter, not of the others (W2-71)', async () => {
    const f = fakeDesk();
    const held = (id: string, total: number, pickListAt: string | null): HeldBill => ({
      id,
      label: id,
      heldAt: '2026-11-02T09:00:00.000Z',
      heldBy: 'imran',
      heldOn: 'C03',
      contentOn: 'C03',
      lineCount: 1,
      total: money(total),
      pickListAt,
      open: null,
      bill: {} as HeldBill['bill'],
    });
    f.counter.heldBills = () =>
      Promise.resolve([
        held('a', 900000, '2026-11-02T09:01:00.000Z'),
        held('b', 500000, null),
        held('c', 100000, '2026-11-02T09:02:00.000Z'),
      ]);
    show(f.counter);
    await listed('C03-S000412');
    await screen.findAllByText('Receive payment');
    fireEvent.keyDown(window, { key: 'x', altKey: true });
    type(await screen.findByRole('textbox', { name: '5,000 ×' }, { timeout: 5000 }), '1');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(plain(await screen.findByRole('note'))).toBe(
      '2 held bills with a pick list are not billed, Rs 10,000.',
    );
  });

  it("gives back the cash taken for a voided bill after a manager's PIN, never the cashier's (W1-23)", async () => {
    const f = fakeDesk({
      queue: [],
      voidCash: [
        {
          id: 'v51',
          sellerId: 'imran',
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
    // It waits in the salesman's box, with a tag (W2-66).
    await listed('C03-S000051');
    expect(plain(screen.getByRole('group', { name: 'Imran' }))).toMatch(/C03-S000051Voided.Rs 1,000$/);
    expect(plain(hand())).toContain('To give backRs 1,000');
    expect(plain(hand())).toContain('voided on C03-V000004');
    press('Enter');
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
    expect(f.calls).toEqual([]);
    expect(f.printed()).toEqual(['cash_out D01-M000012']);
    await waitFor(() => expect(screen.queryByText('C03-S000051')).toBeNull());
  });

  it('a voided bill gives nothing back without a session', async () => {
    const f = fakeDesk({
      session: null,
      queue: [],
      voidCash: [
        {
          id: 'v51',
          sellerId: 'imran',
          number: 'C03-S000051',
          voidNumber: null,
          amount: money(100000),
          createdAt: '2026-11-02T10:10:00.000Z',
        },
      ],
    });
    show(f.counter);
    await listed('C03-S000051');
    press('Enter');
    expect(await screen.findByText('Open a session first (Alt+O).')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  const countShort = async () => {
    await listed('C03-S000412');
    await screen.findAllByText('Receive payment');
    fireEvent.keyDown(window, { key: 'x', altKey: true });
    type(await screen.findByRole('textbox', { name: '1,000 ×' }, { timeout: 5000 }), '4');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    const d = within(await screen.findByRole('dialog', { name: /^Short Rs\s?1,000$/ }));
    type(d.getByRole('combobox', { name: 'Why' }), 'unknown');
    return d;
  };

  it('a short count lists only who may confirm it: the manager, not the salesman (W2-22)', async () => {
    const f = fakeDesk();
    const MANAGER: RoleGrant[] = [{ ...CASHIER[0]!, permissions: ['cash.variance.approve'] }];
    const SALESMAN: RoleGrant[] = [{ ...CASHIER[0]!, permissions: ['pos.sale.create'] }];
    f.counter.grants = (id) =>
      Promise.resolve(id === 'bilal' ? MANAGER : id === 'imran' ? SALESMAN : CASHIER);
    show(f.counter);
    const d = await countShort();
    expect(await d.findByRole('button', { name: /Bilal/ })).toBeTruthy();
    expect(d.queryByRole('button', { name: /Imran/ })).toBeNull();
    expect(d.queryByRole('button', { name: /^Ali/ })).toBeNull();
  });

  it('the owner closing their own drawer short confirms it with their own PIN (W2-22, D-130)', async () => {
    const f = fakeDesk();
    const OWNER: RoleGrant[] = [{ ...CASHIER[0]!, permissions: ['*'] }];
    f.counter.grants = (id) => Promise.resolve(id === 'ali' ? OWNER : CASHIER);
    f.counter.verifyPin = () => Promise.resolve(true);
    show(f.counter);
    const d = await countShort();
    fireEvent.click(await d.findByRole('button', { name: /Ali/ }));
    type(d.getByLabelText('PIN'), '1234');
    enter(d.getByLabelText('PIN'));
    expect(await screen.findByText(/confirmed by Ali/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close and print' }));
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
    const d = await countShort();
    expect(await d.findByRole('button', { name: /Bilal/ })).toBeTruthy();
    expect(d.queryByRole('button', { name: /^Ali/ })).toBeNull();
  });

  it('with nobody here to confirm it, a short drawer closes for the back office to look at (W2-22)', async () => {
    const f = fakeDesk();
    show(f.counter);
    const d = await countShort();
    // Only cashiers on this counter.
    expect(await d.findByText('Nobody here can confirm it.')).toBeTruthy();
    fireEvent.click(d.getByRole('button', { name: 'Next' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Close and print' }));
    await screen.findByText(/closed, variance/);
    expect(f.sessions).toEqual(['close {"100000":4} unknown - 400000']);
    expect(f.printed()).toEqual(['close D01-Z000003']);
  });
});

describe('Bills corrected in the back office', { timeout: 15_000 }, () => {
  // W2-50 (D-159). The fitters' payments are tested in desk/CashOut.test.tsx.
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
        sheet: { shopName: 'Delux Autos', headerLines: [], policy: null, paperFormat: 'a5' },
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
      await listed('C03-S000412-1');
      expect(plain(screen.getByRole('group', { name: 'Imran' }))).toContain('Corrected');
      expect(plain(hand())).toContain('corrects C03-S000412');
      press('Enter');
      await screen.findByText(/Received .*600 for C03-S000412-1/);
      await waitFor(() => expect(f.printed()).toEqual(['bill C03-S000412-1 corrects C03-S000412 due 60000']));
    });

    it("offline, the difference is still collected; the corrected bill doesn't print and the message says where to", async () => {
      const f = fakeDesk({ queue: [correction] });
      show(f.counter, { offline: true });
      await listed('C03-S000412-1');
      press('Enter');
      expect(await screen.findByText(/print it from the back office/)).toBeTruthy();
      expect(f.printed()).toEqual([]);
    });
  });
});
