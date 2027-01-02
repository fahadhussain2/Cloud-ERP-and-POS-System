import type { PrintJob } from '@erp/print/bill';
import { cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { OpenBill } from './bill/open-bill';
import type { BillItem, SearchResult } from './search/search-index';

import { App } from './App';
import type { Counter, CounterHealth } from './counter';
import type { CheckoutSettings, PaymentMethodRow } from './db/checkout';
import type { CounterCustomer } from './db/customers';
import type { HeldBill } from './db/held';
import type { DeskCheck } from './sync/bills';
import type { DeviceInfo } from './db/repo';
import { i18n } from './i18n';
import type { PickListJob } from './print/PickListPrint';
import type { FindBillRow } from './db/find-bill';
import { en } from './words';
import {
  qty as toQty,
  buildReturnDocument,
  billLineCount,
  buildSaleDocument,
  DomainError,
  ROLE_TEMPLATES,
  saleTotal,
  type CreditView,
  type Money,
  type RoleGrant,
  type AnySaleDocument,
  type SaleVoidDocument,
  type Tender,
} from '@erp/domain';
import { isUnattended } from './pwa/unattended';
import type { PushOutcome } from './sync/push';
import type { StaffUser } from './unlock/unlock';

// The counter's screens over a fake counter (POS spec §3-§7). The PIN check is a plain comparison here; the real
// one is PBKDF2 in the database worker.

const DEVICE: DeviceInfo = { deviceId: 'd', tenantId: 't', branchId: 'b', code: 'C01', kind: 'counter' };
const staff = (over: Partial<StaffUser> = {}): StaffUser => ({
  id: 'u1',
  fullName: 'Asif Khan',
  shortCode: '12',
  pinVerifier: '4831',
  pinMustChange: false,
  status: 'active',
  deletedAt: null,
  ...over,
});

const PUSHED: PushOutcome = {
  ok: true,
  accepted: 0,
  duplicate: 0,
  rejected: 0,
  requeued: 0,
  serverTime: '2026-10-25T05:30:00.000Z',
};
const OFFLINE_PUSH: PushOutcome = { ok: false, reason: 'offline' };
const HEALTH: CounterHealth = {
  outboxCount: 2,
  oldestUnsyncedAt: '2026-10-25T05:00:00.000Z',
  quarantinedCount: 1,
  lastPullAt: '2026-10-25T05:30:00.000Z',
  lastPushAt: '2026-10-25T05:31:00.000Z',
  lastContactAt: '2026-10-25T05:31:00.000Z',
  eventsWaiting: 3,
  appVersion: '0.7.0',
  schemaVersion: 6,
  storagePersisted: true,
  storageUsage: 41_000_000,
  storageQuota: 2_000_000_000,
  serverOffsetMs: 1500,
};

const fakeCounter = (over: Partial<Counter> = {}) => {
  let device: DeviceInfo | null = DEVICE;
  const pins = new Map<string, { failures: number; locked: boolean }>();
  const calls: string[] = [];
  // Pushes are counted apart: the scheduler pushes at start-up and after sales, which would crowd the call lists.
  const pushes = { n: 0 };
  const counter: Counter = {
    checkStorage: () =>
      Promise.resolve({ ok: true, health: { schemaVersion: 1, quickCheck: 'ok', outboxCount: 0 } }),
    device: () => Promise.resolve(device),
    enroll: (input) => {
      calls.push(`enroll ${input.tenantCode} ${input.code}`);
      device = DEVICE;
      return Promise.resolve({ ok: true });
    },
    pull: () => {
      calls.push('pull');
      return Promise.resolve({ ok: true, rows: 0 });
    },
    staff: () => Promise.resolve([staff()]),
    settings: () =>
      Promise.resolve({
        name: 'Delux Autos',
        closingTime: '22:00',
        timeZone: 'Asia/Karachi',
        locale: 'en-PK',
        currency: 'PKR',
        minorUnits: 2,
        offlineWarningHours: 8,
        offlineStrongWarningHours: 48,
      }),
    getPinState: (id) => Promise.resolve(pins.get(id) ?? { failures: 0, locked: false }),
    setPinState: (id, s) => {
      pins.set(id, s);
      return Promise.resolve();
    },
    verifyPin: (verifier, pin) => Promise.resolve(verifier === pin),
    changePin: (b) => {
      calls.push(`changePin ${b.userId} ${b.currentPin} ${b.newPin}`);
      return Promise.resolve('ok');
    },
    status: () =>
      Promise.resolve({
        outboxCount: 0,
        lastSyncAt: '2026-10-25T05:30:00.000Z',
        lastContactAt: new Date().toISOString(),
        attention: 0,
      }),
    push: () => {
      pushes.n++;
      return Promise.resolve(PUSHED);
    },
    listen: () => () => undefined,
    health: () => Promise.resolve(HEALTH),
    needsAttention: () => Promise.resolve([]),
    sendDiagnostics: (userId) => {
      calls.push(`diagnostics ${userId}`);
      return Promise.resolve('sent');
    },
    retryBill: (id) => {
      calls.push(`retry ${id}`);
      return Promise.resolve(true);
    },
    prune: () => Promise.resolve(0),
    log: () => Promise.resolve(),
    search: () => Promise.resolve([]),
    // The Stock position's own operation (D-179): here what the search finds.
    stockPosition: async (text) => {
      const items = await counter.search(text);
      return { items, total: items.length };
    },
    costPrices: () => Promise.resolve({}),
    catalog: () => Promise.resolve({ items: 0, ready: true }),
    grants: () => Promise.resolve([]),
    tiers: () => Promise.resolve([{ id: 't-retail', code: 'RETAIL', name: 'Retail', isDefault: true }]),
    billItem: () => Promise.resolve(null),
    tierPrices: () => Promise.resolve({}),
    openBill: () => Promise.resolve(null),
    saveOpenBill: () => Promise.resolve(),
    clearOpenBill: () => Promise.resolve(),
    holdBill: () => Promise.reject(new Error('no bill')),
    heldBills: () => Promise.resolve([]),
    openHeld: () => Promise.reject(new Error('no held bill')),
    deleteHeld: () => Promise.reject(new Error('no held bill')),
    markPickListPrinted: () => Promise.resolve(null),
    heldByNumber: () => Promise.resolve({ status: 'unknown' }),
    printPickList: () => {},
    openOver: () => Promise.reject(new Error('no bill')),
    voidableBills: () => Promise.resolve([]),
    deskCheck: () => Promise.resolve({ status: 'unknown', at: null, cashierName: null }),
    voidBill: () => Promise.reject(new Error('no bill')),
    voidOf: () => Promise.resolve(null),
    recordPinEvent: (e) => {
      calls.push(`pinEvent ${e.kind} ${e.userId} ${e.byUserId ?? '-'}`);
      return Promise.resolve();
    },
    checkout: () => Promise.resolve(null),
    finalize: () => Promise.reject(new Error('no bill')),
    findBillList: () => Promise.resolve({ today: '2026-11-03', ids: [], rows: [] }),
    findBillRows: () => Promise.resolve([]),
    findBillDetail: () => Promise.resolve(null),
    serverBill: () => Promise.resolve(null),
    bill: () => Promise.resolve(null),
    findBills: () => Promise.resolve([]),
    returnableBill: () => Promise.resolve(null),
    fitters: () => Promise.resolve([]),
    noReceiptPrice: () => Promise.resolve(null),
    returnPolicy: (ids) => Promise.resolve({ windowDays: 30, items: ids.map(() => ({})) }),
    recordReprint: () => Promise.reject(new Error('no bill')),
    print: () => {},
    customers: () => Promise.resolve([]),
    recentCustomers: () => Promise.resolve([]),
    creditFigures: () => Promise.reject(new Error('no customer')),
    deskState: () =>
      Promise.resolve({ session: null, queue: [], local: [], voidCash: [], fitters: [], fitterDays: {} }),
    deskBill: () => Promise.resolve(null),
    openSession: () => Promise.reject(new Error('not a cash desk')),
    closeSession: () => Promise.reject(new Error('not a cash desk')),
    confirmHandover: () => Promise.reject(new Error('not a cash desk')),
    deskLookups: () => Promise.reject(new Error('not a cash desk')),
    deskCustomer: () => Promise.resolve(null),
    receiveCollection: () => Promise.reject(new Error('not a cash desk')),
    recordCashMovement: () => Promise.reject(new Error('not a cash desk')),
    giveBackVoidCash: () => Promise.reject(new Error('not a cash desk')),
    printDesk: () => {},
    ...over,
  };
  return { counter, calls, pushes, setDevice: (d: DeviceInfo | null) => (device = d) };
};

/** A page's text with ordinary spaces: `Rs 4,500` has another between its parts. */
const plain = (s: string | null | undefined) => (s ?? '').replaceAll(String.fromCharCode(160), ' ');
const show = (counter: Counter) =>
  render(
    <I18nextProvider i18n={i18n}>
      <App counter={counter} />
    </I18nextProvider>,
  );

const enterPin = (pin: string) => {
  fireEvent.change(screen.getByLabelText(en.unlock.pin), { target: { value: pin } });
  fireEvent.click(screen.getByRole('button', { name: en.unlock.submit }));
};

/** Keys pressed one after another, wherever the cursor is. */
const typeKeys = (text: string) => {
  for (const key of text) fireEvent.keyDown(document.activeElement ?? document.body, { key });
};
const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });

afterEach(cleanup);

describe('counter screens', () => {
  it('stop the counter, with what to do, when a storage check fails', async () => {
    const { counter } = fakeCounter({
      checkStorage: () => Promise.resolve({ ok: false, problem: 'not_persistent' }),
    });
    show(counter);
    expect(await screen.findByText(en.stop.not_persistent)).toBeDefined();
    expect(screen.queryByText(en.unlock.title)).toBeNull();
  });

  it('enroll a new counter with the shop code and a one-time code, then pull and show the staff', async () => {
    const f = fakeCounter();
    f.setDevice(null);
    show(f.counter);
    fireEvent.change(await screen.findByLabelText(en.setup.shopCode), { target: { value: 'delux' } });
    fireEvent.change(screen.getByLabelText(en.setup.code), { target: { value: 'K7Q2-M9XD' } });
    fireEvent.click(screen.getByRole('button', { name: en.setup.submit }));
    expect(await screen.findByRole('button', { name: /Asif Khan/ })).toBeDefined();
    expect(f.calls).toEqual(['enroll delux K7Q2-M9XD', 'pull']);
  });

  it('after setup, show the staff while the first catalog load is still running', async () => {
    let finish = () => {};
    const f = fakeCounter({
      pull: (onPage) => {
        onPage?.();
        return new Promise((resolve) => (finish = () => resolve({ ok: true, rows: 1 })));
      },
    });
    f.setDevice(null);
    show(f.counter);
    fireEvent.change(await screen.findByLabelText(en.setup.shopCode), { target: { value: 'delux' } });
    fireEvent.change(screen.getByLabelText(en.setup.code), { target: { value: 'K7Q2-M9XD' } });
    fireEvent.click(screen.getByRole('button', { name: en.setup.submit }));
    expect(await screen.findByRole('button', { name: /Asif Khan/ })).toBeDefined();
    finish();
  });

  it('unlock with the right PIN; count down wrong ones and lock after the last', async () => {
    const { counter } = fakeCounter();
    show(counter);
    fireEvent.click(await screen.findByRole('button', { name: /Asif Khan/ }));
    enterPin('0000');
    expect(await screen.findByText(i18n.t('unlock.wrong', { count: 4 }))).toBeDefined();
    enterPin('4831');
    expect(await screen.findByRole('combobox')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: en.status.lock }));
    fireEvent.click(await screen.findByRole('button', { name: /Asif Khan/ }));
    for (let i = 0; i < 4; i++) {
      enterPin('0000');
      await screen.findByText(i18n.t('unlock.wrong', { count: 4 - i }));
    }
    enterPin('0000');
    expect(await screen.findByText(en.unlock.locked)).toBeDefined();
  });

  // W2-65 (D-173, POS spec §8): a new version loads the page again, so only while nobody can be in the middle of
  // something.
  describe('a new version may load', () => {
    const open = (over: Partial<Counter> = {}) => show(fakeCounter(over).counter);

    it('on the staff list, but not while Counter health is open there', async () => {
      open();
      await screen.findByRole('button', { name: /Asif Khan/ });
      await waitFor(() => expect(isUnattended()).toBe(true));
      fireEvent.keyDown(document.body, { key: 's', altKey: true });
      await screen.findByRole('dialog');
      await waitFor(() => expect(isUnattended()).toBe(false));
    });

    it('not while someone is unlocked, even with nothing on the bill; again once it is locked', async () => {
      open();
      fireEvent.click(await screen.findByRole('button', { name: /Asif Khan/ }));
      enterPin('4831');
      await screen.findByRole('combobox');
      expect(isUnattended()).toBe(false);
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'l', altKey: true });
      await screen.findByText(en.unlock.title);
      await waitFor(() => expect(isUnattended()).toBe(true));
    });

    it('not while someone chooses their PIN', async () => {
      open({ staff: () => Promise.resolve([staff({ pinMustChange: true })]) });
      fireEvent.click(await screen.findByRole('button', { name: /Asif Khan/ }));
      enterPin('4831');
      // From the moment the screen shows, not a moment later (staging's checks, 26 Dec): waitFor looks at every change
      // of the page as it happens.
      let asItShows: boolean | null = null;
      await waitFor(() => {
        screen.getByLabelText(en.choosePin.newPin);
        asItShows ??= isUnattended();
      });
      expect(asItShows).toBe(false);
    });

    it('not during the start-up checks, nor while the counter is set up: the one-time code works once', async () => {
      const f = fakeCounter();
      f.setDevice(null);
      show(f.counter);
      expect(isUnattended()).toBe(false);
      await screen.findByLabelText(en.setup.shopCode);
      expect(isUnattended()).toBe(false);
    });

    it('on a stopped counter: a newer version may be what it needs', async () => {
      open({ checkStorage: () => Promise.resolve({ ok: false, problem: 'too_new' }) });
      await screen.findByText(en.stop.too_new);
      await waitFor(() => expect(isUnattended()).toBe(true));
    });
  });

  // W1-04 plan, POS spec §5: a manager unlocks a locked colleague with their own PIN, offline.
  describe('manager unlock', () => {
    const MANAGER: RoleGrant = {
      permissions: ['admin.devices', 'pos.void'],
      limits: { maxDiscountBp: 10000, voidWindow: 'same_day' },
      branchId: null,
    };
    const SELLER: RoleGrant = {
      permissions: ['pos.sale.create'],
      limits: { maxDiscountBp: 10000, voidWindow: 'none' },
      branchId: null,
    };
    const boss = staff({ id: 'm1', fullName: 'Boss Man', shortCode: '99', pinVerifier: '2468' });
    const zara = staff({ id: 's2', fullName: 'Zara Seller', shortCode: '33', pinVerifier: '1357' });
    const managerSubmit = new RegExp(`^${i18n.t('unlock.managerSubmit', { name: 'Asif Khan' })}`);
    const lockAsif = async () => {
      fireEvent.click(await screen.findByRole('button', { name: /Asif Khan/ }));
      for (let i = 0; i < 4; i++) {
        enterPin('0000');
        await screen.findByText(i18n.t('unlock.wrong', { count: 4 - i }));
      }
      enterPin('0000');
      await screen.findByText(en.unlock.locked);
    };

    it('a manager’s PIN unlocks the person, who then unlocks with their own; both events are kept', async () => {
      const f = fakeCounter({
        staff: () => Promise.resolve([staff(), boss, zara]),
        grants: (id) => Promise.resolve(id === 'm1' ? [MANAGER] : [SELLER]),
      });
      show(f.counter);
      await lockAsif();
      expect(f.calls).toContain('pinEvent locked u1 -');
      // One card (W2-67): who is locked, who may unlock them, and the PIN.
      expect(
        screen.getByRole('heading', { name: i18n.t('unlock.lockedTitle', { name: 'Asif Khan' }) }),
      ).toBeDefined();
      expect(screen.queryByRole('button', { name: /^Asif Khan/ })).toBeNull();
      fireEvent.click(await screen.findByRole('button', { name: /Boss Man/ }));
      fireEvent.change(screen.getByLabelText(en.approval.pin), { target: { value: '2468' } });
      fireEvent.click(screen.getByRole('button', { name: managerSubmit }));
      expect(await screen.findByText(i18n.t('unlock.managerDone', { name: 'Asif Khan' }))).toBeDefined();
      expect(f.calls).toContain('pinEvent unlocked u1 m1');
      enterPin('4831');
      expect(await screen.findByRole('combobox')).toBeDefined();
    });

    it('only someone who may unlock is offered: no salesman; with no manager, it says so (W2-22)', async () => {
      const f = fakeCounter({
        staff: () => Promise.resolve([staff(), boss, zara]),
        grants: () => Promise.resolve([SELLER]),
      });
      show(f.counter);
      await lockAsif();
      expect(await screen.findByText(en.unlock.noManager)).toBeDefined();
      expect(screen.queryByRole('button', { name: /Zara Seller/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /Boss Man/ })).toBeNull();
      expect(f.calls.some((c) => c.startsWith('pinEvent unlocked'))).toBe(false);
    });

    it('a wrong manager PIN says so and counts against the manager', async () => {
      const f = fakeCounter({
        staff: () => Promise.resolve([staff(), boss]),
        grants: () => Promise.resolve([MANAGER]),
      });
      show(f.counter);
      await lockAsif();
      fireEvent.click(await screen.findByRole('button', { name: /Boss Man/ }));
      fireEvent.change(screen.getByLabelText(en.approval.pin), { target: { value: '0000' } });
      fireEvent.click(screen.getByRole('button', { name: managerSubmit }));
      expect(await screen.findByText(i18n.t('approval.wrong', { count: 4, name: 'Boss Man' }))).toBeDefined();
      expect(await f.counter.getPinState('m1')).toEqual({ failures: 1, locked: false });
    });
  });

  it('locks the counter when a sync deactivates the person who is selling (W1-04)', async () => {
    let disabled = false;
    const f = fakeCounter({
      staff: () => Promise.resolve([staff({ status: disabled ? 'disabled' : 'active' })]),
    });
    show(f.counter);
    fireEvent.click(await screen.findByRole('button', { name: /Asif Khan/ }));
    enterPin('4831');
    expect(await screen.findByRole('combobox')).toBeDefined();
    disabled = true;
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await Promise.resolve();
    });
    expect(await screen.findByText(en.unlock.title)).toBeDefined();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Asif Khan/ })).toBeNull();
  });

  // W2-67 (D-175, POS spec §5): the lock screen's names as tiles, its keys, and how the counter opens.
  describe('the lock screen', () => {
    const TEAM = [
      staff(),
      staff({ id: 'u2', fullName: 'Bilal Ahmed', shortCode: '14', pinVerifier: '1470' }),
      staff({ id: 'u3', fullName: 'Kashif Raza', shortCode: '23', pinVerifier: '2580' }),
    ];
    const team = (over: Partial<Counter> = {}) =>
      fakeCounter({ staff: () => Promise.resolve(TEAM), ...over });
    const tile = (name: RegExp) => screen.findByRole('button', { name });
    const chosen = () =>
      screen.queryAllByRole('button').filter((b) => b.getAttribute('aria-current') === 'true');

    it('nobody is chosen at the start; the arrows choose, Enter asks for the PIN, Esc goes back', async () => {
      show(team().counter);
      await tile(/Asif Khan/);
      expect(chosen()).toEqual([]);
      press('Enter');
      expect(screen.queryByLabelText(en.unlock.pin)).toBeNull();
      press('ArrowRight');
      press('ArrowRight');
      expect(chosen()[0]?.textContent).toContain('Bilal Ahmed');
      press('Enter');
      expect(await screen.findByRole('heading', { name: 'Bilal Ahmed' })).toBeDefined();
      expect(document.activeElement).toBe(screen.getByLabelText(en.unlock.pin));
      press('Escape');
      await tile(/Asif Khan/);
      expect(chosen()[0]?.textContent).toContain('Bilal Ahmed');
    });

    it('the last person to use the counter is chosen when it locks', async () => {
      show(team().counter);
      fireEvent.click(await tile(/Kashif Raza/));
      enterPin('2580');
      await screen.findByRole('combobox');
      fireEvent.click(screen.getByRole('button', { name: en.status.lock }));
      await tile(/Kashif Raza/);
      expect(chosen()[0]?.textContent).toContain('Kashif Raza');
      press('Enter');
      expect(await screen.findByRole('heading', { name: 'Kashif Raza' })).toBeDefined();
    });

    it('typing part of a name chooses its first person; nobody with it says so, and Enter starts again', async () => {
      show(team().counter);
      await tile(/Asif Khan/);
      typeKeys('bil');
      expect(chosen()[0]?.textContent).toContain('Bilal Ahmed');
      typeKeys('x');
      expect(await screen.findByText(en.unlock.noMatch)).toBeDefined();
      expect(chosen()).toEqual([]);
      press('Enter');
      expect(screen.queryByText(en.unlock.noMatch)).toBeNull();
      expect(screen.queryByLabelText(en.unlock.pin)).toBeNull();
    });

    it('a scanned barcode uses up nobody’s try', async () => {
      const f = team();
      const verify = vi.spyOn(f.counter, 'verifyPin');
      show(f.counter);
      await tile(/Asif Khan/);
      // Its first two digits are Asif's short code; the rest goes to the PIN.
      typeKeys('12');
      fireEvent.change(await screen.findByLabelText(en.unlock.pin), { target: { value: '45678901234' } });
      fireEvent.click(screen.getByRole('button', { name: en.unlock.submit }));
      expect(await screen.findByText(en.unlock.digits)).toBeDefined();
      expect(screen.getByLabelText<HTMLInputElement>(en.unlock.pin).value).toBe('');
      expect(verify).not.toHaveBeenCalled();
      expect(await f.counter.getPinState('u1')).toEqual({ failures: 0, locked: false });
    });

    it('a locked person is shown as locked at once', async () => {
      const f = team();
      await f.counter.setPinState('u2', { failures: 5, locked: true });
      show(f.counter);
      fireEvent.click(await tile(/Bilal Ahmed/));
      expect(
        await screen.findByRole('heading', { name: i18n.t('unlock.lockedTitle', { name: 'Bilal Ahmed' }) }),
      ).toBeDefined();
      expect(await screen.findByText(en.unlock.noManager)).toBeDefined();
      press('Escape');
      expect(await tile(/Asif Khan/)).toBeDefined();
    });

    it('says that a bill is waiting, or that the PIN came from a manager', async () => {
      const waiting: OpenBill = {
        version: 1,
        bill: {
          version: 1,
          sellerId: 'u2',
          tierId: 't-retail',
          lines: [{ id: 'l1' }] as unknown as OpenBill['bill']['lines'],
          billDiscount: 0 as Money,
          billApproval: null,
        },
        items: {},
      };
      const f = team({
        staff: () => Promise.resolve([TEAM[0]!, TEAM[1]!, { ...TEAM[2]!, pinMustChange: true }]),
        openBill: (id) => Promise.resolve(id === 'u2' ? waiting : null),
      });
      show(f.counter);
      fireEvent.click(await tile(/Asif Khan/));
      expect(await screen.findByText(en.unlock.yourPin)).toBeDefined();
      press('Escape');
      fireEvent.click(await tile(/Bilal Ahmed/));
      expect(await screen.findByText(en.unlock.billWaiting)).toBeDefined();
      press('Escape');
      fireEvent.click(await tile(/Kashif Raza/));
      expect(await screen.findByText(en.unlock.temporaryPin)).toBeDefined();
    });

    it('while a PIN is checked, Esc and Someone else wait for the answer', async () => {
      let answer: (ok: boolean) => void = () => {};
      show(team({ verifyPin: () => new Promise((resolve) => (answer = resolve)) }).counter);
      fireEvent.click(await tile(/Asif Khan/));
      enterPin('0000');
      await screen.findByText(en.unlock.checking);
      press('Escape');
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${en.unlock.back}`) }));
      expect(screen.getByRole('heading', { name: 'Asif Khan' })).toBeDefined();
      answer(false);
      expect(await screen.findByText(i18n.t('unlock.wrong', { count: 4 }))).toBeDefined();
      press('Escape');
      expect(await tile(/Bilal Ahmed/)).toBeDefined();
    });

    it('a check that breaks off does not keep the person on Checking', async () => {
      // The error itself still reaches the page's error log: here it is taken from Vitest, which would fail the run.
      const listeners = process.listeners('unhandledRejection');
      process.removeAllListeners('unhandledRejection');
      const broke = vi.fn();
      process.on('unhandledRejection', broke);
      try {
        show(team({ verifyPin: () => Promise.reject(new Error('the database is gone')) }).counter);
        fireEvent.click(await tile(/Asif Khan/));
        enterPin('0000');
        await waitFor(() => expect(broke).toHaveBeenCalled());
        expect(await screen.findByText(en.unlock.yourPin)).toBeDefined();
        press('Escape');
        expect(await tile(/Bilal Ahmed/)).toBeDefined();
      } finally {
        process.off('unhandledRejection', broke);
        for (const l of listeners) process.on('unhandledRejection', l);
      }
    });

    it('the number pad types the PIN with the mouse', async () => {
      show(team().counter);
      fireEvent.click(await tile(/Asif Khan/));
      expect(screen.queryByRole('button', { name: '4' })).toBeNull();
      fireEvent.click(await screen.findByRole('button', { name: en.unlock.numberPad }));
      for (const n of ['4', '8', '3', '7']) fireEvent.click(screen.getByRole('button', { name: n }));
      fireEvent.click(screen.getByRole('button', { name: en.unlock.padDelete }));
      fireEvent.click(screen.getByRole('button', { name: '1' }));
      fireEvent.click(screen.getByRole('button', { name: en.unlock.submit }));
      expect(await screen.findByRole('combobox')).toBeDefined();
    });

    it('nothing of the counter is on the page before the right PIN', async () => {
      const bill = vi.fn(() => Promise.resolve(null));
      show(team({ openBill: bill }).counter);
      fireEvent.click(await tile(/Asif Khan/));
      await screen.findByText(en.unlock.yourPin);
      expect(screen.queryByRole('combobox')).toBeNull();
      expect(screen.queryByText(en.bill.empty)).toBeNull();
      expect(document.querySelector('[data-slot="opening"]')).toBeNull();
    });

    it('the counter has the keys while it opens, and what lies over it goes within about a second', async () => {
      show(team().counter);
      fireEvent.click(await tile(/Asif Khan/));
      enterPin('4831');
      const box = await screen.findByRole('combobox');
      const over = document.querySelector('[data-slot="opening"]');
      expect(over).not.toBeNull();
      expect(over!.getAttribute('aria-hidden')).toBe('true');
      expect(over!.className).toContain('pointer-events-none');
      await waitFor(() => expect(document.activeElement).toBe(box));
      // No animation ever ends here: jsdom has none.
      await waitFor(() => expect(document.querySelector('[data-slot="opening"]')).toBeNull(), {
        timeout: 1500,
      });
    });

    it('locking while it still opens leaves only the lock screen', async () => {
      show(team().counter);
      fireEvent.click(await tile(/Asif Khan/));
      enterPin('4831');
      await screen.findByRole('combobox');
      fireEvent.click(screen.getByRole('button', { name: en.status.lock }));
      await tile(/Asif Khan/);
      expect(document.querySelector('[data-slot="opening"]')).toBeNull();
      expect(screen.queryByRole('combobox')).toBeNull();
    });

    it('Counter health over it takes the keys', async () => {
      show(team().counter);
      await tile(/Asif Khan/);
      fireEvent.keyDown(document.body, { key: 's', altKey: true });
      await screen.findByRole('dialog');
      typeKeys('12');
      press('ArrowRight');
      expect(screen.queryByLabelText(en.unlock.pin)).toBeNull();
      expect(document.querySelector('[aria-current="true"]')).toBeNull();
    });
  });

  it('typing the short code picks the person', async () => {
    const { counter } = fakeCounter();
    show(counter);
    await screen.findByRole('button', { name: /Asif Khan/ });
    // Anywhere on the screen, without a box for it (W2-67).
    typeKeys('12');
    expect(await screen.findByLabelText(en.unlock.pin)).toBeDefined();
  });

  it('after a temporary PIN, make the person choose their own before selling', async () => {
    const f = fakeCounter({
      staff: () => Promise.resolve([staff({ pinVerifier: '4831', pinMustChange: true })]),
    });
    show(f.counter);
    fireEvent.click(await screen.findByRole('button', { name: /Asif Khan/ }));
    enterPin('4831');
    fireEvent.change(await screen.findByLabelText(en.choosePin.newPin), { target: { value: '1234' } });
    fireEvent.change(screen.getByLabelText(en.choosePin.repeat), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: en.choosePin.submit }));
    expect(await screen.findByText(en.pinProblem.sequence)).toBeDefined();
    fireEvent.change(screen.getByLabelText(en.choosePin.newPin), { target: { value: '7395' } });
    fireEvent.change(screen.getByLabelText(en.choosePin.repeat), { target: { value: '7395' } });
    fireEvent.click(screen.getByRole('button', { name: en.choosePin.submit }));
    expect(await screen.findByRole('combobox')).toBeDefined();
    expect(f.calls).toContain('changePin u1 4831 7395');
  });

  it('a temporary PIN cannot be changed, so cannot sell, while offline', async () => {
    const f = fakeCounter({
      staff: () => Promise.resolve([staff({ pinMustChange: true })]),
      changePin: () => Promise.resolve('offline'),
    });
    show(f.counter);
    fireEvent.click(await screen.findByRole('button', { name: /Asif Khan/ }));
    enterPin('4831');
    fireEvent.change(await screen.findByLabelText(en.choosePin.newPin), { target: { value: '7395' } });
    fireEvent.change(screen.getByLabelText(en.choosePin.repeat), { target: { value: '7395' } });
    fireEvent.click(screen.getByRole('button', { name: en.choosePin.submit }));
    expect(await screen.findByText(en.choosePin.offline)).toBeDefined();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('the status bar shows the counter, the bills waiting and when the counter went offline', async () => {
    const { counter } = fakeCounter({
      pull: () => Promise.resolve({ ok: false, reason: 'offline' }),
      push: () => Promise.resolve(OFFLINE_PUSH),
      status: () => Promise.resolve({ outboxCount: 3, lastSyncAt: null, lastContactAt: null, attention: 0 }),
    });
    show(counter);
    expect(await screen.findByText('C01')).toBeDefined();
    expect(await screen.findByText(i18n.t('status.pending', { count: 3 }))).toBeDefined();
    await waitFor(() => expect(screen.getByText(/^Offline since/)).toBeDefined());
  });

  it('the top bar names the shop, the counter, the last sync and the person, and its lock works (W2-59)', async () => {
    const { counter } = fakeCounter();
    show(counter);
    const bar = within(await screen.findByRole('banner'));
    // The tile's letters: the first letters of the shop name's first two words.
    expect(await bar.findByText('DA')).toBeDefined();
    expect(bar.getByText('Delux Autos')).toBeDefined();
    expect(bar.getByText(en.app.tagline)).toBeDefined();
    expect(await bar.findByText(i18n.t('status.pending', { count: 0 }))).toBeDefined();
    expect(bar.getByText(/^10:30\s(AM|am)$/)).toBeDefined();
    // Nobody is selling yet: no lock, and no word about it (W2-67).
    expect(bar.queryByRole('button', { name: en.status.lock })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /Asif Khan/ }));
    enterPin('4831');
    expect(await screen.findByRole('combobox')).toBeDefined();
    expect(bar.getByText('Asif Khan')).toBeDefined();
    expect(bar.getByText('A')).toBeDefined();
    fireEvent.click(bar.getByRole('button', { name: en.status.lock }));
    expect(await screen.findByText(en.unlock.title)).toBeDefined();
  });

  // W2-70 (D-178, PLT-13): each counter keeps its own theme; the lock screen's pictures are drawn on white.
  describe('light and dark', () => {
    const shown = () => document.documentElement.getAttribute('data-theme');
    const unlock = async () => {
      fireEvent.click(await screen.findByRole('button', { name: /Asif Khan/ }));
      enterPin('4831');
      return screen.findByRole('switch', { name: en.status.darkTheme });
    };
    const lock = async () => {
      fireEvent.keyDown(window, { key: 'l', altKey: true });
      await screen.findByText(en.unlock.title);
    };
    afterEach(() => localStorage.clear());

    it('starts light; the switch turns the counter dark at once, and it stays so for the next person', async () => {
      show(fakeCounter().counter);
      const theSwitch = await unlock();
      expect(shown()).toBe('light');
      fireEvent.click(theSwitch);
      expect(shown()).toBe('dark');
      expect(theSwitch.getAttribute('aria-checked')).toBe('true');
      await lock();
      await unlock();
      expect(shown()).toBe('dark');
      cleanup();
      show(fakeCounter().counter);
      fireEvent.click(await unlock());
      expect(shown()).toBe('light');
    });

    it('the lock screen is light on a dark counter, and has no switch', async () => {
      localStorage.setItem('erp.pos.theme', 'dark');
      show(fakeCounter().counter);
      await screen.findByText(en.unlock.title);
      expect(shown()).toBe('light');
      expect(screen.queryByRole('switch')).toBeNull();
      await unlock();
      expect(shown()).toBe('dark');
      await lock();
      expect(shown()).toBe('light');
    });

    it('a counter the server stops goes light with its screen', async () => {
      localStorage.setItem('erp.pos.theme', 'dark');
      let revoked = false;
      show(
        fakeCounter({
          pull: () => Promise.resolve(revoked ? { ok: false, reason: 'revoked' } : { ok: true, rows: 0 }),
        }).counter,
      );
      await unlock();
      expect(shown()).toBe('dark');
      revoked = true;
      fireEvent(window, new Event('online'));
      await screen.findByText(en.revoked.title);
      expect(shown()).toBe('light');
    });
  });

  // Bug (owner, 2026-10-26): switching Wi-Fi off or on showed only after the next pull (up to 60 s) or an unlock.
  it('shows offline as soon as the browser loses the network, without waiting for a pull', async () => {
    const f = fakeCounter();
    show(f.counter);
    expect(await screen.findByText(en.status.online)).toBeDefined();
    const pulls = f.calls.filter((c) => c === 'pull').length;
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(await screen.findByText(/^Offline since/)).toBeDefined();
    expect(f.calls.filter((c) => c === 'pull').length).toBe(pulls);
  });

  // Bug (e2e, 2026-11-05): a pull that started online and answered after the browser went offline showed online
  // again, so the cash desk hid "the queue is not updating" until the next pull, up to a minute later.
  it('stays offline when an answer started before the network went arrives after it', async () => {
    let answer: (r: { ok: true; rows: number }) => void = () => undefined;
    let pulls = 0;
    const f = fakeCounter({
      pull: () =>
        ++pulls === 1
          ? Promise.resolve({ ok: true, rows: 0 })
          : new Promise((resolve) => {
              answer = resolve;
            }),
    });
    const listens = vi.spyOn(window, 'addEventListener');
    show(f.counter);
    expect(await screen.findByText(en.status.online)).toBeDefined();
    // Online can show before the start-up pull or the network listener is in place (a busy CI, 2026-11-07): wait
    // for both, or the reconnect below has no listener, or its pull is the first one.
    await waitFor(() => {
      expect(pulls).toBe(1);
      expect(listens.mock.calls.some(([type]) => type === 'online')).toBe(true);
    });
    listens.mockRestore();
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.useFakeTimers();
    try {
      // A pull starts (the reconnect retry) and is still on its way when the network goes.
      await act(async () => {
        window.dispatchEvent(new Event('online'));
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(pulls).toBe(2);
      onLine.mockReturnValue(false);
      act(() => {
        window.dispatchEvent(new Event('offline'));
      });
      expect(screen.getByText(/^Offline since/)).toBeDefined();
      await act(async () => {
        answer({ ok: true, rows: 0 });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByText(/^Offline since/)).toBeDefined();
    } finally {
      vi.useRealTimers();
      onLine.mockRestore();
    }
  });

  it('when the network comes back, retries the pull until one succeeds and shows online', async () => {
    let online = false;
    const f = fakeCounter({
      pull: () => Promise.resolve(online ? { ok: true, rows: 0 } : { ok: false, reason: 'offline' }),
      push: () => Promise.resolve(online ? PUSHED : OFFLINE_PUSH),
    });
    show(f.counter);
    expect(await screen.findByText(/^Offline since/)).toBeDefined();
    // From here the clock moves only when the test says, so a busy machine can't change the retry schedule.
    vi.useFakeTimers();
    try {
      // The browser says online before the connection really works: the first pull still fails.
      await act(async () => {
        window.dispatchEvent(new Event('online'));
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(screen.queryByText(en.status.online)).toBeNull();
      online = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(screen.getByText(en.status.online)).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the counter screen (W1-03)', () => {
  const result = (code: string, over: Partial<SearchResult> = {}): SearchResult => ({
    id: code,
    code,
    name: `PART ${code}`,
    variant: null,
    spec: null,
    oem: null,
    vehicle: null,
    brand: null,
    category: null,
    origin: null,
    unit: null,
    vehicles: [],
    bin: null,
    status: 'active',
    price: 450000,
    rank: 4,
    fraction: false,
    stock: [],
    ...over,
  });
  const unlocked = async (counter: Counter) => {
    show(counter);
    fireEvent.click(await screen.findByRole('button', { name: /Asif Khan/ }));
    enterPin('4831');
    return screen.findByRole('combobox');
  };
  it('searches as you type and shows code, name, OEM, vehicle, bin and the price in rupees', async () => {
    const searched: string[] = [];
    const { counter } = fakeCounter({
      search: (text) => {
        searched.push(text);
        return Promise.resolve([
          result('BRPD001', {
            name: 'BRAKE PADS FRONT COROLLA',
            variant: 'FRONT',
            oem: '04465-02220',
            vehicle: { make: 'TOYOTA', model: 'COROLLA', yearFrom: 2009, yearTo: 2014 },
            bin: 'R3-B2',
          }),
          result('BRPD003', { status: 'dormant', price: null }),
        ]);
      },
    });
    const box = await unlocked(counter);
    fireEvent.change(box, { target: { value: 'pads corolla' } });
    const options = await screen.findAllByRole('option');
    expect(searched).toEqual(['pads corolla']);
    expect(options[0]!.textContent).toContain('BRAKE PADS FRONT COROLLA');
    expect(options[0]!.textContent).toContain('OEM 04465-02220');
    expect(options[0]!.textContent).toContain('TOYOTA COROLLA 2009–2014');
    expect(options[0]!.textContent).toContain('Bin R3-B2');
    expect(plain(options[0]!.textContent)).toContain('Rs 4,500');
    expect(options[1]!.textContent).toContain(en.item.status.dormant);
    expect(options[1]!.textContent).toContain(en.search.noPrice);
  });

  it("shows one Stock column, the Shop's: amber when only the Godown has it, with its number on hover (W1-27, W2-59)", async () => {
    const stock = (shop: number, godown: number) => [
      { locationId: 'l-shop', name: 'Shop', kind: 'shop' as const, qty: toQty(shop) },
      { locationId: 'l-godown', name: 'Godown', kind: 'storage' as const, qty: toQty(godown) },
    ];
    const { counter } = fakeCounter({
      search: () =>
        Promise.resolve([
          result('A1', { stock: stock(8000, 4000) }),
          result('B2', { stock: stock(0, 6000) }),
          result('C3', { stock: stock(-2000, 0) }),
          result('D4', { stock: stock(0, 0) }),
          result('E5', { fraction: true, stock: stock(4500, 10000) }),
        ]),
    });
    const box = await unlocked(counter);
    fireEvent.change(box, { target: { value: 'pads' } });
    const options = await screen.findAllByRole('option');
    expect(screen.getByText(en.search.stockHead)).toBeDefined();
    expect(screen.queryByText('Shop · Godown')).toBeNull();
    const cell = (i: number) => within(options[i]!).getByTestId('stock');
    expect(options.map((_, i) => cell(i).textContent)).toEqual(['8', '0', '-2', '0', '4.5']);
    expect(cell(0).title).toBe('Shop 8 · Godown 4');
    expect(cell(0).className).not.toMatch(/text-(warn|destructive|muted)/);
    // None in the Shop, some in the Godown: send someone to the godown.
    expect(cell(1).className).toMatch(/text-warn/);
    expect(cell(1).title).toBe('Shop 0 · Godown 6');
    expect(cell(2).className).toMatch(/text-destructive/);
    expect(cell(3).className).toMatch(/text-muted-foreground/);
  });

  it('shows no stock column before the locations have come', async () => {
    const { counter } = fakeCounter({ search: () => Promise.resolve([result('A1')]) });
    const box = await unlocked(counter);
    fireEvent.change(box, { target: { value: 'pads' } });
    const [option] = await screen.findAllByRole('option');
    expect(within(option!).queryByTestId('stock')).toBeNull();
  });

  it('moves the selection with the arrow keys, F2 goes back to the search, Esc clears it', async () => {
    const { counter } = fakeCounter({ search: () => Promise.resolve([result('A1'), result('B2')]) });
    const box = await unlocked(counter);
    fireEvent.change(box, { target: { value: 'part' } });
    await screen.findAllByRole('option');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]!.getAttribute('aria-selected')).toBe('true');
    expect(box.getAttribute('aria-activedescendant')).toBe('results-1');
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(window, { key: 'F2' });
    expect(document.activeElement).toBe(box);
    fireEvent.keyDown(box, { key: 'Escape' });
    expect((box as HTMLInputElement).value).toBe('');
    expect(screen.queryAllByRole('option')).toEqual([]);
  });

  it('never shows an older answer over a newer one', async () => {
    const answers = new Map<string, (r: SearchResult[]) => void>();
    const { counter } = fakeCounter({
      search: (text) => new Promise((resolve) => answers.set(text, resolve)),
    });
    const box = await unlocked(counter);
    fireEvent.change(box, { target: { value: 'b' } });
    fireEvent.change(box, { target: { value: 'br' } });
    answers.get('br')!([result('NEW1')]);
    expect((await screen.findAllByRole('option'))[0]!.textContent).toContain('NEW1');
    answers.get('b')!([result('OLD1')]);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      expect.stringContaining('NEW1'),
    ]);
  });

  it('shows the first catalog load until it is complete, then the search', async () => {
    let status = { items: 1200, ready: false };
    const { counter } = fakeCounter({ catalog: () => Promise.resolve(status) });
    show(counter);
    fireEvent.click(await screen.findByRole('button', { name: /Asif Khan/ }));
    enterPin('4831');
    expect(await screen.findByText(i18n.t('catalog.loading', { count: 1200 }))).toBeDefined();
    expect(screen.queryByRole('combobox')).toBeNull();
    status = { items: 19552, ready: true };
    expect(await screen.findByRole('combobox', {}, { timeout: 3000 })).toBeDefined();
  });

  it('Alt+L locks the counter', async () => {
    const { counter } = fakeCounter();
    await unlocked(counter);
    fireEvent.keyDown(window, { key: 'l', altKey: true });
    expect(await screen.findByText(en.unlock.title)).toBeDefined();
  });
});

describe('the bill (W1-05, POS spec §10–§11)', () => {
  const part = (code: string, name: string): BillItem => ({
    itemId: code,
    code,
    name,
    variant: null,
    spec: null,
    list: 100000 as Money,
    floor: 90000 as Money,
    allowsFraction: false,
  });
  const ITEMS: Record<string, BillItem> = {
    BRPD001: {
      itemId: 'BRPD001',
      code: 'BRPD001',
      name: 'BRAKE PADS FRONT COROLLA',
      variant: 'FRONT',
      spec: null,
      list: 450000 as Money,
      floor: 400000 as Money,
      allowsFraction: false,
      unit: 'PCS',
      bin: 'A-03',
    },
    HOSE001: {
      itemId: 'HOSE001',
      code: 'HOSE001',
      name: 'FUEL HOSE',
      variant: null,
      spec: null,
      list: 20000 as Money,
      floor: 18000 as Money,
      allowsFraction: true,
    },
    BULB009: {
      itemId: 'BULB009',
      code: 'BULB009',
      name: 'BULB H4',
      variant: null,
      spec: null,
      list: null,
      floor: null,
      allowsFraction: false,
    },
    // Codes that start with the keys of a bill line (W2-80).
    PLUG001: part('PLUG001', 'IGNITION SET'),
    QTRG001: part('QTRG001', 'QUARTER GLASS'),
    DOOR001: part('DOOR001', 'OUTER HANDLE'),
  };
  const MECHANIC: Record<string, Money> = { BRPD001: 427500 as Money };
  const priceIn = (id: string, tier: string | null): Money | null =>
    tier === 't-mech' ? (MECHANIC[id] ?? ITEMS[id]!.list) : ITEMS[id]!.list;
  const manager = staff({ id: 'm1', fullName: 'Tariq Manager', shortCode: '41', pinVerifier: '4321' });
  const role = (template: 'manager' | 'salesman'): RoleGrant => ({
    ...ROLE_TEMPLATES[template],
    branchId: null,
  });

  const billCounter = (over: Partial<Counter> = {}) => {
    const bills = new Map<string, OpenBill>();
    const held: HeldBill[] = [];
    const deleted: { id: string; approvedBy: string; reason: string | null; note: string | null }[] = [];
    /** Which bill each printed pick list is of, by the number of the step that printed it (W2-72). */
    const papers = new Map<string, string>();
    const paperOf = (id: string) => {
      const number = `C01-P${String(papers.size + 1).padStart(6, '0')}`;
      papers.set(number, id);
      return number;
    };
    /** Held and on nobody's screen. */
    const waiting = () => held.filter((h) => h.open === null);
    const put = (userId: string, open: OpenBill, label: string | null, pickList = false, prices = true) => {
      const at = new Date().toISOString();
      const { held: from, ...bill } = open;
      const before = held.find((h) => h.id === from?.id);
      const h: HeldBill = {
        id: before?.id ?? `held-${held.length + 1}-${Date.now()}`,
        label: label?.trim() || null,
        heldAt: before?.heldAt ?? at,
        heldBy: before?.heldBy ?? userId,
        heldOn: 'C01',
        contentOn: 'C01',
        lineCount: billLineCount(bill.bill),
        total: saleTotal(bill.bill, 100 as Money).total,
        pickListAt: pickList ? at : (before?.pickListAt ?? null),
        open: null,
        bill: pickList ? { ...bill, pickListPrices: prices } : bill,
      };
      if (before) held[held.indexOf(before)] = h;
      else held.unshift(h);
      bills.delete(userId);
      return h;
    };
    /** A bill with lines is held first; without `swap`, or over a marked return, nothing opens. */
    const makeRoom = (userId: string, swap: boolean) => {
      const open = bills.get(userId);
      const sold = open ? billLineCount(open.bill) : 0;
      if (sold === 0 && open?.bill.returns)
        return Promise.reject(new DomainError('return_open', 'a return is open'));
      if (open && sold > 0) {
        if (!swap) return Promise.reject(new DomainError('bill_open', 'open bill'));
        put(userId, open, open.held?.label ?? null);
      }
      return null;
    };
    const f = fakeCounter({
      staff: () => Promise.resolve([staff(), manager]),
      grants: (id) => Promise.resolve([role(id === 'm1' ? 'manager' : 'salesman')]),
      tiers: () =>
        Promise.resolve([
          { id: 't-retail', code: 'RETAIL', name: 'Retail', isDefault: true },
          { id: 't-mech', code: 'MECHANIC', name: 'Mechanic', isDefault: false },
        ]),
      search: (text, opts) =>
        Promise.resolve(
          Object.values(ITEMS)
            .filter((i) => `${i.code} ${i.name}`.toLowerCase().includes(text.trim().toLowerCase()))
            .map((i) => ({
              id: i.itemId,
              code: i.code,
              name: i.name,
              variant: i.variant,
              spec: i.spec,
              oem: null,
              vehicle: null,
              brand: null,
              category: null,
              origin: null,
              unit: null,
              vehicles: [],
              bin: null,
              status: 'active',
              price: priceIn(i.itemId, opts?.tierId ?? null),
              rank: 1 as const,
              fraction: false,
              stock: [],
            })),
        ),
      billItem: (id, tier) => Promise.resolve(ITEMS[id] ? { ...ITEMS[id], list: priceIn(id, tier) } : null),
      tierPrices: (ids, tier) =>
        Promise.resolve(Object.fromEntries(ids.map((id) => [id, priceIn(id, tier)]))),
      openBill: (u) => Promise.resolve(bills.get(u) ?? null),
      saveOpenBill: (u, b) => {
        bills.set(u, b);
        return Promise.resolve();
      },
      clearOpenBill: (u) => {
        // A recalled bill goes back as it was.
        const from = held.find((h) => h.id === bills.get(u)?.held?.id);
        if (from) from.open = null;
        bills.delete(u);
        return Promise.resolve();
      },
      // Held bills as the worker keeps them (db/held.ts): the branch's, newest first; an open one stays in the list.
      holdBill: ({ userId, label, pickList, prices }) => {
        const bill = bills.get(userId);
        if (!bill || billLineCount(bill.bill) === 0)
          return Promise.reject(new DomainError('empty_bill', 'nothing to hold'));
        const h = put(userId, bill, label, pickList, prices);
        return Promise.resolve({ ...h, number: paperOf(h.id) });
      },
      heldByNumber: (number) => {
        const h = held.find((x) => x.id === papers.get(number));
        return Promise.resolve(h ? { status: 'held', held: h } : { status: 'unknown' });
      },
      heldBills: () => Promise.resolve([...held]),
      openHeld: ({ id, userId, swap }) => {
        const h = held.find((x) => x.id === id);
        if (!h) return Promise.reject(new DomainError('not_found', 'gone'));
        const refused = makeRoom(userId, swap);
        if (refused) return refused;
        h.open = { by: userId, on: 'C01', at: new Date().toISOString(), here: true };
        const bill = {
          ...h.bill,
          held: { id, openingId: `opening-${id}`, baseId: `base-${id}`, label: h.label },
        };
        bills.set(userId, bill);
        return Promise.resolve({ ok: true, bill, steps: [] });
      },
      openOver: ({ userId, bill, swap }) => {
        const refused = makeRoom(userId, swap);
        if (refused) return refused;
        bills.set(userId, bill);
        return Promise.resolve();
      },
      deleteHeld: ({ id, approvedBy, reason, note }) => {
        const i = held.findIndex((h) => h.id === id);
        if (i < 0) return Promise.reject(new DomainError('not_found', 'gone'));
        deleted.push({ id, approvedBy, reason, note });
        held.splice(i, 1);
        return Promise.resolve();
      },
      markPickListPrinted: (id) => {
        const h = held.find((x) => x.id === id);
        if (!h) return Promise.resolve(null);
        h.pickListAt = new Date().toISOString();
        return Promise.resolve(paperOf(id));
      },
      ...over,
    });
    return { ...f, bills, held, waiting, deleted, papers };
  };

  const unlockAs = async (name: RegExp, pin: string) => {
    fireEvent.click(await screen.findByRole('button', { name }));
    enterPin(pin);
    return screen.findByRole('combobox');
  };
  const total = () => plain(screen.queryByTestId('bill-total')?.textContent);
  // `hidden`: an open dialog hides the page from the accessibility tree, and the lines are still checked behind it.
  const lines = () =>
    within(screen.getByRole('grid', { name: en.keys.lines, hidden: true }))
      .getAllByRole('row', { hidden: true })
      .filter((r) => r.hasAttribute('aria-selected') && !r.dataset['testid']?.startsWith('returned-'));
  type Field = 'qty' | 'price' | 'discount';
  /** A line's box (W2-59 part B): its quantity, its price or its discount. */
  const lineBox = (line: number, field: Field) =>
    within(lines()[line]!).getByRole<HTMLInputElement>('textbox', {
      name: (n) => n.startsWith(i18n.t(`line.${field}`, { item: '' })),
      hidden: true,
    });
  const inBoxes = (line: number) =>
    (['qty', 'price', 'discount'] as const).map((f) => lineBox(line, f).value);
  /** Types over what a box shows, as the first key after focus does, then presses Enter. */
  const typeIn = (el: HTMLElement, value: string, then: string | null = 'Enter') => {
    act(() => el.focus());
    fireEvent.change(el, { target: { value } });
    if (then) fireEvent.keyDown(el, { key: then });
  };
  /** `P` or `Q` on the selected line, the value, Enter. */
  const byKey = (k: 'p' | 'q', value: string) => {
    key(k);
    expect((document.activeElement as HTMLElement).tagName).toBe('INPUT');
    typeIn(document.activeElement as HTMLElement, value);
  };
  /** The approval on top, once it lists who may approve and one of them has the keys (W2-59 part D). */
  const approval = async () => {
    const dialog = await screen.findByRole('dialog', { name: en.approval.title });
    await waitFor(() => expect(document.activeElement?.parentElement?.getAttribute('role')).toBe('group'));
    return within(dialog);
  };
  /** The manager approves: their short code picks them, then a reason other than the first, and their own PIN. */
  const approveAs = async (reason: string | null, pin = '4321') => {
    const dialog = await approval();
    fireEvent.keyDown(document.activeElement!, { key: '4' });
    fireEvent.keyDown(document.activeElement!, { key: '1' });
    if (reason) fireEvent.change(dialog.getByLabelText(en.approval.reason), { target: { value: reason } });
    enterApprovalPin(pin);
  };
  const enterApprovalPin = (pin: string) => {
    fireEvent.change(screen.getByLabelText(en.approval.pin), { target: { value: pin } });
    fireEvent.submit(screen.getByLabelText(en.approval.pin).closest('form')!);
  };
  /** `Esc` until the pop-up on top is gone: in its first moment it doesn't hear it yet, and a person presses again. */
  const escape = async () => {
    const top = screen.getAllByRole('dialog').at(-1)!;
    await waitFor(() => {
      if (top.isConnected) fireEvent.keyDown(document.activeElement ?? top, { key: 'Escape' });
      expect(top.isConnected).toBe(false);
    });
  };
  /** The same over another pop-up: the one below has the keys again. */
  const back = async (below: string | RegExp) => {
    await escape();
    return within(await screen.findByRole('dialog', { name: below }));
  };
  const add = async (box: HTMLElement, text: string) => {
    fireEvent.change(box, { target: { value: text } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect((box as HTMLInputElement).value).toBe(''));
  };
  const billPanel = () => screen.getByRole('region', { name: en.bill.title });
  /** What the last key came to, in the bottom bar (W2-59). */
  const notices = () => within(screen.getByRole('contentinfo', { name: en.keys.actions, hidden: true }));
  /** The walk-in's phone on the bill (W2-59 part B). */
  const phoneBox = () => screen.getByRole<HTMLInputElement>('textbox', { name: en.bill.phone, hidden: true });
  /** A key where the focus is. As in a browser, Enter in a box submits its form unless the key was used for something. */
  const key = (k: string, extra: Record<string, unknown> = {}) => {
    const at = document.activeElement ?? document.body;
    const unused = fireEvent.keyDown(at, { key: k, ...extra });
    if (unused && k === 'Enter' && at instanceof HTMLInputElement && at.form) fireEvent.submit(at.form);
    return unused;
  };
  /** When the last of `keysAt` came: each call starts a second later, whatever the clock says. */
  let clock = 0;
  /** Keys where the focus is, `every` ms apart by their own time: a box takes what it does not refuse. */
  const keysAt = (
    keys: string | readonly string[],
    every: number,
    shift: (k: string) => boolean = () => false,
    repeat = false,
  ) => {
    clock = Math.max(clock, performance.now()) + 1000 - every;
    for (const k of keys) {
      const el = document.activeElement ?? document.body;
      const e = createEvent.keyDown(el, { key: k, shiftKey: shift(k), repeat });
      clock += every;
      Object.defineProperty(e, 'timeStamp', { value: clock });
      if (fireEvent(el, e) && el instanceof HTMLInputElement)
        fireEvent.change(el, {
          target: { value: el.value.slice(0, el.selectionStart!) + k + el.value.slice(el.selectionEnd!) },
        });
    }
  };
  /** A label as the shop's scanner sends it, without its Enter: a few ms a key, capitals with Shift. */
  const scan = (code: string) => keysAt(code, 5, (k) => /[A-Z]/.test(k));
  /** Keys as a person presses them, one after another. */
  const byHand = (...keys: string[]) => keysAt(keys, 150);
  const shiftD = () => keysAt('D', 150, () => true);
  const action = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}`) });

  it('Enter adds the selected result at the tier price; 3* adds three; the same item again joins its line', async () => {
    const { counter } = billCounter();
    show(counter);
    const box = await unlockAs(/Asif Khan/, '4831');
    expect(await screen.findByText(en.bill.empty)).toBeDefined();
    await add(box, 'brpd');
    expect(total()).toBe('Rs 4,500');
    await add(box, '3*brpd');
    expect(lines()).toHaveLength(1);
    expect(lineBox(0, 'qty').value).toBe('4');
    expect(total()).toBe('Rs 18,000');
  });

  it('a scan (the code then Enter at once) adds the exact match before the results are shown', async () => {
    const { counter } = billCounter();
    show(counter);
    const box = await unlockAs(/Asif Khan/, '4831');
    fireEvent.change(box, { target: { value: 'HOSE001' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(total()).toBe('Rs 200'));
  });

  it('Tab moves to the lines: + − change the quantity, Q sets it, Del removes, a letter goes back to search', async () => {
    const { counter } = billCounter();
    show(counter);
    const box = await unlockAs(/Asif Khan/, '4831');
    await add(box, 'brpd');
    await add(box, '1.5*hose');
    expect(lineBox(1, 'qty').value).toBe('1.5');
    fireEvent.keyDown(box, { key: 'Tab' });
    await waitFor(() => expect(document.activeElement).toBe(billPanel()));
    // The line just added is the selected one.
    expect(lines()[1]!.getAttribute('aria-selected')).toBe('true');
    key('ArrowUp');
    key('+');
    expect(lineBox(0, 'qty').value).toBe('2');
    key('-');
    expect(lineBox(0, 'qty').value).toBe('1');
    key('ArrowDown');
    byKey('q', '2.25');
    expect(lineBox(1, 'qty').value).toBe('2.25');
    expect(total()).toBe('Rs 4,950');
    await waitFor(() => expect(document.activeElement).toBe(billPanel()));
    key('Delete');
    expect(lines()).toHaveLength(1);
    key('b');
    expect(document.activeElement).toBe(box);
    expect((box as HTMLInputElement).value).toBe('b');
  });

  it('a whole-unit item refuses a fraction and says why', async () => {
    const { counter } = billCounter();
    show(counter);
    const box = await unlockAs(/Asif Khan/, '4831');
    await add(box, 'brpd');
    fireEvent.keyDown(box, { key: 'Tab' });
    await waitFor(() => expect(document.activeElement).toBe(billPanel()));
    byKey('q', '1.5');
    expect(notices().getByRole('alert').textContent).toBe(en.error.invalid_quantity);
    // The cursor stays to put it right; Esc leaves the line as it was.
    expect(document.activeElement).toBe(lineBox(0, 'qty'));
    key('Escape');
    expect(lineBox(0, 'qty').value).toBe('1');
    expect(document.activeElement).toBe(billPanel());
  });

  it('a price within the rules needs nobody; below the floor asks an approver, whose wrong PIN counts', async () => {
    const f = billCounter();
    show(f.counter);
    const box = await unlockAs(/Asif Khan/, '4831');
    await add(box, 'brpd');
    fireEvent.keyDown(box, { key: 'Tab' });
    await waitFor(() => expect(document.activeElement).toBe(billPanel()));
    byKey('p', '4,200');
    expect(inBoxes(0)).toEqual(['1', '4,200', '']);
    expect(screen.queryByText(en.approval.title)).toBeNull();

    await waitFor(() => expect(document.activeElement).toBe(billPanel()));
    byKey('p', '3800');
    expect(await screen.findByText(en.approval.title)).toBeDefined();
    expect(screen.getByText(en.approval.below_floor)).toBeDefined();
    expect(plain(lines()[0]!.textContent)).toContain(en.bill.needsApproval);

    // What is asked, and for how much (W2-59 part D).
    const asked = (await approval()).getByTestId('approval-amount');
    expect(plain(asked.textContent)).toBe('Rs 3,800');
    expect(plain(asked.closest('dl')!.textContent)).toBe(
      'ItemBRAKE PADS FRONT COROLLAList priceRs 4,500FloorRs 4,000Price askedRs 3,800',
    );

    // Only who may approve is offered (W2-22); a wrong manager PIN counts towards the manager's lock.
    await approveAs(null, '0000');
    expect(
      await screen.findByText(i18n.t('approval.wrong', { count: 4, name: 'Tariq Manager' })),
    ).toBeDefined();
    expect(await f.counter.getPinState('m1')).toEqual({ failures: 1, locked: false });

    // "Other" needs a note; then the right PIN approves (Enter), and the line says who and why.
    const reason = screen.getByLabelText(en.approval.reason);
    fireEvent.change(reason, { target: { value: 'other' } });
    enterApprovalPin('4321');
    expect(await screen.findByText(en.approval.noteRequired)).toBeDefined();
    fireEvent.change(reason, { target: { value: 'customer_bargain' } });
    enterApprovalPin('4321');
    await waitFor(() => expect(screen.queryByText(en.approval.title)).toBeNull());
    expect(plain(lines()[0]!.textContent)).toContain('Approved by Tariq Manager · Customer bargain');
    expect(await f.counter.getPinState('m1')).toEqual({ failures: 0, locked: false });
    expect(f.bills.get('u1')!.bill.lines[0]!.approval).toMatchObject({
      kind: 'below_floor',
      requestedBy: 'u1',
      approvedBy: 'm1',
      reason: 'customer_bargain',
    });
  });

  it('below the floor lists only who may approve it: the manager, not the salesman (W2-22)', async () => {
    const f = billCounter();
    show(f.counter);
    const box = await unlockAs(/Asif Khan/, '4831');
    await add(box, 'brpd');
    fireEvent.keyDown(box, { key: 'Tab' });
    await waitFor(() => expect(document.activeElement).toBe(billPanel()));
    byKey('p', '3800');
    expect(await screen.findByText(en.approval.below_floor)).toBeDefined();
    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByRole('button', { name: /Tariq Manager/ })).toBeDefined();
    expect(dialog.queryByRole('button', { name: /Asif Khan/ })).toBeNull();
  });

  it('an item without a price is added with a typed one and an approval', async () => {
    const { counter } = billCounter();
    show(counter);
    const box = await unlockAs(/Asif Khan/, '4831');
    fireEvent.change(box, { target: { value: 'bulb' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.change(await screen.findByLabelText(en.price.label), { target: { value: '650' } });
    fireEvent.click(action(en.price.action));
    expect(await screen.findByText(en.approval.title)).toBeDefined();
    expect(total()).toBe('Rs 650');
  });

  it('F7 moves the bill to another tier: lines at list take its price', async () => {
    const { counter } = billCounter();
    show(counter);
    const box = await unlockAs(/Asif Khan/, '4831');
    await add(box, 'brpd');
    key('F7');
    const tiers = within(await screen.findByRole('radiogroup', { name: en.tier.title }));
    expect(tiers.getByRole('radio', { checked: true }).textContent).toBe('1Retail');
    // One click picks it (W2-59 part C).
    fireEvent.click(tiers.getByRole('radio', { name: /Mechanic/ }));
    await waitFor(() => expect(total()).toBe('Rs 4,275'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(i18n.t('bill.tierPrices', { tier: 'Mechanic' }))).toBeDefined();
    // ↓ and ↑ only move; Enter uses it.
    key('F7');
    const list = await screen.findByRole('radiogroup', { name: en.tier.title });
    fireEvent.keyDown(list, { key: 'ArrowUp' });
    expect(total()).toBe('Rs 4,275');
    fireEvent.keyDown(list, { key: 'Enter' });
    await waitFor(() => expect(total()).toBe('Rs 4,500'));
  });

  it('Shift+D gives a bill discount, as an amount or a percent', async () => {
    const { counter } = billCounter();
    show(counter);
    const box = await unlockAs(/Asif Khan/, '4831');
    await add(box, '2*brpd');
    fireEvent.keyDown(box, { key: 'Tab' });
    await waitFor(() => expect(document.activeElement).toBe(billPanel()));
    shiftD();
    const box5 = await screen.findByLabelText(en.discount.label);
    fireEvent.change(box5, { target: { value: '5 5' } });
    // What is wrong is said beside the label, and only on Enter (W2-59 part C).
    expect(screen.queryByText(en.error.invalid_number)).toBeNull();
    fireEvent.click(action(en.discount.action));
    expect(screen.getByText(en.error.invalid_number)).toBeDefined();
    fireEvent.change(box5, { target: { value: '5%' } });
    expect(plain(screen.getByTestId('discount-off').textContent)).toBe('-Rs 450');
    expect(plain(screen.getByTestId('discount-total').textContent)).toBe('Rs 8,550');
    expect(total()).toBe('Rs 9,000');
    fireEvent.click(action(en.discount.action));
    await waitFor(() => expect(total()).toBe('Rs 8,550'));
    expect(screen.queryByText(en.approval.title)).toBeNull();
    // An emptied box takes it off again.
    shiftD();
    fireEvent.change(await screen.findByLabelText(en.discount.label), { target: { value: '' } });
    fireEvent.click(action(en.discount.action));
    await waitFor(() => expect(total()).toBe('Rs 9,000'));
  });

  it('the bill waits for the same person after a lock; another person starts with their own', async () => {
    const { counter } = billCounter();
    show(counter);
    const box = await unlockAs(/Asif Khan/, '4831');
    await add(box, 'brpd');
    key('l', { altKey: true });
    await screen.findByText(en.unlock.title);
    await unlockAs(/Tariq Manager/, '4321');
    expect(await screen.findByText(en.bill.empty)).toBeDefined();
    key('l', { altKey: true });
    await unlockAs(/Asif Khan/, '4831');
    await waitFor(() => expect(total()).toBe('Rs 4,500'));
  });

  it('Alt+C asks, then clears the bill', async () => {
    const f = billCounter();
    show(f.counter);
    const box = await unlockAs(/Asif Khan/, '4831');
    await add(box, 'brpd');
    key('c', { altKey: true });
    await screen.findByText(en.clear.title);
    fireEvent.click(action(en.clear.action));
    expect(await screen.findByText(en.bill.empty)).toBeDefined();
    expect(f.bills.has('u1')).toBe(false);
  });

  describe('hold and recall (POS-08, POS spec §17, W1-12)', () => {
    const plainText = (el: Element | null) => plain(el?.textContent);
    const recallList = () => screen.getByRole('listbox', { name: en.recall.title });

    it('F8 holds the bill with a label and leaves an empty one; Shift+F8 and Enter bring it back as it was', async () => {
      const f = billCounter();
      show(f.counter);
      const box = await unlockAs(/Asif Khan/, '4831');
      await add(box, '2*brpd');
      key('F8');
      fireEvent.change(await screen.findByLabelText(en.hold.label), { target: { value: '  Blue Suzuki ' } });
      fireEvent.click(action(en.hold.action));
      expect(await screen.findByText(en.bill.empty)).toBeDefined();
      expect(screen.getByText(/Bill held: Blue Suzuki/)).toBeDefined();
      expect(f.held.map((h) => h.label)).toEqual(['Blue Suzuki']);
      // The count is read again from the counter's database, so it follows the empty bill by a moment.
      expect(await screen.findByRole('button', { name: /^Recall\s*1/ })).toBeDefined();
      key('F8', { shiftKey: true });
      await waitFor(() => expect(plainText(recallList())).toContain('Blue Suzuki'));
      expect(plainText(recallList())).toContain('Rs 9,000');
      key('Enter');
      await waitFor(() => expect(total()).toBe('Rs 9,000'));
      expect(f.waiting()).toEqual([]);
      expect(f.bills.get('u1')?.bill.lines).toHaveLength(1);
    });

    it('an empty bill is not held, and says why', async () => {
      const f = billCounter();
      show(f.counter);
      await unlockAs(/Asif Khan/, '4831');
      await screen.findByText(en.bill.empty);
      key('F8');
      expect(await screen.findByText(en.hold.empty)).toBeDefined();
      expect(screen.queryByLabelText(en.hold.label)).toBeNull();
    });

    it('recalling over a bill with lines holds that one first: one Enter, and the pop-up says so (W2-59)', async () => {
      const f = billCounter();
      show(f.counter);
      const box = await unlockAs(/Asif Khan/, '4831');
      await add(box, 'brpd');
      key('F8');
      await screen.findByLabelText(en.hold.label);
      fireEvent.click(action(en.hold.action));
      await screen.findByText(en.bill.empty);
      await add(box, 'hose');
      key('F8', { shiftKey: true });
      await waitFor(() => expect(plainText(recallList())).toContain('Rs 4,500'));
      expect(screen.getByText(en.recall.holdsFirst)).toBeDefined();
      expect(action(en.recall.swapAction)).toBeDefined();
      expect(total()).toBe('Rs 200');
      key('Enter');
      await waitFor(() => expect(total()).toBe('Rs 4,500'));
      expect(screen.getByText(en.recall.held)).toBeDefined();
      expect(f.waiting().map((h) => h.bill.bill.lines[0]?.unitPrice)).toEqual([20000]);
    });

    it('Print a pick list starts unticked; ticked, the hold prints the list once, after it (W2-28, D-140)', async () => {
      const f = billCounter();
      const lists: PickListJob[] = [];
      f.counter.printPickList = (job) => void lists.push(job);
      show(f.counter);
      const box = await unlockAs(/Asif Khan/, '4831');
      await add(box, '2*brpd');
      await add(box, 'hose');
      key('F8');
      const tick = await screen.findByRole<HTMLInputElement>('checkbox', { name: en.hold.pickList });
      expect(tick.checked).toBe(false);
      expect(action(en.hold.action)).toBeDefined();
      fireEvent.click(tick);
      expect(action(en.hold.actionPickList)).toBeDefined();
      fireEvent.change(screen.getByLabelText(en.hold.label), { target: { value: 'White Corolla, bay 2' } });
      fireEvent.click(action(en.hold.actionPickList));
      expect(await screen.findByText(/White Corolla, bay 2 · pick list printed/)).toBeDefined();
      expect(lists).toHaveLength(1);
      expect(lists[0]).toMatchObject({
        // The hold's own number is its barcode (W2-72).
        number: 'C01-P000001',
        label: 'White Corolla, bay 2',
        sellerName: 'Asif Khan',
        // Read from the counter's items when it prints.
        racks: { BRPD001: 'A-03', HOSE001: null },
      });
      expect(lists[0]!.bill.bill.lines.map((l) => l.itemId)).toEqual(['BRPD001', 'HOSE001']);
      expect(f.held[0]!.pickListAt).not.toBeNull();

      // The next hold starts unticked again, and prints nothing.
      await add(box, 'brpd');
      key('F8');
      const again = await screen.findByRole<HTMLInputElement>('checkbox', { name: en.hold.pickList });
      expect(again.checked).toBe(false);
      fireEvent.click(action(en.hold.action));
      await screen.findByText(en.bill.empty);
      expect(lists).toHaveLength(1);
      expect(f.held.map((h) => h.pickListAt === null)).toEqual([true, false]);
    });

    it('the recall list shows when a pick list was printed, and Alt+K prints one again (W2-28)', async () => {
      const f = billCounter();
      const lists: PickListJob[] = [];
      f.counter.printPickList = (job) => void lists.push(job);
      show(f.counter);
      const box = await unlockAs(/Asif Khan/, '4831');
      await add(box, 'brpd');
      key('F8');
      fireEvent.change(await screen.findByLabelText(en.hold.label), { target: { value: 'Civic, bay 1' } });
      fireEvent.click(action(en.hold.action));
      await screen.findByText(en.bill.empty);
      expect(lists).toHaveLength(0);
      key('F8', { shiftKey: true });
      await waitFor(() => expect(plainText(recallList())).toContain('Civic, bay 1'));
      expect(plainText(recallList())).not.toContain('Pick list');
      key('k', { altKey: true });
      await waitFor(() => expect(lists).toHaveLength(1));
      // Its barcode holds this print's own number, not the hold's (W2-72).
      expect(lists[0]).toMatchObject({
        number: 'C01-P000002',
        label: 'Civic, bay 1',
        racks: { BRPD001: 'A-03' },
      });
      await waitFor(() => expect(plainText(recallList())).toMatch(/Pick list \d/));
      // Still held: printing the list recalls nothing.
      expect(f.held).toHaveLength(1);
      expect(f.bills.has('u1')).toBe(false);
    });

    // The pick list with prices (W2-73, D-182).
    describe('prices on the pick list', () => {
      const counterOf = (over: Partial<Counter> = {}) => {
        const f = billCounter({
          checkout: () =>
            Promise.resolve({ increment: 100, methods: [], known: [], labourLimit: 1000000 } as never),
          ...over,
        });
        const lists: PickListJob[] = [];
        f.counter.printPickList = (job) => void lists.push(job);
        show(f.counter);
        return { f, lists };
      };
      const tick = async (label: string) =>
        fireEvent.click(await screen.findByRole('checkbox', { name: label }));
      /** Holds what is on screen under a name, with a pick list. */
      const holdWithList = async (label: string, prices = true) => {
        key('F8');
        await tick(en.hold.pickList);
        if (!prices) await tick(en.hold.showPrices);
        fireEvent.change(screen.getByLabelText(en.hold.label), { target: { value: label } });
        fireEvent.click(action(en.hold.actionPickList));
        await screen.findByText(en.bill.empty);
      };
      const printAgain = async (label: string) => {
        key('F8', { shiftKey: true });
        await waitFor(() => expect(plainText(recallList())).toContain(label));
        key('k', { altKey: true });
      };

      it('the list gets the bill’s own figures, and Alt+K prints them again', async () => {
        const { lists } = counterOf();
        const box = await unlockAs(/Asif Khan/, '4831');
        await add(box, '2*brpd');
        await holdWithList('White Corolla');
        expect(lists).toHaveLength(1);
        expect(lists[0]!.prices).toMatchObject({
          figures: {
            lines: [{ rate: 450000, discount: null, amount: 900000 }],
            subtotal: 900000,
            total: 900000,
          },
          money: { currency: 'PKR' },
        });
        await printAgain('White Corolla');
        await waitFor(() => expect(lists).toHaveLength(2));
        expect(lists[1]!.prices).toEqual(lists[0]!.prices);
      });

      it('without Show prices it has none, and Alt+K prints it the same way', async () => {
        const { lists } = counterOf();
        const box = await unlockAs(/Asif Khan/, '4831');
        await add(box, 'brpd');
        await holdWithList('White Corolla', false);
        expect(lists.map((l) => l.prices)).toEqual([null]);
        await printAgain('White Corolla');
        await waitFor(() => expect(lists).toHaveLength(2));
        expect(lists[1]!.prices).toBeNull();
        // Chosen so, not refused: nothing is said about it.
        expect(screen.queryByText(en.pickList.withoutPrices)).toBeNull();
      });

      it('a bill held without a pick list prints one with prices', async () => {
        const { lists } = counterOf();
        const box = await unlockAs(/Asif Khan/, '4831');
        await add(box, 'brpd');
        key('F8');
        fireEvent.change(await screen.findByLabelText(en.hold.label), { target: { value: 'Civic' } });
        fireEvent.click(action(en.hold.action));
        await screen.findByText(en.bill.empty);
        await printAgain('Civic');
        await waitFor(() => expect(lists).toHaveLength(1));
        expect(lists[0]!.prices?.figures.total).toBe(450000);
      });

      it('a price nobody has approved never prints: Show prices is off, and Alt+K says why', async () => {
        const { f, lists } = counterOf();
        const box = await unlockAs(/Asif Khan/, '4831');
        await add(box, 'brpd');
        fireEvent.keyDown(box, { key: 'Tab' });
        await waitFor(() => expect(document.activeElement).toBe(billPanel()));
        byKey('p', '3500');
        await approval();
        await escape();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        key('F8');
        await tick(en.hold.pickList);
        expect(screen.getByText(en.hold.pricesWait)).toBeDefined();
        fireEvent.change(screen.getByLabelText(en.hold.label), { target: { value: 'Civic' } });
        fireEvent.click(action(en.hold.actionPickList));
        await screen.findByText(en.bill.empty);
        expect(f.held).toHaveLength(1);
        expect(lists.map((l) => l.prices)).toEqual([null]);
        await printAgain('Civic');
        expect(await screen.findByText(en.pickList.withoutPrices)).toBeDefined();
        expect(lists.map((l) => l.prices)).toEqual([null, null]);
      });

      it('goes by the limit of who held it, whoever prints the list', async () => {
        const { f, lists } = counterOf({
          grants: (id) =>
            Promise.resolve([
              id === 'm1'
                ? role('manager')
                : { ...role('salesman'), limits: { maxDiscountBp: 500, voidWindow: 'none' } },
            ]),
        });
        const box = await unlockAs(/Asif Khan/, '4831');
        await add(box, 'brpd');
        await holdWithList('Civic');
        // Rs 300 off Rs 4,500: more than the salesman may give, not more than the manager may.
        const heldAt4200By = (sellerId: string) => {
          const h = f.held[0]!;
          const lines = h.bill.bill.lines.map((l) => ({ ...l, unitPrice: 420000 as Money }));
          f.held[0] = { ...h, bill: { ...h.bill, bill: { ...h.bill.bill, sellerId, lines } } };
        };
        heldAt4200By('m1');
        await printAgain('Civic');
        await waitFor(() => expect(lists).toHaveLength(2));
        expect(lists[1]!.prices?.figures.lines).toMatchObject([{ rate: 450000, discount: 30000 }]);
        await escape();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        heldAt4200By('u1');
        await printAgain('Civic');
        await waitFor(() => expect(lists).toHaveLength(3));
        expect(lists[2]!.prices).toBeNull();
      });
    });

    // Bug (staging CI, 2026-12-05): Enter pressed right after Alt+K, while the list was still being marked printed,
    // was dropped without a word and the recall list stayed open. It waits for the mark now, then recalls.
    it('Enter right after Alt+K recalls the bill once its pick list is marked printed (W2-28)', async () => {
      const f = billCounter();
      const lists: PickListJob[] = [];
      f.counter.printPickList = (job) => void lists.push(job);
      let marked: (() => void) | null = null;
      const mark = f.counter.markPickListPrinted.bind(f.counter);
      f.counter.markPickListPrinted = (id, userId) =>
        new Promise((done) => {
          marked = () => void mark(id, userId).then(done);
        });
      show(f.counter);
      const box = await unlockAs(/Asif Khan/, '4831');
      await add(box, 'brpd');
      key('F8');
      fireEvent.change(await screen.findByLabelText(en.hold.label), { target: { value: 'Civic, bay 1' } });
      fireEvent.click(action(en.hold.action));
      await screen.findByText(en.bill.empty);
      key('F8', { shiftKey: true });
      await waitFor(() => expect(plainText(recallList())).toContain('Civic, bay 1'));
      key('k', { altKey: true });
      await waitFor(() => expect(marked).not.toBeNull());
      // The step is written before its list prints: the paper needs its number (W2-72, rule 6).
      expect(lists).toHaveLength(0);
      key('Enter');
      marked!();
      await waitFor(() => expect(total()).toBe('Rs 4,500'));
      expect(lists).toHaveLength(1);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(f.waiting()).toHaveLength(0);
    });

    it('Alt+K on a bill that is over by then prints nothing, and says so (W2-72)', async () => {
      const { f } = await withOwner();
      const lists: PickListJob[] = [];
      f.counter.printPickList = (job) => void lists.push(job);
      f.counter.markPickListPrinted = () => Promise.resolve(null);
      await openList();
      key('k', { altKey: true });
      expect(await screen.findByText(en.hold.error.not_found)).toBeDefined();
      expect(lists).toEqual([]);
    });

    // The printed time is a round tag (W2-28 mockup, owner, 2026-12-05). Printing again and deleting are buttons in the
    // bill's own row, so the bar has only Cancel (Esc) and Recall (Enter) (W2-59 part D, D-169).
    it('the recall list shows the printed time as a tag, and each bill’s buttons in its row (W2-28, W2-59)', async () => {
      const f = billCounter();
      f.counter.printPickList = () => undefined;
      show(f.counter);
      const box = await unlockAs(/Asif Khan/, '4831');
      await add(box, 'brpd');
      key('F8');
      fireEvent.click(await screen.findByRole('checkbox', { name: en.hold.pickList }));
      fireEvent.click(action(en.hold.actionPickList));
      await screen.findByText(en.bill.empty);
      key('F8', { shiftKey: true });
      const dialog = await screen.findByRole('dialog', { name: en.recall.title });
      const tag = await within(dialog).findByText(/^Pick list \d/);
      expect(tag.dataset.slot).toBe('tag');
      expect(tag.className).toMatch(/rounded-full/);
      expect(within(dialog).getByText(en.recall.help)).toBeDefined();
      const bar = dialog.querySelector<HTMLElement>('[data-slot="dialog-footer"]')!;
      expect([...bar.querySelectorAll('kbd')].map((k) => k.textContent)).toEqual(['Esc', 'Enter']);
      const row = within(within(dialog).getByRole('option'));
      expect(row.getAllByRole('button').map((b) => b.title)).toEqual([
        en.recall.printAgainTip,
        en.recall.deleteTip,
      ]);
    });

    /** An owner beside the salesman, and a bill held under a name: what W2-71's tests start from. */
    const withOwner = async (over: Partial<Counter> = {}) => {
      const owner = staff({ id: 'o1', fullName: 'Rashid Owner', shortCode: '9', pinVerifier: '1111' });
      const f = billCounter({
        staff: () => Promise.resolve([staff(), manager, owner]),
        grants: (id) =>
          Promise.resolve([
            id === 'o1'
              ? { ...ROLE_TEMPLATES.owner, branchId: null }
              : role(id === 'm1' ? 'manager' : 'salesman'),
          ]),
        ...over,
      });
      show(f.counter);
      const box = await unlockAs(/Asif Khan/, '4831');
      await add(box, 'brpd');
      key('F8');
      fireEvent.change(await screen.findByLabelText(en.hold.label), { target: { value: 'Blue Suzuki' } });
      fireEvent.click(action(en.hold.action));
      await screen.findByText(en.bill.empty);
      return { f, box };
    };
    const openList = async () => {
      key('F8', { shiftKey: true });
      await waitFor(() => expect(plainText(recallList())).toContain('Blue Suzuki'));
    };
    const recalled = async () => {
      await openList();
      key('Enter');
      await waitFor(() => expect(total()).toBe('Rs 4,500'));
    };
    const byOwner = (pin = '1111') => {
      fireEvent.keyDown(document.activeElement!, { key: '9' });
      enterApprovalPin(pin);
    };

    it('Del asks an owner’s PIN and a reason, offers only owners, and the list stays (W2-71)', async () => {
      const { f } = await withOwner();
      await openList();
      key('Delete');
      const ask = within(await screen.findByRole('dialog', { name: en.heldDelete.title }));
      expect(plainText(screen.getByRole('dialog', { name: en.heldDelete.title }))).toContain('Blue Suzuki');
      expect(await ask.findByRole('button', { name: /Rashid Owner/ })).toBeDefined();
      expect(ask.queryByRole('button', { name: /Tariq Manager/ })).toBeNull();
      expect(ask.queryByRole('button', { name: /Asif Khan/ })).toBeNull();
      byOwner('0000');
      expect(await ask.findByRole('alert')).toBeDefined();
      expect(f.held).toHaveLength(1);
      fireEvent.change(ask.getByLabelText(en.approval.reason), { target: { value: 'parts_did_not_fit' } });
      enterApprovalPin('1111');
      expect(await screen.findByText(en.recall.empty)).toBeDefined();
      expect(f.deleted).toMatchObject([{ approvedBy: 'o1', reason: 'parts_did_not_fit', note: null }]);
      expect(screen.getByText(/Held bill deleted: Blue Suzuki/)).toBeDefined();
    });

    it('Clear on a recalled bill puts it back as it was; F8 keeps the changes under its name (W2-71)', async () => {
      const { f, box } = await withOwner();
      await recalled();
      expect(screen.getByRole('button', { name: new RegExp(`^${en.bill.putBackAction}`) })).toBeDefined();
      await add(box, 'hose');
      expect(total()).toBe('Rs 4,700');
      fireEvent.keyDown(window, { key: 'c', altKey: true });
      expect(await screen.findByText(en.clear.putBack.body)).toBeDefined();
      fireEvent.click(action(en.clear.putBack.action));
      await screen.findByText(en.bill.empty);
      await waitFor(() => expect(f.waiting().map((h) => h.lineCount)).toEqual([1]));
      expect(await screen.findByRole('button', { name: /^Recall\s*1/ })).toBeDefined();

      await recalled();
      await waitFor(() => expect(screen.queryByRole('button', { name: /^Recall\s*1/ })).toBeNull());
      await add(box, 'hose');
      key('F8');
      expect((await screen.findByLabelText<HTMLInputElement>(en.hold.label)).value).toBe('Blue Suzuki');
      fireEvent.click(action(en.hold.action));
      await screen.findByText(en.bill.empty);
      expect(f.waiting().map((h) => [h.label, h.lineCount])).toEqual([['Blue Suzuki', 2]]);
    });

    it('parts may come off a recalled bill, but never the last one (W2-71)', async () => {
      const { box } = await withOwner();
      await recalled();
      await add(box, 'hose');
      const off = (i: number) =>
        fireEvent.click(within(lines()[i]!).getByRole('button', { name: /^(Remove|Delete)/ }));
      off(1);
      await waitFor(() => expect(lines()).toHaveLength(1));
      off(0);
      expect(await screen.findByText(en.recall.lastLine)).toBeDefined();
      expect(lines()).toHaveLength(1);
    });

    it('a bill open on a counter with no contact takes an owner’s PIN (W2-71)', async () => {
      const { f } = await withOwner();
      const openHeld = f.counter.openHeld.bind(f.counter);
      const asked: (string | null)[] = [];
      f.counter.openHeld = (req) => {
        asked.push(req.approvedBy);
        if (req.approvedBy !== null) return openHeld(req);
        const held = {
          ...f.held[0]!,
          open: { by: 'm1', on: 'C02', at: new Date().toISOString(), here: false },
        };
        return Promise.resolve({ ok: false, problem: 'needs_owner', held });
      };
      await openList();
      key('Enter');
      const ask = await screen.findByRole('dialog', { name: en.heldTake.title });
      expect(plainText(ask)).toContain('C02');
      expect(plainText(ask)).toContain('Tariq Manager');
      expect(within(ask).queryByLabelText(en.approval.reason)).toBeNull();
      await within(ask).findByRole('button', { name: /Rashid Owner/ });
      byOwner();
      await waitFor(() => expect(total()).toBe('Rs 4,500'));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(asked).toEqual([null, 'o1']);
    });

    it('says who has it open, and that the internet is needed for another counter’s (W2-71)', async () => {
      const { f } = await withOwner();
      const elsewhere = {
        ...f.held[0]!,
        contentOn: 'C03',
        open: { by: 'm1', on: 'C02', at: new Date().toISOString(), here: false },
      };
      f.counter.openHeld = () => Promise.resolve({ ok: false, problem: 'open_elsewhere', held: elsewhere });
      await openList();
      key('Enter');
      const refused = await screen.findByText(/This bill is open on C02 \(Tariq Manager\)/);
      expect(refused.getAttribute('role')).toBe('alert');
      f.counter.openHeld = () =>
        Promise.resolve({ ok: false, problem: 'needs_internet', held: { ...elsewhere, open: null } });
      key('Enter');
      expect(await screen.findByText(/This bill was held on C03\. Without the internet/)).toBeDefined();
      expect(total()).toBe('Rs 0');
    });

    it('asks about prices that changed since: Enter keeps the held ones, the other button takes today’s (W2-71)', async () => {
      const { f, box } = await withOwner();
      f.counter.tierPrices = (ids) =>
        Promise.resolve(Object.fromEntries(ids.map((id) => [id, 510000 as Money])));
      await recalled();
      const ask = await screen.findByRole('dialog', { name: en.prices.title });
      expect(plainText(ask)).toContain('Rs 4,500Rs 5,100');
      fireEvent.click(within(ask).getByRole('button', { name: new RegExp(en.prices.keep) }));
      await waitFor(() => expect(document.activeElement).toBe(box));
      expect(total()).toBe('Rs 4,500');

      fireEvent.keyDown(window, { key: 'c', altKey: true });
      await screen.findByText(en.clear.putBack.body);
      fireEvent.click(action(en.clear.putBack.action));
      await screen.findByText(en.bill.empty);
      await recalled();
      fireEvent.click(await screen.findByRole('button', { name: en.prices.today }));
      await waitFor(() => expect(total()).toBe('Rs 5,100'));
      expect(f.bills.get('u1')?.held).toBeDefined();
    });

    // The barcode of a printed pick list (W2-72, D-181): scanned in the search box, its bill opens by Recall's rules.
    describe('a scanned pick list', () => {
      const PAPER = 'C01-P000001';
      const search = () => screen.getByRole<HTMLInputElement>('combobox');
      /** A scanner: the keys, then Enter. */
      const scan = (text: string) => {
        fireEvent.change(search(), { target: { value: text } });
        fireEvent.keyDown(search(), { key: 'Enter' });
      };
      const theirs = (f: ReturnType<typeof billCounter>, over: Partial<HeldBill> = {}) => ({
        ...f.held[0]!,
        contentOn: 'C03',
        open: { by: 'm1', on: 'C02', at: new Date().toISOString(), here: false },
        ...over,
      });
      /** Answers the scan when the test says so. */
      const slowly = (f: ReturnType<typeof billCounter>) => {
        const ask = f.counter.heldByNumber.bind(f.counter);
        let go: () => void = () => undefined;
        f.counter.heldByNumber = (number) =>
          new Promise((done) => {
            go = () => void ask(number).then(done);
          });
        return () => act(() => Promise.resolve(go()));
      };

      it('opens its bill at once and says which; the search is empty and has the keys', async () => {
        const { f, box } = await withOwner();
        scan(PAPER.toLowerCase());
        await waitFor(() => expect(total()).toBe('Rs 4,500'));
        expect(await screen.findByText('Held bill opened: Blue Suzuki')).toBeDefined();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(search().value).toBe('');
        expect(document.activeElement).toBe(box);
        expect(f.waiting()).toEqual([]);
        // Every paper of the bill, on its own screen now: it stays.
        scan(PAPER);
        expect(await screen.findByText(en.recall.scan.onScreen)).toBeDefined();
        expect(total()).toBe('Rs 4,500');
      });

      it('holds the bill that is open first, as Recall does', async () => {
        const { f, box } = await withOwner();
        await add(box, 'hose');
        scan(PAPER);
        await waitFor(() => expect(total()).toBe('Rs 4,500'));
        expect(await screen.findByText(en.recall.held)).toBeDefined();
        expect(f.waiting().map((h) => h.bill.bill.lines[0]?.itemId)).toEqual(['HOSE001']);
      });

      it('says who has it open, and changes nothing on the screen', async () => {
        const { f, box } = await withOwner();
        await add(box, 'hose');
        f.counter.openHeld = () => Promise.resolve({ ok: false, problem: 'open_elsewhere', held: theirs(f) });
        scan(PAPER);
        expect(await screen.findByText(/This bill is open on C02 \(Tariq Manager\)/)).toBeDefined();
        expect(total()).toBe('Rs 200');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(search().value).toBe('');
        // The next part goes on the bill that is there.
        await add(box, 'brpd');
        expect(total()).toBe('Rs 4,700');
      });

      it('says that it was billed and on which bill, deleted, unknown, or out of reach', async () => {
        const { f } = await withOwner();
        const cases = [
          [{ status: 'billed', saleNumber: 'C01-S000412' }, /billed already: C01-S000412\./],
          [{ status: 'billed', saleNumber: null }, /^This bill has been billed already\.$/],
          [{ status: 'deleted' }, en.recall.problem.deleted],
          [{ status: 'unknown' }, en.recall.scan.unknown],
          [{ status: 'no_answer', printedOn: 'C03' }, /can only be looked up on C03, which printed it/],
        ] as const;
        for (const [found, says] of cases) {
          f.counter.heldByNumber = () => Promise.resolve(found);
          scan(PAPER);
          expect(await screen.findByText(says)).toBeDefined();
          expect(total()).toBe('Rs 0');
        }
      });

      it('billed on another counter, which this one hears only now: it still says on which bill', async () => {
        const { f } = await withOwner();
        const ask = f.counter.heldByNumber.bind(f.counter);
        f.counter.openHeld = () => {
          f.counter.heldByNumber = () => Promise.resolve({ status: 'billed', saleNumber: 'C02-S000009' });
          return Promise.resolve({ ok: false, problem: 'billed', held: null });
        };
        expect((await ask(PAPER)).status).toBe('held');
        scan(PAPER);
        expect(await screen.findByText(/billed already: C02-S000009\./)).toBeDefined();
      });

      it('what Recall asks first is asked in the list, on that bill: a counter with no contact', async () => {
        const { f } = await withOwner();
        const openHeld = f.counter.openHeld.bind(f.counter);
        const asked: boolean[] = [];
        f.counter.openHeld = (req) => {
          asked.push(req.warned);
          return req.warned
            ? openHeld(req)
            : Promise.resolve({ ok: false, problem: 'holder_offline', held: theirs(f, { open: null }) });
        };
        scan(PAPER);
        const dialog = await screen.findByRole('dialog', { name: en.recall.title });
        const row = await within(dialog).findByRole('option', { selected: true });
        expect(plainText(row)).toContain('is offline and may have this bill open');
        fireEvent.submit(within(dialog).getByRole('combobox').closest('form')!);
        await waitFor(() => expect(total()).toBe('Rs 4,500'));
        expect(asked).toEqual([false, true]);
      });

      it('one that somebody else has open on this counter: the list asks before it is taken over', async () => {
        const { f } = await withOwner();
        f.held[0]!.open = { by: 'm1', on: 'C01', at: new Date().toISOString(), here: true };
        scan(PAPER);
        const dialog = await screen.findByRole('dialog', { name: en.recall.title });
        const row = await within(dialog).findByRole('option', { selected: true });
        expect(plainText(row)).toContain('Take it over from Tariq Manager?');
        expect(total()).toBe('Rs 0');
        fireEvent.submit(within(dialog).getByRole('combobox').closest('form')!);
        await waitFor(() => expect(total()).toBe('Rs 4,500'));
      });

      it('one open on a counter with no contact: an owner’s PIN over the list, and Esc leaves the list', async () => {
        const { f } = await withOwner();
        f.counter.openHeld = () => Promise.resolve({ ok: false, problem: 'needs_owner', held: theirs(f) });
        scan(PAPER);
        const ask = await screen.findByRole('dialog', { name: en.heldTake.title });
        await within(ask).findByRole('button', { name: /Rashid Owner/ });
        const list = await back(en.recall.title);
        expect(await list.findByRole('option', { selected: true })).toBeDefined();
        expect(total()).toBe('Rs 0');
      });

      it('asks about prices that changed since, as Recall does', async () => {
        const { f } = await withOwner();
        f.counter.tierPrices = (ids) =>
          Promise.resolve(Object.fromEntries(ids.map((id) => [id, 510000 as Money])));
        scan(PAPER);
        expect(plainText(await screen.findByRole('dialog', { name: en.prices.title }))).toContain(
          'Rs 4,500Rs 5,100',
        );
      });

      it('parts scanned while it is opening wait, and go on it: never on the bill before', async () => {
        const { f, box } = await withOwner();
        await add(box, 'hose');
        const answer = slowly(f);
        scan(PAPER);
        expect(await screen.findByText(en.recall.scan.opening)).toBeDefined();
        scan('hose');
        scan('2*brpd');
        expect(search().value).toBe('');
        // No other action meanwhile, and Tab keeps the keys in the search.
        key('F9');
        key('F8');
        fireEvent.keyDown(box, { key: 'Tab' });
        expect(document.activeElement).toBe(box);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(total()).toBe('Rs 200');
        // Half of the next scan is in the box when the bill opens: it stays whole.
        fireEvent.change(box, { target: { value: 'hos' } });
        await answer();
        await waitFor(() => expect(total()).toBe('Rs 13,700'));
        expect(search().value).toBe('hos');
        expect(f.waiting().map((h) => h.lineCount)).toEqual([1]);
        scan('hose');
        await waitFor(() => expect(total()).toBe('Rs 13,900'));
      });

      it('a part that waited and has no price, isn’t found or can’t be read is named: nothing is lost unseen', async () => {
        const { f } = await withOwner();
        const answer = slowly(f);
        scan(PAPER);
        for (const text of ['bulb', 'zzz', 'broken', 'hose']) scan(text);
        const find = f.counter.search.bind(f.counter);
        f.counter.search = (text, opts) =>
          text === 'broken' ? Promise.reject(new Error('disk')) : find(text, opts);
        await answer();
        expect(
          await screen.findByText('Not added to this bill: bulb, zzz, broken. Scan again.'),
        ).toBeDefined();
        expect(total()).toBe('Rs 4,700');
        // The search is itself again.
        scan('hose');
        await waitFor(() => expect(total()).toBe('Rs 4,900'));
      });

      it('one that does not open takes nothing with it: the parts scanned meanwhile are on no bill', async () => {
        const { f, box } = await withOwner();
        await add(box, 'hose');
        f.counter.heldByNumber = () => Promise.resolve({ status: 'deleted' });
        const answer = slowly(f);
        scan(PAPER);
        scan('brpd');
        await answer();
        expect(await screen.findByText(en.recall.problem.deleted)).toBeDefined();
        expect(total()).toBe('Rs 200');
      });

      it('two pick lists one after the other: each is held as the next opens', async () => {
        const { f, box } = await withOwner();
        await add(box, 'hose');
        key('F8');
        fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${en.hold.action}`) }));
        await screen.findByText(en.bill.empty);
        const answer = slowly(f);
        scan(PAPER);
        scan('C01-P000002');
        await answer();
        await waitFor(() => expect(total()).toBe('Rs 4,500'));
        await answer();
        await waitFor(() => expect(total()).toBe('Rs 200'));
        expect(f.waiting().map((h) => h.label)).toEqual(['Blue Suzuki']);
      });

      it('scanned in the recall list it opens the same way', async () => {
        await withOwner();
        await openList();
        const dialog = screen.getByRole('dialog', { name: en.recall.title });
        const field = within(dialog).getByRole('combobox');
        fireEvent.change(field, { target: { value: PAPER } });
        fireEvent.submit(field.closest('form')!);
        await waitFor(() => expect(total()).toBe('Rs 4,500'));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(await screen.findByText('Held bill opened: Blue Suzuki')).toBeDefined();
        await waitFor(() => expect(document.activeElement).toBe(search()));
      });

      it('in the recall list, what can’t be opened is said below, and the list is gone', async () => {
        const { f } = await withOwner();
        f.counter.heldByNumber = () => Promise.resolve({ status: 'unknown' });
        await openList();
        const field = within(screen.getByRole('dialog')).getByRole('combobox');
        fireEvent.change(field, { target: { value: 'C02-P000007' } });
        fireEvent.submit(field.closest('form')!);
        expect(await screen.findByText(en.recall.scan.unknown)).toBeDefined();
        expect(screen.queryByRole('dialog')).toBeNull();
      });

      it('a scan that lands in a price box opens the bill, and the price stays (W2-59)', async () => {
        const { box } = await withOwner();
        await add(box, 'hose');
        const price = lineBox(0, 'price');
        act(() => price.focus());
        // The first letter is a scan: the search has the keys from here.
        fireEvent.keyDown(price, { key: 'C' });
        expect(search().value).toBe('C');
        expect(document.activeElement).toBe(box);
        scan(PAPER);
        await waitFor(() => expect(total()).toBe('Rs 4,500'));
      });

      it('a part that looks almost like one is a part, asked for nowhere else', async () => {
        const { f, box } = await withOwner();
        const ask = vi.spyOn(f.counter, 'heldByNumber');
        for (const text of ['C01-S000001', 'C01-P00001', `2*${PAPER}`]) scan(text);
        await add(box, 'brpd');
        expect(total()).toBe('Rs 4,500');
        expect(ask).not.toHaveBeenCalled();
      });
    });
  });

  describe('Stock position (W2-48, D-157)', () => {
    const BOUGHT = '2026-11-28T10:15:00.000Z';
    const costs = (ids: string[]) =>
      Promise.resolve(
        ids.includes('BRPD001') ? { BRPD001: { cost: 385000 as Money, boughtAt: BOUGHT } } : {},
      );
    const position = () => screen.findByRole('dialog', { name: en.position.title });

    it('Alt+I opens it on the search text: Retail on a Mechanic bill, the cost price behind C, Enter adds at the bill’s tier', async () => {
      const { counter } = billCounter({ costPrices: costs });
      show(counter);
      const box = await unlockAs(/Asif Khan/, '4831');
      await add(box, 'hose');
      key('F7');
      fireEvent.click(await screen.findByRole('radio', { name: /Mechanic/ }));
      await waitFor(() => expect(total()).toBe('Rs 200'));
      fireEvent.change(box, { target: { value: 'brpd' } });
      await screen.findAllByRole('option');
      fireEvent.keyDown(window, { key: 'i', altKey: true });
      const dialog = await position();
      expect(within(dialog).getByRole<HTMLInputElement>('combobox', { name: en.position.search }).value).toBe(
        'brpd',
      );
      const [row] = await within(dialog).findAllByRole('option');
      // Owner answer 4: the sale price is always Retail, whatever the bill's tier.
      expect(plain(within(row!).getByTestId('sale').textContent)).toBe('Rs 4,500');
      await waitFor(() => expect(within(row!).getByTestId('cost').textContent).toBe('•••'));
      key('ArrowDown');
      key('c');
      expect(plain(within(row!).getByTestId('cost').textContent)).toBe('Rs 3,850');
      key('Enter');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      // Added at the bill's tier: Mechanic's 4,275 with the hose's 200.
      await waitFor(() => expect(total()).toBe('Rs 4,475'));
    });

    it('from a bill line it opens on that line’s item; the bottom bar shows it', async () => {
      const { counter } = billCounter({ costPrices: costs });
      show(counter);
      const box = await unlockAs(/Asif Khan/, '4831');
      expect(screen.getByRole('button', { name: new RegExp(en.keys.position) })).toBeDefined();
      await add(box, 'brpd');
      await add(box, 'hose');
      fireEvent.keyDown(box, { key: 'Tab' });
      key('ArrowUp');
      fireEvent.keyDown(window, { key: 'i', altKey: true });
      const dialog = await position();
      expect(within(dialog).getByRole<HTMLInputElement>('combobox', { name: en.position.search }).value).toBe(
        'BRPD001',
      );
      const [row] = await within(dialog).findAllByRole('option');
      expect(row!.getAttribute('aria-selected')).toBe('true');
      expect(row!.textContent).toContain('BRPD001');
      key('Escape');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('a role without pos.cost.view has no Cost price column', async () => {
      const { counter } = billCounter({
        costPrices: costs,
        grants: () => Promise.resolve([{ ...role('salesman'), permissions: ['pos.sale.create'] }]),
      });
      show(counter);
      const box = await unlockAs(/Asif Khan/, '4831');
      fireEvent.change(box, { target: { value: 'brpd' } });
      await screen.findAllByRole('option');
      fireEvent.keyDown(window, { key: 'i', altKey: true });
      const dialog = await position();
      await within(dialog).findAllByRole('option');
      expect(within(dialog).queryByText(en.position.cost)).toBeNull();
      expect(within(dialog).queryByTestId('cost')).toBeNull();
    });
  });

  describe('the frame (W2-59 part A, D-169)', () => {
    const start = async (over: Partial<Counter> = {}) => {
      const f = billCounter(over);
      show(f.counter);
      const box = await unlockAs(/Asif Khan/, '4831');
      return { ...f, box };
    };
    const bar = () => within(screen.getByRole('contentinfo', { name: en.keys.actions }));
    const more = () => screen.queryByRole('group', { name: en.more.title });
    const results = async (box: HTMLElement, text: string) => {
      fireEvent.change(box, { target: { value: text } });
      const list = await screen.findByRole('listbox', { name: en.search.results });
      return within(list).findAllByRole('option');
    };

    it('one click adds the item, and a double click adds it once; the cursor stays in the search', async () => {
      const { box } = await start();
      fireEvent.click((await results(box, '2*brpd'))[0]!);
      await waitFor(() => expect(total()).toBe('Rs 9,000'));
      await waitFor(() => expect((box as HTMLInputElement).value).toBe(''));
      expect(lineBox(0, 'qty').value).toBe('2');
      expect(document.activeElement).toBe(box);
      const [row] = await results(box, 'hose');
      fireEvent.click(row!);
      fireEvent.click(row!);
      fireEvent.doubleClick(row!);
      await waitFor(() => expect(total()).toBe('Rs 9,200'));
      await act(() => new Promise((r) => setTimeout(r, 20)));
      expect(total()).toBe('Rs 9,200');
      expect(document.activeElement).toBe(box);
    });

    // Staff double-click today: on an item with no price, the second click lands beside the pop-up the first opened.
    it('a double click on an item with no price leaves its price pop-up open', async () => {
      const { box } = await start();
      const [row] = await results(box, 'bulb');
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        fireEvent.click(row!);
        expect(await screen.findByLabelText(en.price.label)).toBeDefined();
        await act(() => new Promise((r) => setTimeout(r, 0)));
        vi.setSystemTime(Date.now() + 200);
        fireEvent.pointerDown(document.body);
        fireEvent.click(document.body);
        expect(screen.queryByLabelText(en.price.label)).not.toBeNull();
        // Later, a click beside it closes it, as with any pop-up.
        vi.setSystemTime(Date.now() + 2000);
        fireEvent.pointerDown(document.body);
        fireEvent.click(document.body);
        await waitFor(() => expect(screen.queryByLabelText(en.price.label)).toBeNull());
      } finally {
        vi.useRealTimers();
      }
    });

    it('F1 opens More, and each entry does what its key does', async () => {
      const { box } = await start();
      const entries: [string, string][] = [
        [en.keys.tier, en.tier.title],
        [en.health.title, en.health.title],
      ];
      for (const [entry, title] of entries) {
        fireEvent.keyDown(window, { key: 'F1' });
        fireEvent.click(within(more()!).getByRole('button', { name: new RegExp(`^${entry}`) }));
        await screen.findByRole('dialog', { name: title });
        expect(more()).toBeNull();
        await escape();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() => expect(document.activeElement).toBe(box));
      }
      // The button does the same, and says whether it is open.
      const button = bar().getByRole('button', { name: new RegExp(`^${en.keys.more}`) });
      expect(button.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(button);
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(within(more()!).getByText(en.more.lineKeys)).toBeDefined();
      // Find bill and Void have their own buttons (W2-64).
      expect(
        within(more()!)
          .getAllByRole('button')
          .map((b) => b.getAttribute('aria-keyshortcuts')),
      ).toEqual(['F7', 'Alt+S']);
      fireEvent.click(button);
      expect(more()).toBeNull();
      expect(document.activeElement).toBe(box);
    });

    it('Clear shows its key, like the buttons beside it', async () => {
      await start();
      const group = screen.getByRole('group', { name: en.bill.actions });
      const clear = within(group).getByRole('button', { name: new RegExp(`^${en.bill.clearAction}`) });
      expect(within(clear).getByText('Alt+C')).toBeDefined();
    });

    it('F1, Esc and typing close More; Esc leaves the search as it was, and its keys still work', async () => {
      const { box } = await start();
      await results(box, 'brpd');
      const open = () => {
        fireEvent.keyDown(box, { key: 'F1' });
        expect(more()).not.toBeNull();
      };
      open();
      fireEvent.keyDown(box, { key: 'F1' });
      expect(more()).toBeNull();
      open();
      fireEvent.keyDown(box, { key: 'Escape' });
      expect(more()).toBeNull();
      expect((box as HTMLInputElement).value).toBe('brpd');
      open();
      fireEvent.keyDown(box, { key: 'Enter' });
      await waitFor(() => expect(total()).toBe('Rs 4,500'));
      expect(more()).toBeNull();
      open();
      // Alt alone is on its way to a key: More stays to be read.
      fireEvent.keyDown(box, { key: 'Alt', altKey: true });
      expect(more()).not.toBeNull();
      fireEvent.keyDown(box, { key: 'v', altKey: true });
      expect(await screen.findByRole('dialog', { name: en.void.title })).toBeDefined();
      expect(more()).toBeNull();
    });

    it('the bottom bar has four buttons, each doing what its key does', async () => {
      const { box } = await start({
        checkout: () =>
          Promise.resolve({
            increment: 100,
            timeZone: 'Asia/Karachi',
            cutoffHour: 4,
            methods: [],
            labourLimit: 0,
          } as never),
      });
      expect(
        bar()
          .getAllByRole('button')
          .map((b) => plain(b.textContent)),
      ).toEqual([
        'More F1',
        'Return F3',
        'Recall Shift+F8',
        'Stock position Alt+I',
        'Find bill Alt+P',
        'Void Alt+V',
      ]);
      for (const [entry, title] of [
        [en.keys.return, en.return.title],
        [en.keys.recall, en.recall.title],
        [en.keys.position, en.position.title],
        [en.keys.findBill, en.findBill.title],
        [en.keys.void, en.void.title],
      ] as const) {
        const button = bar().getByRole('button', { name: new RegExp(`^${entry}`) });
        // The mouse never takes the keys from the search, so the pop-up gives them back to it.
        expect(fireEvent.mouseDown(button)).toBe(false);
        fireEvent.click(button);
        await screen.findByRole('dialog', { name: title });
        await escape();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() => expect(document.activeElement).toBe(box));
      }
    });

    it('the bill has buttons for its discount, labour, hold and clear, off while it is empty, and Add customer', async () => {
      const { box } = await start({
        checkout: () => Promise.resolve({ increment: 100, methods: [], labourLimit: 0 } as never),
      });
      const buttons = () => within(screen.getByRole('group', { name: en.bill.actions }));
      const button = (label: string) =>
        buttons()
          .getAllByRole<HTMLButtonElement>('button')
          .find((b) => b.textContent.startsWith(label))!;
      const off = () =>
        buttons()
          .getAllByRole<HTMLButtonElement>('button')
          .map((b) => b.disabled);
      // Labour alone can start a bill.
      expect(off()).toEqual([true, false, true, true]);
      await add(box, 'brpd');
      expect(off()).toEqual([false, false, false, false]);
      for (const [open, title] of [
        [() => button(en.bill.discountAction), en.discount.title],
        [() => button(en.bill.labourAction), en.labour.title],
        [() => button(en.bill.holdAction), en.hold.title],
        [() => button(en.bill.clearAction), en.clear.title],
        [() => screen.getByRole('button', { name: `${en.bill.addCustomer} F4` }), en.customer.title],
      ] as const) {
        fireEvent.click(open());
        await screen.findByRole('dialog', { name: title });
        await escape();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      }
    });

    it('an empty bill says how to start one', async () => {
      await start();
      expect(await within(billPanel()).findByText(en.bill.empty)).toBeDefined();
      expect(within(billPanel()).getByText(en.bill.emptyHelp)).toBeDefined();
    });

    it('a red message stays until the next key or click, but not the rest of a scan or a held key', async () => {
      const { box } = await start();
      await within(billPanel()).findByText(en.bill.empty);
      vi.useFakeTimers();
      try {
        fireEvent.keyDown(box, { key: 'F8' });
        const message = bar().getByRole('alert');
        expect(message.textContent).toBe(en.hold.empty);
        act(() => void vi.advanceTimersByTime(300));
        fireEvent.keyDown(box, { key: 'F2' });
        expect(bar().queryByRole('alert')).not.toBeNull();
        act(() => void vi.advanceTimersByTime(60_000));
        expect(bar().queryByRole('alert')).not.toBeNull();
        fireEvent.keyDown(box, { key: 'F2' });
        expect(bar().queryByRole('alert')).toBeNull();
        fireEvent.keyDown(box, { key: 'F8' });
        act(() => void vi.advanceTimersByTime(1000));
        fireEvent.pointerDown(document.body);
        expect(bar().queryByRole('alert')).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('a green message goes after 4 seconds, whatever is typed meanwhile', async () => {
      const { box } = await start();
      await add(box, 'brpd');
      key('F8');
      const label = await screen.findByLabelText(en.hold.label);
      vi.useFakeTimers();
      try {
        fireEvent.submit(label.closest('form')!);
        await act(() => vi.advanceTimersByTimeAsync(0));
        expect(bar().getByRole('status').textContent).toMatch(/^Bill held: /);
        await act(() => vi.advanceTimersByTimeAsync(3000));
        fireEvent.keyDown(box, { key: 'F2' });
        expect(bar().queryByRole('status')).not.toBeNull();
        await act(() => vi.advanceTimersByTimeAsync(1100));
        expect(bar().queryByRole('status')).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('a bill that can’t be saved keeps its warning in the bar, whatever is pressed', async () => {
      const { box } = await start({ saveOpenBill: () => Promise.reject(new Error('disk full')) });
      await add(box, 'brpd');
      expect((await bar().findByRole('alert')).textContent).toBe(en.bill.saveFailed);
      await act(() => new Promise((r) => setTimeout(r, 900)));
      fireEvent.keyDown(box, { key: 'F2' });
      fireEvent.pointerDown(document.body);
      expect(bar().getByRole('alert').textContent).toBe(en.bill.saveFailed);
    });
  });

  describe('the lines and their boxes (W2-59 part B, D-169)', () => {
    const start = async (items: string[], over: Partial<Counter> = {}) => {
      const f = billCounter(over);
      show(f.counter);
      const search = await unlockAs(/Asif Khan/, '4831');
      for (const item of items) await add(search, item);
      return { ...f, search: search as HTMLInputElement };
    };
    const button = (line: number, name: 'less' | 'more' | 'delete') =>
      within(lines()[line]!).getByRole('button', {
        name: (n) => n.startsWith(i18n.t(`line.${name}`, { item: '' })),
      });
    /** One key as the keyboard sends it: into the box unless the box refuses it. */
    const press = (el: HTMLInputElement, k: string) => {
      if (fireEvent.keyDown(el, { key: k }))
        fireEvent.change(el, {
          target: { value: el.value.slice(0, el.selectionStart!) + k + el.value.slice(el.selectionEnd!) },
        });
    };
    const pause = () => act(() => new Promise((r) => setTimeout(r, 70)));

    // W2-79 (D-188): a discount is only what somebody typed as one, and it comes off the price in the box.
    it('a price and a discount stand apart; the discount takes rupees off the line or a percent of its price', async () => {
      const { bills } = await start(['2*brpd']);
      expect(inBoxes(0)).toEqual(['2', '4,500', '']);
      typeIn(lineBox(0, 'price'), '4300', null);
      expect(inBoxes(0)).toEqual(['2', '4300', '']);
      expect(plain(lines()[0]!.textContent)).not.toContain('%');
      expect(total()).toBe('Rs 8,600');
      // Kept with Enter: the number grouped again, the normal price crossed out under it.
      key('Enter');
      expect(inBoxes(0)).toEqual(['2', '4,300', '']);
      expect(lines()[0]!.querySelector('s')?.textContent).toBe('4,500');
      expect(document.activeElement).toBe(billPanel());
      expect(bills.get('u1')!.bill.lines[0]).toMatchObject({ rate: 430000, unitPrice: 430000 });

      typeIn(lineBox(0, 'discount'), '5%', null);
      expect(inBoxes(0)).toEqual(['2', '4,300', '5%']);
      expect(total()).toBe('Rs 8,170');
      key('Enter');
      expect(inBoxes(0)).toEqual(['2', '4,300', '430']);
      expect(plain(lines()[0]!.textContent)).toContain('5%');
      expect(bills.get('u1')!.bill.lines[0]).toMatchObject({ rate: 430000, unitPrice: 408500 });
      // The discount follows the quantity: Rs 215 a piece. It stays under another price.
      fireEvent.click(button(0, 'more'));
      expect(inBoxes(0)).toEqual(['3', '4,300', '645']);
      typeIn(lineBox(0, 'price'), '4400');
      expect(inBoxes(0)).toEqual(['3', '4,400', '645']);
      expect(total()).toBe('Rs 12,555');
      // Emptied, the price in the box stays; at the normal price nothing is crossed out.
      typeIn(lineBox(0, 'discount'), '');
      expect(inBoxes(0)).toEqual(['3', '4,400', '']);
      expect(total()).toBe('Rs 13,200');
      typeIn(lineBox(0, 'price'), '4500');
      expect(inBoxes(0)).toEqual(['3', '4,500', '']);
      expect(lines()[0]!.querySelector('s')).toBeNull();
      expect('rate' in bills.get('u1')!.bill.lines[0]!).toBe(false);
    });

    it('a discount, then a price: the discount stays; a price below it is refused, and the bar says why', async () => {
      await start(['brpd']);
      typeIn(lineBox(0, 'discount'), '100');
      expect(inBoxes(0)).toEqual(['1', '4,500', '100']);
      expect(lines()[0]!.querySelector('s')).toBeNull();
      typeIn(lineBox(0, 'price'), '4300');
      expect(inBoxes(0)).toEqual(['1', '4,300', '100']);
      expect(total()).toBe('Rs 4,200');
      typeIn(lineBox(0, 'price'), '90');
      expect(notices().getByRole('alert').textContent).toBe(en.line.priceUnderDiscount);
      key('Escape');
      expect(inBoxes(0)).toEqual(['1', '4,300', '100']);
    });

    it('a bill held before the update still shows what it was below the list price as its discount', async () => {
      const { search, bills } = await start(['brpd']);
      typeIn(lineBox(0, 'price'), '4200');
      await add(search, 'brpd');
      // A line with a typed price never takes another piece.
      expect(lines()).toHaveLength(2);
      const held = structuredClone(bills.get('u1')!);
      delete held.bill.lines[0]!.rate;
      cleanup();
      await start([], { openBill: () => Promise.resolve(held) });
      await waitFor(() => expect(inBoxes(0)).toEqual(['1', '4,500', '300']));
      expect(total()).toBe('Rs 8,700');
    });

    it('rupees that do not split over the pieces: each is paid in whole rupees, and the box shows what is given', async () => {
      await start(['3*brpd']);
      typeIn(lineBox(0, 'discount'), '100');
      expect(inBoxes(0)).toEqual(['3', '4,500', '102']);
      expect(total()).toBe('Rs 13,398');
      typeIn(lineBox(0, 'discount'), '13501');
      expect(notices().getByRole('alert').textContent).toBe(en.line.discountTooLarge);
    });

    it('a line shows no list price and no floor; an item without one has its typed price to discount', async () => {
      const { search } = await start(['brpd']);
      expect(plain(lines()[0]!.textContent)).not.toMatch(/list|floor|4,000/i);
      fireEvent.change(search, { target: { value: 'bulb' } });
      fireEvent.keyDown(search, { key: 'Enter' });
      fireEvent.change(await screen.findByLabelText(en.price.label), { target: { value: '650' } });
      fireEvent.click(action(en.price.action));
      await approval();
      await escape();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(lineBox(1, 'discount').disabled).toBe(false);
      typeIn(lineBox(1, 'discount'), '50', null);
      act(() => search.focus());
      expect(inBoxes(1)).toEqual(['1', '650', '50']);
      // At a price of 0 nothing is left to take off.
      typeIn(lineBox(1, 'discount'), '', null);
      typeIn(lineBox(1, 'price'), '0', null);
      act(() => search.focus());
      expect(lineBox(1, 'discount').disabled).toBe(true);
      expect(lineBox(1, 'discount').title).toBe(en.bill.noPrice);
    });

    it('P, Q and the first click select the whole value, so the first key replaces it', async () => {
      const { search } = await start(['brpd']);
      const whole = (el: HTMLInputElement) => [el.selectionStart, el.selectionEnd, el.value.length];
      const price = lineBox(0, 'price');
      // By hand, not by the browser, which would put the cursor where the mouse is and drop the selection.
      expect(fireEvent.mouseDown(price)).toBe(false);
      expect(document.activeElement).toBe(price);
      expect(whole(price)).toEqual([0, 5, 5]);
      // The second click puts the cursor in the number.
      expect(fireEvent.mouseDown(price)).toBe(true);
      key('Escape');
      expect(document.activeElement).toBe(billPanel());
      key('q');
      expect(document.activeElement).toBe(lineBox(0, 'qty'));
      expect(whole(lineBox(0, 'qty'))).toEqual([0, 1, 1]);
      key('Escape');
      key('P');
      expect(whole(price)).toEqual([0, 5, 5]);
      // By hand: a digit right after the letter is a scan (W2-80).
      await pause();
      press(price, '4');
      for (const k of '200') press(price, k);
      key('Enter');
      expect(inBoxes(0)).toEqual(['1', '4,200', '']);
      expect(search.value).toBe('');
    });

    it('Esc leaves the box as it was; Tab from the discount goes on to the search and keeps it', async () => {
      const { search } = await start(['brpd']);
      typeIn(lineBox(0, 'price'), '4200', 'Escape');
      expect(inBoxes(0)).toEqual(['1', '4,500', '']);
      expect(total()).toBe('Rs 4,500');
      typeIn(lineBox(0, 'discount'), '5%', 'Tab');
      expect(inBoxes(0)).toEqual(['1', '4,500', '225']);
      expect(document.activeElement).toBe(search);
    });

    it('a scan with the cursor in a box goes to the search and adds its item; the box keeps what was typed before it', async () => {
      const { search } = await start(['brpd']);
      const price = lineBox(0, 'price');
      act(() => price.focus());
      for (const k of '4200') press(price, k);
      await pause();
      press(price, 'H');
      expect(document.activeElement).toBe(search);
      expect(search.value).toBe('H');
      expect(inBoxes(0)).toEqual(['1', '4,200', '']);
      await add(search, 'HOSE001');
      expect(lines()).toHaveLength(2);

      // A maker's barcode: digits only, faster than anyone types.
      act(() => price.focus());
      for (const k of '62910415') press(document.activeElement as HTMLInputElement, k);
      expect(document.activeElement).toBe(search);
      expect(search.value).toBe('62910415');
      expect(inBoxes(0)).toEqual(['1', '4,200', '']);
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    // W2-80 (D-189): Q, P and D did their work on the first letter of a scan, and the search got the rest of the code.
    it.each(['PLUG001', 'QTRG001', 'DOOR001', 'HOSE001', 'plug001', 'qtrg001', 'door001'])(
      'a scan of %s while the lines have the keys reaches the search whole',
      async (code) => {
        const { search } = await start(['brpd']);
        typeIn(lineBox(0, 'price'), '4200');
        expect(document.activeElement).toBe(billPanel());
        scan(code);
        expect(document.activeElement).toBe(search);
        expect(search.value).toBe(code);
        key('Enter');
        await waitFor(() => expect(lines()).toHaveLength(2));
        // No pop-up, also once the time a key is waited for is over, and no box has changed.
        await pause();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(inBoxes(0)).toEqual(['1', '4,200', '']);
        expect(search.value).toBe('');
      },
    );

    describe('Q, P and D go from box to box (W2-80, D-189)', () => {
      const whole = (el: HTMLInputElement) => [el.selectionStart, el.selectionEnd];
      const at = () => document.activeElement;
      const toLines = async (search: HTMLElement) => {
        fireEvent.keyDown(search, { key: 'Tab' });
        await waitFor(() => expect(at()).toBe(billPanel()));
      };
      const alert = () => notices().queryByRole('alert')?.textContent;

      it('from the lines: each to its box, with the whole value selected', async () => {
        const { search } = await start(['brpd']);
        await toLines(search);
        for (const [k, field] of [
          ['q', 'qty'],
          ['P', 'price'],
          ['d', 'discount'],
          // Caps Lock: without Shift it is the line's all the same.
          ['D', 'discount'],
        ] as const) {
          byHand(k);
          expect(at()).toBe(lineBox(0, field));
          expect(whole(lineBox(0, field))).toEqual([0, lineBox(0, field).value.length]);
          key('Escape');
          expect(at()).toBe(billPanel());
        }
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(search.value).toBe('');
      });

      it('from a box: what was typed is kept, and the next box shows what it came to, selected', async () => {
        const { search, bills } = await start(['brpd']);
        await toLines(search);
        byHand('p', '4', '2', '0', '0', 'd');
        expect(at()).toBe(lineBox(0, 'discount'));
        expect(inBoxes(0)).toEqual(['1', '4,200', '']);
        byHand('1', '0', '0', 'q');
        expect(at()).toBe(lineBox(0, 'qty'));
        expect(inBoxes(0)).toEqual(['1', '4,200', '100']);
        byHand('3', 'd');
        // All of it, as it is now: the next key replaces it.
        expect(inBoxes(0)).toEqual(['3', '4,200', '300']);
        expect(whole(lineBox(0, 'discount'))).toEqual([0, 3]);
        byHand('p');
        expect(at()).toBe(lineBox(0, 'price'));
        // The box it is in already: kept, and selected again.
        byHand('4', '3', '0', '0', 'p');
        expect(at()).toBe(lineBox(0, 'price'));
        expect(inBoxes(0)).toEqual(['3', '4,300', '300']);
        expect(whole(lineBox(0, 'price'))).toEqual([0, 5]);
        byHand('q', 'd');
        expect(at()).toBe(lineBox(0, 'discount'));
        expect(search.value).toBe('');
        expect(bills.get('u1')!.bill.lines[0]).toMatchObject({
          qty: 3000,
          rate: 430000,
          unitPrice: 420000,
        });
      });

      it('a value that can’t be kept stays, with the cursor and the reason', async () => {
        const { search } = await start(['brpd']);
        await toLines(search);
        byHand('q', '0', 'p');
        expect(at()).toBe(lineBox(0, 'qty'));
        expect(lineBox(0, 'qty').value).toBe('0');
        expect(alert()).toBe(en.error.invalid_quantity);
        // The next number replaces it.
        byHand('2', 'p');
        expect(at()).toBe(lineBox(0, 'price'));
        expect(lineBox(0, 'qty').value).toBe('2');
        expect(alert()).toBeUndefined();
      });

      it('moving on from a low price leaves *Needs approval*; Enter still asks, and no payment starts', async () => {
        const { search } = await start(['brpd']);
        await toLines(search);
        byHand('p', '3', '8', '0', '0', 'q');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(within(lines()[0]!).getByRole('button', { name: en.bill.needsApproval })).toBeDefined();
        fireEvent.keyDown(window, { key: 'F9' });
        await waitFor(() => expect(alert()).toBe(en.pay.approveFirst));
        act(() => lineBox(0, 'qty').focus());
        byHand('p');
        key('Enter');
        await approval();
      });

      it('F9 right after moving on pays what was typed', async () => {
        const { search } = await start(['brpd']);
        await toLines(search);
        byHand('p', '4', '2', '0', '0', 'd', '1', '0', '0');
        fireEvent.keyDown(window, { key: 'F9' });
        await waitFor(() => expect(total()).toBe('Rs 4,100'));
        expect(inBoxes(0)).toEqual(['1', '4,200', '100']);
      });

      it('↑ and ↓ go to the same box of the line above or below, and stay at the ends', async () => {
        const { search } = await start(['brpd', 'hose', 'plug']);
        await toLines(search);
        byHand('p', '9', '5', '0');
        key('ArrowDown');
        expect(at()).toBe(lineBox(2, 'price'));
        // At the end nothing moves, and what is typed is still there.
        expect(lineBox(2, 'price').value).toBe('950');
        key('ArrowUp');
        expect(at()).toBe(lineBox(1, 'price'));
        expect(whole(lineBox(1, 'price'))).toEqual([0, 3]);
        expect(inBoxes(2)).toEqual(['1', '950', '']);
        expect(lines()[1]!.getAttribute('aria-selected')).toBe('true');
        key('ArrowUp');
        key('ArrowUp');
        expect(at()).toBe(lineBox(0, 'price'));
        byHand('q', '0');
        key('ArrowDown');
        expect(at()).toBe(lineBox(0, 'qty'));
        expect(alert()).toBe(en.error.invalid_quantity);
      });

      it('an item without a list price takes a discount too; at a price of 0 D says why not, and ↑ ↓ pass over it', async () => {
        const { search } = await start(['brpd']);
        fireEvent.change(search, { target: { value: 'bulb' } });
        fireEvent.keyDown(search, { key: 'Enter' });
        fireEvent.change(await screen.findByLabelText(en.price.label), { target: { value: '650' } });
        fireEvent.click(action(en.price.action));
        await approval();
        await escape();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await add(search, 'hose');
        await toLines(search);
        byHand('d');
        expect(at()).toBe(lineBox(2, 'discount'));
        key('ArrowUp');
        expect(at()).toBe(lineBox(1, 'discount'));
        byHand('5', '0', 'p');
        expect(inBoxes(1)).toEqual(['1', '650', '50']);
        byHand('d', '0', 'p', '0', 'd');
        expect(at()).toBe(lineBox(1, 'price'));
        expect(inBoxes(1)).toEqual(['1', '0', '']);
        expect(alert()).toBe(en.line.noDiscount);
        key('Escape');
        byHand('d');
        expect(at()).toBe(billPanel());
        expect(alert()).toBe(en.line.noDiscount);
        act(() => lineBox(2, 'discount').focus());
        key('ArrowUp');
        expect(at()).toBe(lineBox(0, 'discount'));
      });

      it('Shift+D opens the bill’s discount, from a box with what was typed kept', async () => {
        const { search } = await start(['2*brpd']);
        await toLines(search);
        byHand('p', '4', '3', '0', '0');
        shiftD();
        const off = await screen.findByLabelText<HTMLInputElement>(en.discount.label);
        expect(off.value).toBe('');
        expect(inBoxes(0)).toEqual(['2', '4,300', '']);
        await escape();
        // With a value that can't be kept nothing opens.
        act(() => lineBox(0, 'qty').focus());
        byHand('0');
        shiftD();
        await waitFor(() => expect(alert()).toBe(en.error.invalid_quantity));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(at()).toBe(lineBox(0, 'qty'));
      });

      it('on a busy counter Shift+D still opens the discount, and the key after it changes no line', async () => {
        const { search } = await start(['brpd']);
        await toLines(search);
        // From the lines, then from a box: the screen gets to both keys at once, though a person pressed them.
        keysAt('D5', 150, (k) => k === 'D');
        await screen.findByLabelText(en.discount.label);
        await escape();
        act(() => lineBox(0, 'qty').focus());
        keysAt('D5', 150, (k) => k === 'D');
        await screen.findByLabelText(en.discount.label);
        expect(inBoxes(0)).toEqual(['1', '4,500', '']);
        expect(search.value).toBe('');
      });

      it('a letter held down is one press, not a scan', async () => {
        const { search } = await start(['brpd']);
        await toLines(search);
        byHand('p');
        keysAt('pppp', 30, undefined, true);
        expect(at()).toBe(lineBox(0, 'price'));
        expect(search.value).toBe('');
      });

      it.each(['PLUG001', 'QTRG001', 'DOOR001', 'door001'])(
        'a scan of %s with the cursor in a box reaches the search whole, and the box keeps what was typed',
        async (code) => {
          const { search } = await start(['brpd']);
          await toLines(search);
          byHand('p', '4', '2', '0', '0');
          scan(code);
          expect(at()).toBe(search);
          expect(search.value).toBe(code);
          expect(inBoxes(0)).toEqual(['1', '4,200', '']);
          key('Enter');
          await waitFor(() => expect(lines()).toHaveLength(2));
          await pause();
          expect(screen.queryByRole('dialog')).toBeNull();
        },
      );

      it('the headings underline their keys, and the button and More name the bill’s', async () => {
        await start(['brpd']);
        const heads = screen.getAllByRole('columnheader').map((h) => h.querySelector('u')?.textContent ?? '');
        expect(heads).toEqual(['', '', 'Q', 'P', 'D', '', '']);
        expect(screen.getByRole('columnheader', { name: en.bill.head.discount })).toBeDefined();
        expect(action(en.bill.discountAction).textContent).toContain('Shift+D');
        fireEvent.keyDown(window, { key: 'F1' });
        const more = plain((await screen.findByRole('group', { name: en.more.title })).textContent);
        for (const tip of [
          `D${en.more.discount}`,
          `Shift+D${en.more.billDiscount}`,
          `Q${en.more.setQty}`,
          `P${en.more.price}`,
        ])
          expect(more.replace(/\s/g, '')).toContain(tip.replace(/\s/g, ''));
      });
    });

    it('− and + and the bin leave the keys where they were; one piece is the least', async () => {
      const { search } = await start(['brpd', 'hose']);
      for (const name of ['less', 'more', 'delete'] as const)
        expect(fireEvent.mouseDown(button(0, name))).toBe(false);
      fireEvent.click(button(0, 'less'));
      expect(lineBox(0, 'qty').value).toBe('1');
      expect(button(0, 'less').getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(button(0, 'more'));
      expect(lineBox(0, 'qty').value).toBe('2');
      expect(document.activeElement).toBe(search);
      fireEvent.click(button(0, 'delete'));
      expect(lines()).toHaveLength(1);
      expect(inBoxes(0)).toEqual(['1', '200', '']);
      expect(document.activeElement).toBe(search);
      fireEvent.click(button(0, 'delete'));
      expect(lines()).toHaveLength(0);
      expect(within(billPanel()).getByText(en.bill.empty)).toBeDefined();
    });

    it('adding an item lights its line, once more when it joins one, and the cursor stays in the search', async () => {
      const { search } = await start(['brpd', 'hose']);
      const lit = () => lines().map((r) => r.dataset.lit ?? '');
      const first = lit();
      expect(first[0]).toBe('');
      expect(first[1]).not.toBe('');
      await add(search, 'brpd');
      expect(lineBox(0, 'qty').value).toBe('2');
      const again = lit();
      expect(again[1]).toBe('');
      await add(search, 'brpd');
      // Another name for the same light, or the browser would not start it again.
      expect(lit()[0]).not.toBe(again[0]);
      expect(document.activeElement).toBe(search);
    });

    it('below the floor: Enter asks; closed without one, *Needs approval* and P then Enter ask again', async () => {
      const { search } = await start(['brpd']);
      typeIn(lineBox(0, 'price'), '3800');
      const close = async () => {
        await approval();
        await escape();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      };
      await close();
      const chip = () => within(lines()[0]!).queryByRole('button', { name: en.bill.needsApproval });
      expect(chip()).not.toBeNull();
      expect(lineBox(0, 'price').getAttribute('aria-invalid')).toBe('true');
      fireEvent.click(chip()!);
      await close();
      await waitFor(() => expect(document.activeElement).toBe(billPanel()));
      key('p');
      key('Enter');
      expect(await screen.findByText(en.approval.title)).toBeDefined();
      await approveAs('customer_bargain');
      await waitFor(() => expect(screen.queryByText(en.approval.title)).toBeNull());
      expect(chip()).toBeNull();
      expect(plain(lines()[0]!.textContent)).toContain('Approved by Tariq Manager · Customer bargain');
      // Left with the mouse, a lower price is kept and waits: nothing opens over the next scan.
      typeIn(lineBox(0, 'price'), '3700', null);
      act(() => search.focus());
      expect(inBoxes(0)).toEqual(['1', '3,700', '']);
      expect(chip()).not.toBeNull();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('a value that can’t be kept goes when the cursor leaves the box, and the bar says why', async () => {
      const { search } = await start(['brpd']);
      typeIn(lineBox(0, 'qty'), '0', null);
      expect(notices().queryByRole('alert')).toBeNull();
      act(() => search.focus());
      expect(lineBox(0, 'qty').value).toBe('1');
      expect(notices().getByRole('alert').textContent).toBe(en.error.invalid_quantity);
    });

    it('what is typed and not yet entered survives a lock', async () => {
      const { bills } = await start(['brpd']);
      typeIn(lineBox(0, 'price'), '4200', null);
      key('l', { altKey: true });
      await screen.findByText(en.unlock.title);
      await waitFor(() => expect(bills.get('u1')!.bill.lines[0]!.unitPrice).toBe(420000));
      await unlockAs(/Asif Khan/, '4831');
      await waitFor(() => expect(total()).toBe('Rs 4,200'));
    });

    it('the totals are always there: zeros on an empty bill, then what each discount takes off', async () => {
      const { search } = await start([]);
      const totals = () =>
        ['bill-subtotal', 'bill-line-discounts', 'bill-discount', 'bill-total'].map((id) =>
          plain(screen.getByTestId(id).textContent),
        );
      await within(billPanel()).findByText(en.bill.empty);
      expect(totals()).toEqual(['Rs 0', 'Rs 0', 'Rs 0', 'Rs 0']);
      await add(search, '2*brpd');
      typeIn(lineBox(0, 'discount'), '400');
      shiftD();
      fireEvent.change(await screen.findByLabelText(en.discount.label), { target: { value: '250' } });
      fireEvent.click(action(en.discount.action));
      await waitFor(() => expect(totals()).toEqual(['Rs 9,000', '-Rs 400', '-Rs 250', 'Rs 8,350']));
      // A lower price is in the subtotal; only the discount typed on the line comes off it (W2-79).
      typeIn(lineBox(0, 'price'), '4400', null);
      act(() => search.focus());
      expect(totals()).toEqual(['Rs 8,800', '-Rs 400', '-Rs 250', 'Rs 8,150']);
      expect(within(billPanel()).getByText(i18n.t('bill.lines', { count: 1 }))).toBeDefined();
    });
  });

  // Review of PR #74.
  it('a price above list is marked, and is in the subtotal like any price (W2-79)', async () => {
    const { counter } = billCounter();
    show(counter);
    const box = await unlockAs(/Asif Khan/, '4831');
    await add(box, 'brpd');
    fireEvent.keyDown(box, { key: 'Tab' });
    await waitFor(() => expect(document.activeElement).toBe(billPanel()));
    byKey('p', '4600');
    expect(total()).toBe('Rs 4,600');
    expect(plain(lines()[0]!.textContent)).toContain(en.bill.aboveList);
    expect(plain(screen.getByTestId('bill-subtotal').textContent)).toBe('Rs 4,600');
    expect(plain(screen.getByTestId('bill-line-discounts').textContent)).toBe('Rs 0');
  });

  it('says so when the bill can’t be saved on the counter, instead of losing it quietly', async () => {
    const logged: string[] = [];
    const { counter } = billCounter({
      saveOpenBill: () => Promise.reject(new Error('OPFS full')),
      log: (kind) => {
        logged.push(kind);
        return Promise.resolve();
      },
    });
    show(counter);
    const box = await unlockAs(/Asif Khan/, '4831');
    await add(box, 'brpd');
    expect(await screen.findByText(en.bill.saveFailed)).toBeDefined();
    expect(logged).toContain('bill.save_failed');
  });

  it('judges no approval until the seller’s limit is known', async () => {
    const { counter } = billCounter({
      grants: (id) => (id === 'u1' ? new Promise<RoleGrant[]>(() => {}) : Promise.resolve([role('manager')])),
    });
    show(counter);
    const box = await unlockAs(/Asif Khan/, '4831');
    await add(box, 'brpd');
    fireEvent.keyDown(box, { key: 'Tab' });
    await waitFor(() => expect(document.activeElement).toBe(billPanel()));
    byKey('p', '4200');
    expect(total()).toBe('Rs 4,200');
    expect(screen.queryByText(en.approval.title)).toBeNull();
    expect(plain(lines()[0]!.textContent)).not.toContain(en.bill.needsApproval);
  });
  describe('paying and printing (W1-06, POS spec §12–§13)', () => {
    /** A method's reference box as the counter names it: optional since W2-78 (D-187). */
    const referenceOf = (code: 'raast' | 'jazzcash') =>
      i18n.t('pay.optional', { label: en.pay.reference[code] });
    const METHODS: PaymentMethodRow[] = [
      {
        id: 'pm1',
        code: 'cash',
        name: 'Cash',
        isCash: true,
        requiresReference: false,
        sort: 1,
        banks: [],
        bankOptions: [],
      },
      {
        id: 'pm3',
        code: 'raast',
        name: 'Raast',
        isCash: false,
        requiresReference: false,
        sort: 3,
        banks: [],
        bankOptions: [],
      },
      {
        id: 'pm4',
        code: 'jazzcash',
        name: 'JazzCash',
        isCash: false,
        requiresReference: false,
        sort: 4,
        banks: [],
        bankOptions: [],
      },
      {
        id: 'pm7',
        code: 'on_account',
        name: 'On account',
        isCash: false,
        requiresReference: false,
        sort: 7,
        banks: [],
        bankOptions: [],
      },
    ];
    const SETTINGS: CheckoutSettings = {
      increment: 100 as Money,
      timeZone: 'Asia/Karachi',
      cutoffHour: 4,
      labourLimit: 1000000 as Money,
      methods: METHODS,
      known: METHODS,
      printProfile: null,
      receiptHeader: [],
    };

    /** A credit customer on the Mechanic tier (POS spec §15): Rs 100,000 limit, Rs 4,500 owed. */
    const KHAN: CounterCustomer = {
      id: 'p1',
      code: 'C0042',
      name: 'Khan Motors',
      phones: ['0300-1234567'],
      city: 'Karachi',
      account: {
        tierId: 't-mech',
        creditAllowed: true,
        creditLimit: 10000000 as Money,
        offlineDailyCap: 2500000 as Money,
      },
      balance: 450000 as Money,
    };

    /** The bill counter, with a finalize that builds the real document from the saved open bill. */
    const payCounter = (over: Partial<Counter> = {}) => {
      let credit: CreditView = {
        account: KHAN.account,
        balance: KHAN.balance,
        balanceAsOf: '2026-11-02T09:00:00.000Z',
        unsynced: 0 as Money,
        offline: false,
        offlineToday: 0 as Money,
      };
      const f = billCounter({
        checkout: () => Promise.resolve(SETTINGS),
        customers: () => Promise.resolve([KHAN]),
        creditFigures: (_id, offline) => Promise.resolve({ ...credit, offline }),
        ...over,
      });
      const docs: AnySaleDocument[] = [];
      const printed: PrintJob[] = [];
      const reprints: string[] = [];
      const finalized: Tender[] = [];
      f.counter.finalize = (req) => {
        finalized.push(req.tender);
        const ob = f.bills.get(req.userId);
        if (!ob)
          return Promise.resolve({ document: docs.at(-1)!, repeated: true, handover: null, heldStep: null });
        try {
          const common = {
            bill: ob.bill,
            tender: req.tender,
            methods: METHODS,
            sellerMaxDiscountBp: 10000,
            customer: { id: ob.customer?.id ?? null, walkinPhone: ob.walkinPhone ?? null },
            note: ob.note ?? null,
            credit: ob.customer ? { ...credit, offline: req.offline } : null,
            creditApproval: req.creditApproval,
          };
          const context = {
            id: req.id,
            seq: docs.length + 1,
            deviceId: 'd',
            deviceCode: 'C01',
            branchId: 'b',
            createdAtMs: req.createdAtMs,
            timeZone: 'Asia/Karachi',
            cutoffHour: 4,
            increment: 100 as Money,
            clientVersion: req.clientVersion,
          };
          // A return or exchange (W1-13) as the worker builds it.
          const document: AnySaleDocument =
            (ob.bill.returns ?? null) !== null
              ? buildReturnDocument({ ...common, refundApproval: req.refundApproval ?? null, context })
              : buildSaleDocument({ ...common, reissueOf: ob.reissueOf ?? null, context });
          f.bills.delete(req.userId);
          // A recalled bill is over with its sale.
          const from = f.held.findIndex((h) => h.id === ob.held?.id);
          if (from >= 0) f.held.splice(from, 1);
          docs.push(document);
          return Promise.resolve({ document, repeated: false, handover: null, heldStep: null });
        } catch (err) {
          return Promise.reject(err instanceof Error ? err : new Error(String(err)));
        }
      };
      f.counter.print = (job) => void printed.push(job);
      // Find bill over this counter's own bills, as db/find-bill.ts lists them (W2-49).
      const rowOf = (d: AnySaleDocument): FindBillRow => ({
        id: d.id,
        number: d.number,
        counter: d.number.split('-')[0]!,
        kind: d.kind,
        businessDate: d.businessDate,
        createdAt: d.createdAt,
        customer: null,
        walkinPhone: d.walkinPhone,
        lines: d.lines.length,
        paidBy: d.payments.length === 1 ? d.payments[0]!.method : 'split',
        total: d.amounts.total,
        status: 'finalized',
        replaces: null,
      });
      f.counter.findBillList = () => {
        const rows = [...docs].reverse().map(rowOf);
        return Promise.resolve({ today: '2026-11-03', ids: rows.map((r) => r.id), rows });
      };
      f.counter.findBillDetail = (id) => {
        const d = docs.find((x) => x.id === id);
        return Promise.resolve(
          d === undefined
            ? null
            : {
                row: rowOf(d),
                document: d,
                voided: null,
                summary: null,
                customer: null,
                since: [],
                returns: [],
                copiesHere: 0,
                items: {},
              },
        );
      };
      f.counter.bill = (id) => Promise.resolve(docs.find((d) => d.id === id) ?? null);
      // The return search over this counter's bills, as db/returns.ts finds them (W1-13).
      f.counter.findBills = (q) =>
        Promise.resolve(
          docs
            .filter((d) => d.number.includes(q.trim().toUpperCase()))
            .map((d) => ({
              id: d.id,
              number: d.number,
              businessDate: d.businessDate,
              createdAt: d.createdAt,
              total: d.amounts.total,
              customerId: d.customerId,
              lineCount: d.lines.length + (d.labour?.length ?? 0),
              replacedNumber: null,
              kind: d.kind,
            })),
        );
      f.counter.returnableBill = (id) => {
        const d = docs.find((x) => x.id === id);
        if (!d) return Promise.resolve(null);
        return Promise.resolve({
          id: d.id,
          number: d.number,
          businessDate: d.businessDate,
          createdAt: d.createdAt,
          customerId: d.customerId,
          total: d.amounts.total,
          paidOnAccount: false,
          // Its Labour Charges (W2-39), refunded once a return here took them back.
          labour: (d.labour ?? [])
            .filter((l) => l.amount > 0)
            .map((l) => ({
              lineNo: l.lineNo,
              fitterId: l.fitterId,
              amount: l.amount,
              refunded: docs.some((x) =>
                (x.labour ?? []).some(
                  (r) => 'returnOf' in r && r.returnOf.documentId === d.id && r.returnOf.lineNo === l.lineNo,
                ),
              ),
            })),
          lines: d.lines.map((l) => ({
            lineNo: l.lineNo,
            itemId: l.itemId,
            qty: l.qty,
            lineTotal: l.lineTotal,
            unitPrice: l.unitPrice,
            returned: { qty: toQty(0), refund: 0 as Money },
            isReturn: l.qty < 0,
          })),
        });
      };
      f.counter.recordReprint = (r) => {
        reprints.push(`${r.number} ${r.userId}`);
        return Promise.resolve({ ...r, id: 'r1', pushedAt: null });
      };
      const setCredit = (c: Partial<CreditView>) => {
        credit = { ...credit, ...c };
      };
      // Voids as the worker writes them (db/void.ts), with what the cash desk says set by the test.
      const voids: { req: Parameters<Counter['voidBill']>[0]; void: SaleVoidDocument }[] = [];
      let desk: DeskCheck = { status: 'pending', at: null, cashierName: null };
      const voidOfSale = (id: string) => voids.find((v) => v.void.saleId === id)?.void ?? null;
      f.counter.voidableBills = () =>
        Promise.resolve(
          [...docs]
            .reverse()
            .filter((d) => voidOfSale(d.id) === null)
            .map((d) => ({
              id: d.id,
              number: d.number,
              createdAt: d.createdAt,
              sellerId: d.sellerId,
              customerId: d.customerId,
              lineCount: d.lines.length + ('labour' in d ? (d.labour?.length ?? 0) : 0),
              total: d.amounts.total,
              cashDue: d.cashDue,
              payments: d.payments.map((p) => ({ method: p.method, amount: p.amount })),
            })),
        );
      f.counter.deskCheck = () => Promise.resolve(desk);
      f.counter.voidBill = (req) => {
        const sale = docs.find((d) => d.id === req.saleId)!;
        const v = {
          number: `C01-V${String(voids.length + 1).padStart(6, '0')}`,
          saleId: sale.id,
          saleNumber: sale.number,
          userId: req.userId,
          approvedBy: req.approverId,
          reason: req.reason,
          note: req.note,
          createdAt: '2026-11-03T09:20:00.000Z',
        } as SaleVoidDocument;
        voids.push({ req, void: v });
        return Promise.resolve({ void: v, sale });
      };
      f.counter.voidOf = (id) => Promise.resolve(voidOfSale(id));
      const setDesk = (d: DeskCheck) => {
        desk = d;
      };
      return { ...f, docs, printed, reprints, finalized, setCredit, voids, setDesk };
    };

    const dialog = () => screen.getByRole('dialog');
    /** The last bill in the empty cart (W2-59): its title, then each box's words and figure. */
    const notice = () => {
      const el = screen.queryByTestId('printed-bill');
      if (!el) return null;
      return [
        within(el).getByTestId('printed-title').textContent,
        ...within(el)
          .queryAllByTestId('printed-figure')
          .map((x) => [...x.children].map((c) => plain(c.textContent)).join(': ')),
      ];
    };
    const finalizeButton = () =>
      within(dialog()).getByRole('button', { name: new RegExp(`^${en.pay.finalize}`) });
    /** What Enter does in a popup: submits its form. */
    const enter = (field: HTMLElement) => fireEvent.submit(field.closest('form')!);
    const sold = async (counter: Counter) => {
      show(counter);
      const box = await unlockAs(/Asif Khan/, '4831');
      await add(box, 'brpd');
      return box;
    };

    it('F9 then Enter with the field empty pays the exact amount, prints after saving and starts a new bill', async () => {
      const f = payCounter();
      const box = await sold(f.counter);
      fireEvent.keyDown(window, { key: 'F9' });
      const received = await within(await screen.findByRole('dialog')).findByLabelText(en.pay.cashReceived);
      expect(plain(screen.getByTestId('pay-total').textContent)).toBe('Rs 4,500');
      enter(received);
      await waitFor(() => expect(f.docs).toHaveLength(1));
      expect(f.docs[0]!.payments).toEqual([
        { method: 'cash', amount: 450000, cashReceived: null, changeDue: 0, reference: null },
      ]);
      expect(f.printed.map((j) => [j.document.number, j.reprint, j.sellerName])).toEqual([
        ['C01-S000001', null, 'Asif Khan'],
      ]);
      // With its unit, for the bill's Unit column (W2-27, D-139).
      expect(f.printed[0]!.items['BRPD001']).toEqual({
        code: 'BRPD001',
        name: 'BRAKE PADS FRONT COROLLA FRONT',
        unit: 'PCS',
      });
      await waitFor(() =>
        expect(notice()).toEqual(['Bill C01-S000001 printed', 'Bring to the cash desk: Rs 4,500']),
      );
      expect(screen.queryByText(en.bill.empty)).toBeNull();
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(box));
      // It stays while the next item is looked up, and goes once it is on the bill (W2-59).
      fireEvent.change(box, { target: { value: 'hose' } });
      await screen.findAllByRole('option');
      expect(notice()).not.toBeNull();
      await add(box, 'hose');
      expect(notice()).toBeNull();
      expect(total()).toBe('Rs 200');
    });

    it('the main button does what Enter does', async () => {
      const f = payCounter();
      await sold(f.counter);
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${en.pay.cash}`) }));
      await screen.findByRole('dialog');
      fireEvent.click(finalizeButton());
      await waitFor(() => expect(f.docs).toHaveLength(1));
      expect(f.docs[0]!.cashDue).toBe(450000);
    });

    it('quick cash shows each change and finalizes in one click', async () => {
      const f = payCounter();
      await sold(f.counter);
      fireEvent.keyDown(window, { key: 'F9' });
      const quick = within(await screen.findByRole('group', { name: en.pay.quickCash }));
      expect(quick.getAllByRole('button').map((b) => plain(b.textContent))).toEqual([
        `${en.pay.exact}${en.pay.noChange}`,
        'Rs 5,000change Rs 500',
        'Rs 10,000change Rs 5,500',
        'Rs 15,000change Rs 10,500',
      ]);
      // Formatted money has a no-break space after Rs: pick the button by its place.
      fireEvent.click(quick.getAllByRole('button')[1]!);
      await waitFor(() => expect(f.docs).toHaveLength(1));
      expect(f.docs[0]!.payments[0]).toMatchObject({ cashReceived: 500000, changeDue: 50000 });
      await waitFor(() =>
        expect(notice()).toEqual([
          'Bill C01-S000001 printed',
          'Bring to the cash desk: Rs 4,500',
          'Change for the customer: Rs 500',
        ]),
      );
    });

    it('typed cash shows the change; less than the total is refused; Esc leaves the bill as it was', async () => {
      const f = payCounter();
      await sold(f.counter);
      fireEvent.keyDown(window, { key: 'F9' });
      const received = await within(await screen.findByRole('dialog')).findByLabelText(en.pay.cashReceived);
      fireEvent.change(received, { target: { value: '5000' } });
      expect(plain(screen.getByTestId('pay-change').textContent)).toBe('ChangeRs 500');
      fireEvent.change(received, { target: { value: '4000' } });
      enter(received);
      expect(await within(dialog()).findByText(en.pay.lessThanTotal)).toBeDefined();
      expect(f.finalized).toHaveLength(0);
      fireEvent.keyDown(received, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(total()).toBe('Rs 4,500');
      expect(lines()).toHaveLength(1);
      expect(f.docs).toHaveLength(0);
    });

    it('Raast takes its reference, labelled for Raast; the bill is then paid without cash', async () => {
      const f = payCounter();
      await sold(f.counter);
      const pad = within(screen.getByRole('group', { name: en.pay.pad }));
      // On account waits for a credit customer (POS spec §15).
      const onAccount = pad.getByRole('button', { name: 'On account' });
      expect(onAccount.getAttribute('aria-disabled')).toBe('true');
      expect(onAccount.title).toBe(en.credit.needsCustomer);
      // It looks off but still answers: a press says what is missing (W2-59).
      fireEvent.click(onAccount);
      expect(notices().getByRole('alert').textContent).toBe(en.credit.needsCustomer);
      expect(screen.queryByRole('dialog')).toBeNull();
      fireEvent.click(pad.getByRole('button', { name: 'Raast' }));
      const reference = await within(await screen.findByRole('dialog')).findByLabelText(referenceOf('raast'));
      fireEvent.change(reference, { target: { value: ' RST-5512 ' } });
      enter(reference);
      await waitFor(() => expect(f.docs).toHaveLength(1));
      expect(f.docs[0]).toMatchObject({
        payments: [{ method: 'raast', amount: 450000, reference: 'RST-5512' }],
        cashDue: 0,
        handoverStatus: 'not_applicable',
      });
      await waitFor(() => expect(notice()).toEqual(['Bill C01-S000001 printed', 'Paid by Raast: Rs 4,500']));
    });

    it('Raast without its reference: Enter saves the bill, and it says Raast alone (W2-78, D-187)', async () => {
      const f = payCounter();
      await sold(f.counter);
      const pad = within(screen.getByRole('group', { name: en.pay.pad }));
      fireEvent.click(pad.getByRole('button', { name: 'Raast' }));
      enter(await within(await screen.findByRole('dialog')).findByLabelText(referenceOf('raast')));
      await waitFor(() => expect(f.docs).toHaveLength(1));
      expect(f.docs[0]).toMatchObject({
        payments: [{ method: 'raast', amount: 450000, reference: null }],
        cashDue: 0,
      });
      await waitFor(() => expect(notice()).toEqual(['Bill C01-S000001 printed', 'Paid by Raast: Rs 4,500']));
    });

    it('Shift+F9 splits: what is still to cover, then cash and JazzCash with cash received', async () => {
      const f = payCounter();
      await sold(f.counter);
      fireEvent.keyDown(window, { key: 'F9', shiftKey: true });
      const d = within(await screen.findByRole('dialog'));
      const left = () => plain(screen.getByTestId('split-left').textContent);
      const cash = d.getByLabelText('Cash amount');
      expect((cash as HTMLInputElement).value).toBe('4,500');
      expect(left()).toBe(`${en.pay.left}Rs 0`);
      expect(d.queryByRole('button', { name: 'On account' })).toBeNull();
      fireEvent.change(cash, { target: { value: '2000' } });
      expect(left()).toBe(`${en.pay.left}Rs 2,500`);
      fireEvent.click(d.getByRole('button', { name: 'JazzCash' }));
      fireEvent.change(d.getByLabelText('JazzCash amount'), { target: { value: '3000' } });
      expect(left()).toBe(`${en.pay.over}Rs 500`);
      fireEvent.change(d.getByLabelText('JazzCash amount'), { target: { value: '2500' } });
      fireEvent.change(d.getByLabelText(`JazzCash: ${referenceOf('jazzcash')}`), {
        target: { value: 'JC-88123' },
      });
      fireEvent.change(d.getByLabelText(en.pay.cashReceived), { target: { value: '5000' } });
      expect(plain(screen.getByTestId('pay-change').textContent)).toBe('ChangeRs 3,000');
      enter(cash);
      await waitFor(() => expect(f.docs).toHaveLength(1));
      expect(f.docs[0]!.payments).toEqual([
        { method: 'cash', amount: 200000, cashReceived: 500000, changeDue: 300000, reference: null },
        { method: 'jazzcash', amount: 250000, cashReceived: null, changeDue: null, reference: 'JC-88123' },
      ]);
      expect(f.docs[0]!.cashDue).toBe(200000);
      await waitFor(() =>
        expect(notice()).toEqual([
          'Bill C01-S000001 printed',
          'Bring to the cash desk: Rs 2,000',
          'Change for the customer: Rs 3,000',
          'Paid by JazzCash: Rs 2,500',
        ]),
      );
    });

    it('pay is refused while a price waits for an approval', async () => {
      const f = payCounter();
      const box = await sold(f.counter);
      fireEvent.keyDown(box, { key: 'Tab' });
      await waitFor(() => expect(document.activeElement).toBe(billPanel()));
      byKey('p', '3500');
      // The approval opens by itself; the salesman closes it without one.
      await approval();
      await escape();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      fireEvent.keyDown(window, { key: 'F9' });
      expect(await screen.findByText(en.pay.approveFirst)).toBeDefined();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(f.finalized).toHaveLength(0);
    });

    it('the pay buttons are off while the bill is empty, and F9 does nothing', async () => {
      const f = payCounter();
      show(f.counter);
      await unlockAs(/Asif Khan/, '4831');
      const pad = within(await screen.findByRole('group', { name: en.pay.pad }));
      expect(
        pad.getByRole<HTMLButtonElement>('button', { name: new RegExp(`^${en.pay.cash}`) }).disabled,
      ).toBe(true);
      fireEvent.keyDown(window, { key: 'F9' });
      await act(() => Promise.resolve());
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    describe('paying from the line boxes and the walk-in phone (W2-59 part B, D-169)', () => {
      const pad = () => within(screen.getByRole('group', { name: en.pay.pad }));
      const f9 = async () => {
        fireEvent.keyDown(document.activeElement ?? window, { key: 'F9' });
        await act(() => Promise.resolve());
      };

      it('F9 and a press on Cash take the price just typed, with no Enter', async () => {
        const f = payCounter();
        await sold(f.counter);
        typeIn(lineBox(0, 'price'), '4200', null);
        await f9();
        await screen.findByRole('dialog');
        expect(plain(screen.getByTestId('pay-total').textContent)).toBe('Rs 4,200');
        await escape();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        typeIn(lineBox(0, 'price'), '4100', null);
        // The mouse leaves the cursor in the box; the press keeps the price first.
        fireEvent.click(pad().getByRole('button', { name: new RegExp(`^${en.pay.cash}`) }));
        enter(await within(await screen.findByRole('dialog')).findByLabelText(en.pay.cashReceived));
        await waitFor(() => expect(f.docs).toHaveLength(1));
        expect(f.docs[0]!.amounts.total).toBe(410000);
      });

      it('payment waits for a value that can’t be kept', async () => {
        const f = payCounter();
        await sold(f.counter);
        typeIn(lineBox(0, 'qty'), '0', null);
        await f9();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(notices().getByRole('alert').textContent).toBe(en.error.invalid_quantity);
        expect(lineBox(0, 'qty').value).toBe('0');
      });

      it('the walk-in’s phone is typed on the bill; a wrong one stops payment and says so', async () => {
        const f = payCounter();
        const search = await sold(f.counter);
        typeIn(phoneBox(), '12', null);
        const strip = () => screen.getByTestId('bill-customer').textContent;
        // Not while typing: once the cursor leaves.
        expect(strip()).not.toContain(en.bill.badPhone);
        key('Enter');
        expect(document.activeElement).toBe(search);
        expect(strip()).toContain(en.bill.badPhone);
        await f9();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(notices().getByRole('alert').textContent).toBe(en.bill.badPhone);
        expect(document.activeElement).toBe(phoneBox());
        typeIn(phoneBox(), '0300-123 4567');
        expect(strip()).toContain(i18n.t('bill.tierPrices', { tier: 'Retail' }));
        await f9();
        enter(await within(await screen.findByRole('dialog')).findByLabelText(en.pay.cashReceived));
        await waitFor(() => expect(f.docs).toHaveLength(1));
        expect(f.docs[0]).toMatchObject({ customerId: null, walkinPhone: '03001234567' });
        // Paid: the next walk-in starts without it.
        await waitFor(() => expect(phoneBox().value).toBe(''));
      });

      it('Hold empties the phone and Recall brings it back; Clear empties it', async () => {
        const f = payCounter();
        await sold(f.counter);
        typeIn(phoneBox(), '03001234567');
        key('F8');
        await screen.findByLabelText(en.hold.label);
        fireEvent.click(action(en.hold.action));
        await screen.findByText(en.bill.empty);
        expect(phoneBox().value).toBe('');
        key('F8', { shiftKey: true });
        const list = await screen.findByRole('listbox', { name: en.recall.title });
        await within(list).findByRole('option');
        key('Enter');
        await waitFor(() => expect(phoneBox().value).toBe('03001234567'));
        key('c', { altKey: true });
        // A recalled bill goes back to the held ones, phone and all (W2-71).
        await screen.findByText(en.clear.putBack.title);
        fireEvent.click(action(en.clear.putBack.action));
        await screen.findByText(en.bill.empty);
        expect(phoneBox().value).toBe('');
      });

      it('a scan with the cursor in the phone goes to the search', async () => {
        const f = payCounter();
        const search = await sold(f.counter);
        typeIn(phoneBox(), '0300123', null);
        fireEvent.keyDown(phoneBox(), { key: 'B' });
        expect(document.activeElement).toBe(search);
        expect((search as HTMLInputElement).value).toBe('B');
        expect(phoneBox().value).toBe('0300123');
      });

      it('× beside the customer goes back to a walk-in at the shop’s own prices', async () => {
        const f = payCounter();
        const search = await sold(f.counter);
        fireEvent.keyDown(window, { key: 'F4' });
        const d = within(await screen.findByRole('dialog'));
        fireEvent.change(d.getByLabelText(en.customer.search), { target: { value: 'khan' } });
        enter(d.getByLabelText(en.customer.search));
        await waitFor(() => expect(total()).toBe('Rs 4,275'));
        expect(screen.queryByRole('textbox', { name: en.bill.phone })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: en.bill.backToWalkIn }));
        await waitFor(() => expect(total()).toBe('Rs 4,500'));
        expect(f.bills.get('u1')!.customer).toBeNull();
        expect(phoneBox().value).toBe('');
        expect(document.activeElement).toBe(search);
      });

      it('the methods stand in one row, Bank transfer by its short name, and Split after them (W2-69)', async () => {
        const bank = {
          ...METHODS[1]!,
          id: 'pm2',
          code: 'bank_transfer' as const,
          name: 'Bank transfer',
          sort: 2,
        };
        const f = payCounter({
          checkout: () => Promise.resolve({ ...SETTINGS, methods: [METHODS[0]!, bank, ...METHODS.slice(1)] }),
        });
        await sold(f.counter);
        await pad().findByRole('button', { name: 'Bank transfer' });
        expect(
          pad()
            .getAllByRole('button')
            .map((b) => plain(b.textContent)),
        ).toEqual(['Cash F9', 'Bank', 'Raast', 'JazzCash', 'On account', 'Split']);
      });
    });

    // W2-69 (D-177): the owner hides Raast in the back office while the counter is open.
    describe('the note on the bill (W2-75, D-184)', () => {
      const noteBox = () =>
        screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.bill.note, hidden: true });
      const kept = (f: ReturnType<typeof payCounter>) => f.bills.get('u1')?.note;
      /** Keys into the note `every` ms apart from `from` on, as a person or a scanner sends them. */
      const press = (el: HTMLTextAreaElement, keys: string[], every: number, from = 10_000) => {
        let at = from;
        for (const k of keys) {
          const e = createEvent.keyDown(el, { key: k });
          Object.defineProperty(e, 'timeStamp', { value: at });
          if (fireEvent(el, e) && k.length === 1) fireEvent.change(el, { target: { value: el.value + k } });
          at += every;
        }
      };
      const pay = async (f: ReturnType<typeof payCounter>, n = 1) => {
        fireEvent.keyDown(document.activeElement ?? window, { key: 'F9' });
        enter(await within(await screen.findByRole('dialog')).findByLabelText(en.pay.cashReceived));
        await waitFor(() => expect(f.docs).toHaveLength(n));
      };

      it('Alt+N goes to it, Enter keeps it and goes back; it is on the bill and on the paper', async () => {
        const f = payCounter();
        const search = await sold(f.counter);
        expect(noteBox().value).toBe('');
        expect(noteBox().maxLength).toBe(200);
        expect(noteBox().getAttribute('dir')).toBe('auto');
        key('n', { altKey: true });
        expect(document.activeElement).toBe(noteBox());
        typeIn(noteBox(), 'Deliver to House 14-B. ');
        expect(document.activeElement).toBe(search);
        await waitFor(() => expect(kept(f)).toBe('Deliver to House 14-B. '));
        await pay(f);
        expect(f.docs[0]!.note).toBe('Deliver to House 14-B.');
        expect(f.printed[0]!.document.note).toBe('Deliver to House 14-B.');
        // The next bill starts without it.
        await waitFor(() => expect(noteBox().value).toBe(''));
      });

      it('is optional: a bill without one is paid as before and has none', async () => {
        const f = payCounter();
        await sold(f.counter);
        await pay(f);
        expect(f.docs[0]).not.toHaveProperty('note');
      });

      it('F9 in the middle of typing takes what is there; Esc puts back what was there', async () => {
        const f = payCounter();
        const search = await sold(f.counter);
        typeIn(noteBox(), 'Call first', null);
        fireEvent.keyDown(noteBox(), { key: 'Tab' });
        expect(document.activeElement).toBe(search);
        typeIn(noteBox(), 'Call first, then', 'Escape');
        expect(noteBox().value).toBe('Call first');
        expect(document.activeElement).toBe(search);
        typeIn(noteBox(), 'Call first. Gate 2', null);
        await pay(f);
        expect(f.docs[0]!.note).toBe('Call first. Gate 2');
      });

      it('is one paragraph: a pasted address loses its line breaks', async () => {
        const f = payCounter();
        await sold(f.counter);
        typeIn(noteBox(), 'House 14-B\nBlock 5\r\nGulshan', null);
        expect(noteBox().value).toBe('House 14-B Block 5 Gulshan');
      });

      it('says how many characters are left once 160 are typed', async () => {
        const f = payCounter();
        await sold(f.counter);
        typeIn(noteBox(), 'x'.repeat(159), null);
        expect(billPanel().textContent).not.toMatch(/left/);
        typeIn(noteBox(), 'x'.repeat(160), null);
        expect(within(billPanel()).getByText(i18n.t('bill.noteLeft', { count: 40 }))).toBeDefined();
        typeIn(noteBox(), 'x'.repeat(200), null);
        expect(within(billPanel()).getByText(i18n.t('bill.noteLeft', { count: 0 }))).toBeDefined();
      });

      it('a part scanned with the cursor in the note goes on the bill, and the note stays as it was', async () => {
        const f = payCounter();
        const search = await sold(f.counter);
        typeIn(noteBox(), 'Call before', null);
        press(noteBox(), [...'HOSE001', 'Enter'], 5);
        await waitFor(() => expect(total()).toBe('Rs 4,700'));
        expect(noteBox().value).toBe('Call before');
        expect(document.activeElement).toBe(search);
        expect((search as HTMLInputElement).value).toBe('');
        await waitFor(() => expect(kept(f)).toBe('Call before'));
      });

      it('the same code typed by a person is words of the note', async () => {
        const f = payCounter();
        await sold(f.counter);
        act(() => noteBox().focus());
        press(noteBox(), [...'HOSE001', 'Enter'], 120);
        expect(noteBox().value).toBe('HOSE001');
        await act(() => Promise.resolve());
        expect(total()).toBe('Rs 4,500');
      });

      it('a pick list scanned there opens its bill, with that bill’s own note', async () => {
        const f = payCounter();
        const search = await sold(f.counter);
        typeIn(noteBox(), 'For the van');
        key('F8');
        await screen.findByLabelText(en.hold.label);
        fireEvent.click(action(en.hold.action));
        await screen.findByText(en.bill.empty);
        expect(noteBox().value).toBe('');
        expect(f.held[0]!.bill.note).toBe('For the van');
        act(() => noteBox().focus());
        press(noteBox(), [...'C01-P000001', 'Enter'], 5);
        await waitFor(() => expect(total()).toBe('Rs 4,500'));
        expect(noteBox().value).toBe('For the van');
        expect(document.activeElement).toBe(search);
      });

      it('a bill voided and made again keeps its note', async () => {
        const f = payCounter();
        const box = await sold(f.counter);
        typeIn(noteBox(), 'Call before coming');
        await pay(f);
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'v', altKey: true });
        const list = within(await screen.findByRole('dialog'));
        fireEvent.click(await list.findByRole('option', { name: /C01-S000001/ }));
        await approveAs('wrong_price');
        await screen.findByRole('dialog', { name: 'C01-S000001 is voided' });
        fireEvent.click(action(en.void.reissueAction));
        await waitFor(() => expect(total()).toBe('Rs 4,500'));
        expect(noteBox().value).toBe('Call before coming');
      });
    });

    describe('a payment method hidden in the back office', () => {
      const pad = () => within(screen.getByRole('group', { name: en.pay.pad }));
      const HIDDEN: CheckoutSettings = { ...SETTINGS, methods: METHODS.filter((m) => m.code !== 'raast') };
      const hiding = () => {
        let now = SETTINGS;
        let nudge = () => {};
        const f = payCounter({
          checkout: () => Promise.resolve(now),
          listen: ({ onChanges }) => {
            nudge = onChanges;
            return () => undefined;
          },
        });
        return { f, hide: () => void (now = HIDDEN), nudge: () => nudge() };
      };

      it('leaves the payment buttons with the next sync, without a sale', async () => {
        const { f, hide, nudge } = hiding();
        await sold(f.counter);
        await pad().findByRole('button', { name: 'Raast' });
        hide();
        act(() => nudge());
        await waitFor(() => expect(pad().queryByRole('button', { name: 'Raast' })).toBeNull());
        expect(pad().getByRole('button', { name: 'JazzCash' })).toBeDefined();
        expect(lines()).toHaveLength(1);
      });

      it('pressed before that, opens nothing and says why; the bill stays', async () => {
        const { f, hide } = hiding();
        await sold(f.counter);
        const raast = await pad().findByRole('button', { name: 'Raast' });
        hide();
        fireEvent.click(raast);
        await waitFor(() => expect(notices().getByRole('alert').textContent).toBe(en.tender.unknown_method));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(pad().queryByRole('button', { name: 'Raast' })).toBeNull();
        expect(lines()).toHaveLength(1);
      });

      it('changes nothing in a split payment that is open', async () => {
        const { f, hide, nudge } = hiding();
        await sold(f.counter);
        fireEvent.keyDown(window, { key: 'F9', shiftKey: true });
        const d = within(await screen.findByRole('dialog'));
        fireEvent.click(d.getByRole('button', { name: 'Raast' }));
        fireEvent.change(d.getByLabelText('Raast amount'), { target: { value: '1000' } });
        hide();
        act(() => nudge());
        await act(() => Promise.resolve());
        expect(d.getByLabelText<HTMLInputElement>('Raast amount').value).toBe('1,000');
        await escape();
        await waitFor(() => expect(pad().queryByRole('button', { name: 'Raast' })).toBeNull());
      });
    });

    describe('Labour Charges (Alt+B, W2-39 part B, D-149)', () => {
      const FITTERS = [
        { id: 'f1', code: 'F01', name: 'Akram', active: true },
        { id: 'f2', code: 'F02', name: 'Sajid', active: false },
        { id: 'f3', code: 'F03', name: 'Rafiq', active: true },
      ];
      const labourCounter = () => payCounter({ fitters: () => Promise.resolve(FITTERS) });
      const labourRows = () => screen.queryAllByTestId('labour-line').map((r) => plain(r.textContent));
      /** Alt+B, a fitter and a charge, then Add to bill. */
      const charge = async (fitter: string, amount: string) => {
        fireEvent.keyDown(window, { key: 'b', altKey: true });
        const d = within(await screen.findByRole('dialog'));
        fireEvent.change(d.getByLabelText(en.labour.fitter), { target: { value: fitter } });
        fireEvent.change(d.getByLabelText(en.labour.charge), { target: { value: amount } });
        // Its button says what comes next: a manager, above the shop's limit (W2-59 part C).
        fireEvent.submit(d.getByLabelText(en.labour.charge).closest('form')!);
      };
      const payCash = async (f: ReturnType<typeof payCounter>, n: number) => {
        fireEvent.keyDown(window, { key: 'F9' });
        enter(await within(await screen.findByRole('dialog')).findByLabelText(en.pay.cashReceived));
        await waitFor(() => expect(f.docs).toHaveLength(n));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      };

      it('D on Labour Charges says why there is nothing to discount; ↓ from an item’s box stays (W2-80)', async () => {
        const f = labourCounter();
        const box = await sold(f.counter);
        await charge('f1', '1500');
        await waitFor(() => expect(labourRows()).toHaveLength(1));
        fireEvent.keyDown(box, { key: 'Tab' });
        await waitFor(() => expect(document.activeElement).toBe(billPanel()));
        byHand('d');
        expect(notices().getByRole('alert').textContent).toBe(en.labour.onlyRemove);
        expect(document.activeElement).toBe(billPanel());
        key('ArrowUp');
        byHand('p');
        expect(document.activeElement).toBe(lineBox(0, 'price'));
        key('ArrowDown');
        expect(document.activeElement).toBe(lineBox(0, 'price'));
      });

      it('offers the active fitters, refuses a charge of 0, and puts the line on the bill inside its total', async () => {
        const f = labourCounter();
        await sold(f.counter);
        expect(screen.getByRole('button', { name: (n) => n.startsWith(en.bill.labourAction) })).toBeDefined();
        fireEvent.keyDown(window, { key: 'b', altKey: true });
        const d = within(await screen.findByRole('dialog'));
        const fitter = d.getByLabelText<HTMLSelectElement>(en.labour.fitter);
        expect([...fitter.options].map((o) => o.textContent)).toEqual([
          en.labour.choose,
          'Akram · F01',
          'Rafiq · F03',
        ]);
        fireEvent.click(d.getByRole('button', { name: en.labour.add }));
        expect((await d.findByRole('alert')).textContent).toBe(en.labour.chooseFitter);
        fireEvent.change(fitter, { target: { value: 'f1' } });
        fireEvent.change(d.getByLabelText(en.labour.charge), { target: { value: '0' } });
        fireEvent.click(d.getByRole('button', { name: en.labour.add }));
        expect(await d.findByText(en.labour.invalidCharge)).toBeDefined();
        fireEvent.change(d.getByLabelText(en.labour.charge), { target: { value: '1,500' } });
        fireEvent.click(d.getByRole('button', { name: en.labour.add }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        // Under the limit: no PIN. The line reads LABOUR CHARGES with the fitter as a tag; the total includes it.
        expect(labourRows()).toEqual([`2${en.labour.lineName}AkramRs 1,500`]);
        expect(lines()).toHaveLength(2);
        expect(total()).toBe('Rs 6,000');
        await payCash(f, 1);
        const doc = f.docs[0]!;
        expect('labour' in doc && doc.labour).toEqual([{ lineNo: 2, fitterId: 'f1', amount: 150000 }]);
        expect(doc.amounts).toMatchObject({ subtotal: 450000, labourTotal: 150000, total: 600000 });
      });

      it('above the limit asks who may approve (the manager, not the salesman), and the line says who and why', async () => {
        const f = labourCounter();
        await sold(f.counter);
        await charge('f3', '12000');
        expect(await screen.findByText(en.labour.approval)).toBeDefined();
        // Esc gives the Labour pop-up back as it was; Enter asks again (W2-59 part C).
        await approval();
        await escape();
        const kept = await screen.findByRole('dialog', { name: en.labour.title });
        expect(within(kept).getByLabelText<HTMLInputElement>(en.labour.charge).value).toBe('12,000');
        expect(within(kept).getByLabelText<HTMLSelectElement>(en.labour.fitter).value).toBe('f3');
        expect(within(kept).getByText(i18n.t('labour.above', { limit: 'Rs 10,000' }))).toBeDefined();
        fireEvent.click(within(kept).getByRole('button', { name: en.pay.askManager }));
        expect(await screen.findByText(en.labour.approval)).toBeDefined();
        const dialog = await approval();
        expect(plain(dialog.getByText(en.labour.limit).closest('dl')!.textContent)).toBe(
          `${en.labour.fitter}Rafiq · F03${en.labour.limit}Rs 10,000${en.labour.charge}Rs 12,000`,
        );
        expect(await dialog.findByRole('button', { name: /Tariq Manager/ })).toBeDefined();
        expect(dialog.queryByRole('button', { name: /Asif Khan/ })).toBeNull();
        expect(labourRows()).toEqual([]);
        await approveAs('big_job');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(labourRows()[0]).toContain('Approved by Tariq Manager · Big job');
        expect(f.bills.get('u1')!.bill.labour).toEqual([
          {
            id: expect.any(String) as string,
            fitterId: 'f3',
            amount: 1200000,
            approval: expect.objectContaining({
              requestedBy: 'u1',
              approvedBy: 'm1',
              reason: 'big_job',
              values: { limit: 1000000, amount: 1200000 },
            }) as object,
          },
        ]);
        await payCash(f, 1);
        expect(f.docs[0]!.overrides).toEqual([
          expect.objectContaining({ kind: 'labour_over_limit', lineNo: 2, approvedBy: 'm1' }),
        ]);
      });

      it('Del takes a charge off; a bill of Labour Charges only is paid; + on a charge only says how it comes off', async () => {
        const f = labourCounter();
        const box = await sold(f.counter);
        await charge('f1', '800');
        await waitFor(() => expect(labourRows()).toHaveLength(1));
        fireEvent.keyDown(box, { key: 'Tab' });
        await waitFor(() => expect(document.activeElement).toBe(billPanel()));
        // The charge just added is selected.
        expect(lines()[1]!.getAttribute('aria-selected')).toBe('true');
        key('+');
        expect(await screen.findByText(en.labour.onlyRemove)).toBeDefined();
        key('ArrowUp');
        key('Delete');
        await waitFor(() => expect(lines()).toHaveLength(1));
        expect(total()).toBe('Rs 800');
        await payCash(f, 1);
        const doc = f.docs[0]!;
        expect(doc.lines).toEqual([]);
        expect('labour' in doc && doc.labour).toEqual([{ lineNo: 1, fitterId: 'f1', amount: 80000 }]);
      });

      it('Void and reissue keeps the Labour Charges, their fitter and their amount', async () => {
        const f = labourCounter();
        const box = await sold(f.counter);
        await charge('f1', '800');
        await waitFor(() => expect(labourRows()).toHaveLength(1));
        await payCash(f, 1);
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'v', altKey: true });
        const list = within(await screen.findByRole('dialog'));
        await list.findByRole('option', { name: /C01-S000001/ });
        enter(list.getByLabelText(en.void.search));
        await approveAs('wrong_price');
        fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${en.void.reissueAction}`) }));
        await waitFor(() => expect(total()).toBe('Rs 5,300'));
        expect(labourRows()).toEqual([`2${en.labour.lineName}AkramRs 800`]);
        await payCash(f, 2);
        const doc = f.docs[1]!;
        expect('labour' in doc && doc.labour).toEqual([{ lineNo: 2, fitterId: 'f1', amount: 80000 }]);
      });

      it('F8 holds a bill of Labour Charges only, and Shift+F8 brings it back with its fitter', async () => {
        const f = labourCounter();
        show(f.counter);
        await unlockAs(/Asif Khan/, '4831');
        await charge('f1', '800');
        await waitFor(() => expect(labourRows()).toHaveLength(1));
        key('F8');
        fireEvent.change(await screen.findByLabelText(en.hold.label), { target: { value: 'Fitting' } });
        fireEvent.click(action(en.hold.action));
        expect(await screen.findByText(en.bill.empty)).toBeDefined();
        expect(f.held.map((h) => h.label)).toEqual(['Fitting']);
        key('F8', { shiftKey: true });
        await waitFor(() =>
          expect(plain(screen.queryByRole('dialog')?.textContent)).toContain('1 lineRs 800'),
        );
        key('Enter');
        await waitFor(() => expect(labourRows()).toEqual([`1${en.labour.lineName}AkramRs 800`]));
      });

      it('recalling over a bill of Labour Charges only holds that one first (W2-60)', async () => {
        const f = labourCounter();
        await sold(f.counter);
        key('F8');
        await screen.findByLabelText(en.hold.label);
        fireEvent.click(action(en.hold.action));
        await screen.findByText(en.bill.empty);
        await charge('f1', '800');
        await waitFor(() => expect(labourRows()).toHaveLength(1));
        key('F8', { shiftKey: true });
        await waitFor(() => expect(screen.getByRole('listbox', { name: en.recall.title })).toBeDefined());
        await screen.findByRole('option');
        expect(screen.getByText(en.recall.holdsFirst)).toBeDefined();
        key('Enter');
        await waitFor(() => expect(total()).toBe('Rs 4,500'));
        expect(labourRows()).toEqual([]);
        expect(f.waiting().map((h) => h.bill.bill.labour?.map((l) => l.amount))).toEqual([[80000]]);
      });
    });

    describe('customers and credit (W1-09, POS spec §15)', () => {
      const strip = () => plain(screen.getByTestId('bill-customer').textContent);
      const pickKhan = async (by = '4567') => {
        fireEvent.keyDown(window, { key: 'F4' });
        const d = within(await screen.findByRole('dialog'));
        fireEvent.change(d.getByLabelText(en.customer.search), { target: { value: by } });
        const option = await d.findByRole('option', { name: /Khan Motors/ });
        expect(plain(option.textContent)).toContain('•••• 4567');
        expect(plain(option.textContent)).not.toContain('1234567');
        enter(d.getByLabelText(en.customer.search));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      };

      it('F4 finds a customer by phone and their tier sets the prices; back to walk-in returns to Retail', async () => {
        const f = payCounter();
        await sold(f.counter);
        await pickKhan();
        await waitFor(() => expect(total()).toBe('Rs 4,275'));
        // Who they are and what they pay; no balance (owner, W2-59).
        expect(strip()).toBe(
          `KMKhan Motors${['C0042', 'Karachi', '•••• 4567', 'Mechanic prices'].join(' · ')}${en.bill.changeCustomer} F4`,
        );
        expect(f.bills.get('u1')!.customer).toEqual({ id: 'p1', code: 'C0042', name: 'Khan Motors' });

        // With a customer on the bill, F4 opens on them: ↓ and Enter go back to walk-in.
        fireEvent.keyDown(window, { key: 'F4' });
        const d = within(await screen.findByRole('dialog'));
        expect(d.getAllByRole('option')[0]!.textContent).toContain('Khan Motors');
        fireEvent.keyDown(d.getByLabelText(en.customer.search), { key: 'ArrowDown' });
        enter(d.getByLabelText(en.customer.search));
        await waitFor(() => expect(total()).toBe('Rs 4,500'));
        expect(f.bills.get('u1')!.customer).toBeNull();
      });

      it('before anything is typed, F4 lists the customers billed here lately (W2-59 part C)', async () => {
        const f = payCounter({ recentCustomers: () => Promise.resolve(['p1', 'gone']) });
        await sold(f.counter);
        fireEvent.keyDown(window, { key: 'F4' });
        const d = within(await screen.findByRole('dialog'));
        expect(d.getByText(en.customer.recent)).toBeDefined();
        expect(d.getAllByRole('option').map((o) => o.querySelector('strong')!.textContent)).toEqual([
          'Khan Motors',
          en.customer.walkIn,
        ]);
        // Enter alone keeps the walk-in: nobody becomes the customer by accident.
        expect(d.getByRole('option', { selected: true }).textContent).toContain(en.customer.walkIn);
        fireEvent.click(d.getByRole('option', { name: /Khan Motors/ }));
        await waitFor(() => expect(total()).toBe('Rs 4,275'));
      });

      it('On account within the limit: the popup shows the figures, Enter finalizes with no cash', async () => {
        const f = payCounter();
        await sold(f.counter);
        await pickKhan('C0042');
        const pad = within(screen.getByRole('group', { name: en.pay.pad }));
        await waitFor(() =>
          expect(pad.getByRole('button', { name: 'On account' }).getAttribute('aria-disabled')).toBeNull(),
        );
        fireEvent.click(pad.getByRole('button', { name: 'On account' }));
        const d = within(await screen.findByRole('dialog'));
        expect(plain(d.getByTestId('credit-after').textContent)).toContain('Rs 8,775');
        expect(plain(d.getByTestId('credit-left').textContent)).toBe('Rs 91,225 left');
        fireEvent.click(d.getByRole('button', { name: new RegExp(`^${en.pay.finalize}`) }));
        await waitFor(() => expect(f.docs).toHaveLength(1));
        expect(f.docs[0]).toMatchObject({
          customerId: 'p1',
          payments: [{ method: 'on_account', amount: 427500 }],
          cashDue: 0,
          overrides: [],
          credit: { offline: false, balance: 450000 },
        });
        await waitFor(() =>
          expect(notice()).toEqual(['Bill C01-S000001 printed', 'Added to Khan Motors: Rs 4,275']),
        );
        expect(f.printed[0]!.customer).toEqual({ code: 'C0042', name: 'Khan Motors' });
      });

      it('over the limit, a manager approves with their own PIN and a credit reason', async () => {
        const f = payCounter();
        f.setCredit({ balance: 9800000 as Money });
        await sold(f.counter);
        await pickKhan('khan');
        fireEvent.click(
          within(screen.getByRole('group', { name: en.pay.pad })).getByRole('button', { name: 'On account' }),
        );
        const d = within(await screen.findByRole('dialog'));
        expect(plain(d.getByTestId('credit-left').textContent)).toBe('Rs 2,275 over');
        fireEvent.click(d.getByRole('button', { name: en.pay.askManager }));
        expect(await screen.findByText(en.approval.credit_limit)).toBeDefined();
        expect(f.docs).toHaveLength(0);
        // Esc gives the On account pop-up back, the bill still unpaid; its button asks again (W2-59 part C).
        await approval();
        await escape();
        const below = await screen.findByRole('dialog', { name: en.credit.title });
        expect(screen.queryByText(en.approval.credit_limit)).toBeNull();
        fireEvent.click(within(below).getByRole('button', { name: en.pay.askManager }));
        expect(await screen.findByText(en.approval.credit_limit)).toBeDefined();
        // The figures behind it: 98,000 owed, 4,275 more, against 100,000.
        const asked = (await approval()).getByTestId('approval-amount');
        expect(plain(asked.closest('dl')!.textContent)).toBe(
          [
            ...[
              'Customer',
              'Khan Motors',
              en.approval.balance,
              'Rs 98,000',
              en.approval.thisBill,
              'Rs 4,275',
            ],
            ...[en.approval.limit, 'Rs 100,000', en.approval.overLimit, 'Rs 2,275'],
          ].join(''),
        );
        // The manager (short code 41) approves with their own PIN; the credit reasons are offered.
        expect(screen.getByRole<HTMLSelectElement>('combobox', { name: en.approval.reason }).value).toBe(
          'pay_soon',
        );
        await approveAs(null);
        await waitFor(() => expect(f.docs).toHaveLength(1));
        expect(f.docs[0]!.overrides).toMatchObject([
          { kind: 'credit_limit', requestedBy: 'u1', approvedBy: 'm1', reason: 'pay_soon' },
        ]);
      });

      it('On account stays off for a customer without credit, and for a seller without pos.credit.sell', async () => {
        const button = () =>
          within(screen.getByRole('group', { name: en.pay.pad })).getByRole('button', { name: 'On account' });
        const off = () => button().getAttribute('aria-disabled');
        const noCredit = payCounter({
          customers: () => Promise.resolve([{ ...KHAN, account: { ...KHAN.account, creditAllowed: false } }]),
        });
        await sold(noCredit.counter);
        await pickKhan();
        await waitFor(() => expect(strip()).toContain('Khan Motors'));
        expect([off(), button().title]).toEqual(['true', en.credit.needsCustomer]);
        cleanup();

        const seller = payCounter({
          grants: (id) =>
            Promise.resolve(
              id === 'm1'
                ? [role('manager')]
                : [{ ...role('salesman'), permissions: ['pos.sale.create', 'pos.sale.hold'] }],
            ),
        });
        await sold(seller.counter);
        await pickKhan();
        await waitFor(() => expect(button().title).toBe(en.credit.notPermitted));
        expect(off()).toBe('true');
      });

      it('a walk-in may leave a phone in the customer pop-up too: the same as in the bill’s box, stored normalized', async () => {
        const f = payCounter();
        await sold(f.counter);
        fireEvent.keyDown(window, { key: 'F4' });
        const d = within(await screen.findByRole('dialog'));
        const phone = d.getByLabelText(en.customer.walkinPhone);
        fireEvent.change(phone, { target: { value: '12' } });
        enter(phone);
        expect(await d.findByText(en.bill.badPhone)).toBeDefined();
        fireEvent.change(phone, { target: { value: '+92 300 1234567' } });
        enter(phone);
        await waitFor(() => expect(phoneBox().value).toBe('+92 300 1234567'));
        fireEvent.keyDown(window, { key: 'F9' });
        enter(await within(await screen.findByRole('dialog')).findByLabelText(en.pay.cashReceived));
        await waitFor(() => expect(f.docs).toHaveLength(1));
        expect(f.docs[0]).toMatchObject({ customerId: null, walkinPhone: '03001234567' });
      });
    });

    it("Alt+P opens Find bill; P on this counter's bill prints a copy marked REPRINT on C01, kept for the audit log", async () => {
      const f = payCounter();
      const box = await sold(f.counter);
      fireEvent.keyDown(window, { key: 'F9' });
      enter(await within(await screen.findByRole('dialog')).findByLabelText(en.pay.cashReceived));
      await waitFor(() => expect(f.printed).toHaveLength(1));
      await waitFor(() => expect(document.activeElement).toBe(box));
      fireEvent.keyDown(window, { key: 'p', altKey: true });
      const d = within(await screen.findByRole('dialog', { name: en.findBill.title }));
      const option = await d.findByRole('option', { name: /C01-S000001/ });
      expect(option.getAttribute('aria-selected')).toBe('true');
      expect(within(option).getByText(en.findBill.mine)).toBeDefined();
      // Enter opens it as an invoice; P prints the copy.
      fireEvent.keyDown(d.getByLabelText(en.findBill.search), { key: 'Enter' });
      const sheet = await d.findByTestId('bill-sheet');
      expect(sheet.textContent).toContain(en.findBill.sheet.source.counter);
      fireEvent.keyDown(sheet, { key: 'p' });
      await waitFor(() => expect(f.printed).toHaveLength(2));
      expect(f.printed[1]!.reprint).toMatchObject({ by: 'Asif Khan', counter: 'C01' });
      expect(f.printed[1]!.document).toEqual(f.docs[0]);
      expect(f.printed[1]!.items['BRPD001']?.code).toBe('BRPD001');
      expect(f.reprints).toEqual(['C01-S000001 u1']);
      await d.findByText('Copy of C01-S000001 printed');
    });

    it('F3 in Find bill opens Return with that bill already chosen (W2-49)', async () => {
      const f = payCounter();
      const box = await sold(f.counter);
      fireEvent.keyDown(window, { key: 'F9' });
      enter(await within(await screen.findByRole('dialog')).findByLabelText(en.pay.cashReceived));
      await waitFor(() => expect(f.docs).toHaveLength(1));
      // Paid at the desk: a return (guard 1 sends an unpaid bill of today to the void, W1-23).
      f.setDesk({ status: 'received', at: '2026-11-03T09:10:00.000Z', cashierName: 'Ali' });
      await waitFor(() => expect(document.activeElement).toBe(box));
      fireEvent.keyDown(window, { key: 'p', altKey: true });
      const d = within(await screen.findByRole('dialog', { name: en.findBill.title }));
      await d.findByRole('option', { name: /C01-S000001/ });
      fireEvent.keyDown(d.getByLabelText(en.findBill.search), { key: 'F3' });
      await screen.findByRole('dialog', { name: /Return from C01-S000001/ });
    });

    it("a copy of another counter's bill prints from the server's bill, kept for the audit log by its id", async () => {
      const f = payCounter();
      await sold(f.counter);
      const kept: string[] = [];
      f.counter.recordReprint = (r) => {
        kept.push(`${r.documentId} ${r.number}`);
        return Promise.resolve({ ...r, id: 'rp1', pushedAt: null });
      };
      const other: FindBillRow = {
        id: 'id-other',
        number: 'C02-S000412',
        counter: 'C02',
        kind: 'sale',
        businessDate: '2026-11-03',
        createdAt: '2026-11-03T08:00:00.000Z',
        customer: null,
        walkinPhone: null,
        lines: 1,
        paidBy: 'cash',
        total: 450000 as Money,
        status: 'finalized',
        replaces: null,
      };
      f.counter.findBillList = () => Promise.resolve({ today: '2026-11-03', ids: [other.id], rows: [other] });
      f.counter.findBillDetail = () =>
        Promise.resolve({
          row: other,
          document: null,
          voided: null,
          summary: null,
          customer: null,
          since: [],
          returns: [],
          copiesHere: 0,
          items: {},
        });
      f.counter.serverBill = () =>
        Promise.resolve({
          money: { locale: 'en-PK', currency: 'PKR', minorUnits: 2 },
          values: false,
          canTrace: false,
          bill: {
            id: 'id-other',
            number: 'C02-S000412',
            kind: 'sale',
            status: 'finalized',
            businessDate: '2026-11-03',
            createdAt: '2026-11-03T08:00:00.000Z',
            device: 'C02',
            priceTier: 'Retail',
            salesman: 'Sara',
            held: null,
            customer: null,
            walkinPhone: null,
            code: 'C02-S000412 4500',
            returnOfDate: null,
            noReceiptRef: null,
          },
          sheet: { shopName: 'Delux Autos', headerLines: [], policy: null, paperFormat: 'a5' },
          handover: { status: 'received', number: null, desk: null, cashier: null, at: null },
          void: null,
          lines: [
            {
              lineNo: 1,
              itemId: 'BRPD001',
              code: 'BRPD001',
              name: 'BRAKE PADS',
              variant: null,
              location: 'SHOP',
              unit: 'PCS',
              qty: 1000,
              allowsFraction: false,
              listPrice: 450000,
              unitPrice: 450000,
              lineDiscount: 0,
              amount: 450000,
              billShare: 0,
              lineTotal: 450000,
              approvals: [],
              returned: null,
              cost: null,
              profit: null,
              noCost: false,
            },
          ],
          labour: [],
          totals: { lines: 450000, billDiscount: 0, rounding: 0, tax: 0, labour: 0, total: 450000 },
          billApprovals: [],
          payments: [
            {
              method: 'cash',
              name: 'Cash',
              amount: 450000,
              cashReceived: null,
              change: 0,
              reference: null,
              bank: null,
            },
          ],
          cost: null,
          related: { returns: [], returnOf: null, reissueOf: null, approvals: [], journal: null },
          copies: 0,
        });
      fireEvent.keyDown(window, { key: 'p', altKey: true });
      const d = within(await screen.findByRole('dialog', { name: en.findBill.title }));
      fireEvent.keyDown(await d.findByRole('option', { name: /C02-S000412/ }), { key: 'p' });
      await d.findByText('Copy of C02-S000412 printed');
      expect(kept).toEqual(['id-other C02-S000412']);
      const job = f.printed.at(-1)!;
      expect([job.document.number, job.document.cashDue, job.sellerName]).toEqual([
        'C02-S000412',
        450000,
        'Sara',
      ]);
      expect(job.reprint).toMatchObject({ by: 'Asif Khan', counter: 'C01' });
      // The item as this counter names it on its own bills (with its size), not the server's bare name.
      expect(job.items['BRPD001']?.name).toBe('BRAKE PADS FRONT COROLLA FRONT');
    });

    describe('void and reissue (POS-11, POS spec §18, W1-12)', () => {
      const payCash = async (f: ReturnType<typeof payCounter>, n: number) => {
        fireEvent.keyDown(window, { key: 'F9' });
        enter(await within(await screen.findByRole('dialog')).findByLabelText(en.pay.cashReceived));
        await waitFor(() => expect(f.docs).toHaveLength(n));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      };

      it("Alt+V voids a bill with the manager's PIN and a reason, prints it as VOID, and reissues it linked", async () => {
        const f = payCounter();
        const box = await sold(f.counter);
        await payCash(f, 1);
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'v', altKey: true });
        const list = within(await screen.findByRole('dialog'));
        await list.findByRole('option', { name: /C01-S000001/ });
        enter(list.getByLabelText(en.void.search));
        expect(await screen.findByText(en.void.deskStatus.pending)).toBeDefined();
        await approval();
        // Esc goes back to the list, the bill still there to choose (W2-59 part D).
        const again = await back(en.void.title);
        expect(again.getByRole('option', { selected: true }).textContent).toContain('C01-S000001');
        enter(again.getByLabelText(en.void.search));
        const asked = (await approval()).getByTestId('approval-amount');
        expect(plain(asked.textContent)).toBe('Rs 4,500');
        expect(plain(asked.closest('dl')!.textContent)).toMatch(/^CustomerWalk-inMade byAsif Khan, /);
        await approveAs('wrong_price');

        const voided = within(await screen.findByRole('dialog', { name: 'C01-S000001 is voided' }));
        expect(plain(voided.getByText('1 line').closest('div')!.textContent)).toContain('Rs 4,500');
        // The voided bill's cash is no longer to be brought to the desk (W2-59).
        expect(notice()).toBeNull();
        expect(f.voids.map((v) => [v.req.userId, v.req.approverId, v.req.reason, v.req.deskStatus])).toEqual([
          ['u1', 'm1', 'wrong_price', 'pending'],
        ]);
        expect(f.printed[1]!.document).toEqual(f.docs[0]);
        expect(f.printed[1]!.voided).toMatchObject({
          number: 'C01-V000001',
          by: 'Asif Khan',
          approvedBy: 'Tariq Manager',
          reason: en.override.reason.wrong_price,
        });

        fireEvent.click(action(en.void.reissueAction));
        await waitFor(() => expect(total()).toBe('Rs 4,500'));
        expect(screen.getByText('Reissue of C01-S000001')).toBeDefined();
        await payCash(f, 2);
        const reissued = f.docs[1]!;
        expect(reissued.version === 1 && reissued.reissueOf).toEqual({
          id: f.docs[0]!.id,
          number: 'C01-S000001',
        });
        expect(f.docs[1]!.number).toBe('C01-S000002');
      });

      it('No, done leaves the bill voided and says it is printed (W2-59)', async () => {
        const f = payCounter();
        const box = await sold(f.counter);
        await payCash(f, 1);
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'v', altKey: true });
        const list = within(await screen.findByRole('dialog'));
        fireEvent.click(await list.findByRole('option', { name: /C01-S000001/ }));
        await approveAs('duplicate_bill');
        await screen.findByRole('dialog', { name: 'C01-S000001 is voided' });
        fireEvent.click(action(en.void.noReissue));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(notices().getByText('C01-S000001 voided and printed as VOID')).toBeDefined();
        expect(screen.getByText(en.bill.empty)).toBeDefined();
        await waitFor(() => expect(document.activeElement).toBe(box));
      });

      it('reissue over an open bill holds that one first; when it can’t be, it says why and the void stands (W2-59)', async () => {
        const f = payCounter();
        const box = await sold(f.counter);
        await payCash(f, 1);
        await waitFor(() => expect(document.activeElement).toBe(box));
        await add(box, 'hose');
        fireEvent.keyDown(window, { key: 'v', altKey: true });
        const list = within(await screen.findByRole('dialog'));
        fireEvent.click(await list.findByRole('option', { name: /C01-S000001/ }));
        await approveAs('wrong_price');
        const voided = within(await screen.findByRole('dialog', { name: 'C01-S000001 is voided' }));
        expect(voided.getByText(en.recall.holdsFirst)).toBeDefined();
        const openOver = f.counter.openOver.bind(f.counter);
        f.counter.openOver = () => Promise.reject(new DomainError('return_open', 'a return is open'));
        fireEvent.click(voided.getByRole('button', { name: en.void.holdAndReissue }));
        expect((await voided.findByRole('alert')).textContent).toBe(en.hold.error.return_open);
        expect([total(), f.held.length, f.voids.length]).toEqual(['Rs 200', 0, 1]);

        f.counter.openOver = openOver;
        fireEvent.click(voided.getByRole('button', { name: en.void.holdAndReissue }));
        await waitFor(() => expect(total()).toBe('Rs 4,500'));
        expect(screen.getByText('Reissue of C01-S000001')).toBeDefined();
        expect(notices().getByText(en.recall.held)).toBeDefined();
        expect(f.held.map((h) => h.bill.bill.lines.map((l) => l.itemId))).toEqual([['HOSE001']]);
      });

      it('refuses a bill the cash desk has taken, saying when and by whom', async () => {
        const f = payCounter();
        const box = await sold(f.counter);
        await payCash(f, 1);
        f.setDesk({ status: 'received', at: '2026-11-03T09:05:00.000Z', cashierName: 'Ali' });
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'v', altKey: true });
        const list = within(await screen.findByRole('dialog'));
        await list.findByRole('option', { name: /C01-S000001/ });
        enter(list.getByLabelText(en.void.search));
        expect(
          await list.findByText(/C01-S000001 was handed over at 2:05.(PM|pm) by Ali. Use a return/),
        ).toBeDefined();
        // The list stays, to choose another; moving on takes the words away (W2-59 part D).
        fireEvent.change(list.getByLabelText(en.void.search), { target: { value: 'C01' } });
        expect(list.queryByRole('alert')).toBeNull();
        expect(f.voids).toEqual([]);
      });

      it('offline asks whether the customer has paid at the desk; a salesman cannot approve (W1-23)', async () => {
        const f = payCounter();
        const box = await sold(f.counter);
        await payCash(f, 1);
        f.setDesk({ status: 'unknown', at: null, cashierName: null });
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'v', altKey: true });
        const list = within(await screen.findByRole('dialog'));
        await list.findByRole('option', { name: /C01-S000001/ });
        enter(list.getByLabelText(en.void.search));
        const question = within(await screen.findByRole('dialog', { name: en.void.ask.cashTitle }));
        expect(plain(question.getByText('Cash for C01-S000001').parentElement!.textContent)).toContain(
          'Rs 4,500',
        );
        // Yes has the keys: Enter never voids a bill that may have been paid (W2-61, W2-59 part D).
        await waitFor(() => expect(document.activeElement?.textContent).toBe(en.void.ask.cashYes));
        const again = await back(en.void.title);
        enter(again.getByLabelText(en.void.search));
        fireEvent.click(await screen.findByRole('button', { name: en.void.ask.cashNo }));
        // The salesman isn't offered as the approver (W2-22); the approver sees what was answered.
        const dialog = await approval();
        expect(dialog.queryByRole('button', { name: /Asif Khan/ })).toBeNull();
        expect(dialog.getByText(en.void.answer.not_arrived)).toBeDefined();
        expect(f.voids).toEqual([]);
      });

      it("a bill paid by Raast always asks whether the shop's account received it, online too (W1-23)", async () => {
        const f = payCounter();
        const box = await sold(f.counter);
        const pad = within(screen.getByRole('group', { name: en.pay.pad }));
        fireEvent.click(pad.getByRole('button', { name: 'Raast' }));
        const reference = await within(await screen.findByRole('dialog')).findByLabelText(
          referenceOf('raast'),
        );
        fireEvent.change(reference, { target: { value: 'RST-5512' } });
        enter(reference);
        await waitFor(() => expect(f.docs).toHaveLength(1));
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'v', altKey: true });
        const list = within(await screen.findByRole('dialog'));
        await list.findByRole('option', { name: /C01-S000001/ });
        enter(list.getByLabelText(en.void.search));
        const question = within(await screen.findByRole('dialog', { name: en.void.ask.accountTitle }));
        expect(plain(question.getByText('Raast for C01-S000001').parentElement!.textContent)).toContain(
          'Rs 4,500',
        );
        // One payment: the answers say what each does. Not received: the void goes on, and the approver sees the answer.
        expect(question.getByRole('button', { name: en.void.ask.returnIt })).toBeDefined();
        fireEvent.click(question.getByRole('button', { name: en.void.ask.voidIt }));
        expect(await screen.findByText(i18n.t('void.why', { number: 'C01-S000001' }))).toBeDefined();
        expect(screen.getByText(en.void.answer.not_arrived).closest('div')!.textContent).toBe(
          `Raast${en.void.answer.not_arrived}`,
        );
        expect(screen.queryByText(en.void.payment)).toBeNull();
      });

      it('offline, answered they have paid: no void, the return opens on that bill (W1-23)', async () => {
        const f = payCounter();
        const box = await sold(f.counter);
        await payCash(f, 1);
        f.setDesk({ status: 'unknown', at: null, cashierName: null });
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'v', altKey: true });
        const list = within(await screen.findByRole('dialog'));
        await list.findByRole('option', { name: /C01-S000001/ });
        enter(list.getByLabelText(en.void.search));
        fireEvent.click(await screen.findByRole('button', { name: en.void.ask.cashYes }));
        // The return opens on that bill, its lines ready to mark; nothing was voided.
        expect(await screen.findByRole('dialog', { name: /Return from C01-S000001/ })).toBeDefined();
        expect(f.voids).toEqual([]);
      });
    });

    describe('void of a return (W2-54: the server takes it while the refund is still at the desk)', () => {
      /** A cash sale, then a return of it as the counter stores one, refunded by `method`. */
      const withReturn = async (method: 'cash' | 'raast' = 'cash') => {
        const f = payCounter();
        const box = await sold(f.counter);
        fireEvent.keyDown(window, { key: 'F9' });
        enter(await within(await screen.findByRole('dialog')).findByLabelText(en.pay.cashReceived));
        await waitFor(() => expect(f.docs).toHaveLength(1));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        const s = f.docs[0]!;
        f.docs.push({
          ...s,
          id: 'ret-1',
          number: 'C01-S000002',
          amounts: { ...s.amounts, total: -450000 as Money },
          cashDue: (method === 'cash' ? -450000 : 0) as Money,
          payments: [{ method, amount: -450000 as Money, cashReceived: null, changeDue: 0, reference: null }],
        } as AnySaleDocument);
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'v', altKey: true });
        const list = within(await screen.findByRole('dialog'));
        fireEvent.change(list.getByLabelText(en.void.search), { target: { value: 'C01-S000002' } });
        await list.findByRole('option', { name: /C01-S000002/ });
        return { f, choose: () => enter(list.getByLabelText(en.void.search)) };
      };

      it('offline asks whether the cash desk paid out its refund, then the approver sees that answer', async () => {
        const { f, choose } = await withReturn();
        f.setDesk({ status: 'unknown', at: null, cashierName: null });
        choose();
        const question = within(await screen.findByRole('dialog', { name: en.void.ask.refundTitle }));
        expect(question.getByText('Refund for C01-S000002')).toBeDefined();
        fireEvent.click(question.getByRole('button', { name: en.void.ask.refundNo }));
        const dialog = await approval();
        expect(dialog.getByText(i18n.t('void.why', { number: 'C01-S000002' }))).toBeDefined();
        expect(dialog.getByText(en.void.refundAnswer.not_arrived)).toBeDefined();
        expect(f.voids).toEqual([]);
      });

      it('offline, answered that the refund was paid out: refused, and no return opens', async () => {
        const { f, choose } = await withReturn();
        f.setDesk({ status: 'unknown', at: null, cashierName: null });
        choose();
        fireEvent.click(await screen.findByRole('button', { name: en.void.ask.refundYes }));
        expect(
          await screen.findByText(en.void.refundPaid.replace('{{number}}', 'C01-S000002')),
        ).toBeDefined();
        expect(screen.getByRole('dialog', { name: en.void.title })).toBeDefined();
        expect(f.voids).toEqual([]);
      });

      it('a return whose refund the desk paid out is refused, saying when and by whom', async () => {
        const { f, choose } = await withReturn();
        f.setDesk({ status: 'paid_out', at: '2026-11-03T09:05:00.000Z', cashierName: 'Ali' });
        choose();
        expect(
          await screen.findByText(
            /C01-S000002's refund was paid out at 2:05.(PM|pm) by Ali: it can't be voided/,
          ),
        ).toBeDefined();
        expect(screen.getByRole('dialog', { name: en.void.title })).toBeDefined();
        expect(f.voids).toEqual([]);
      });

      it('a return refunded by Raast is refused: the refund has left the shop', async () => {
        const { f, choose } = await withReturn('raast');
        choose();
        expect(
          await screen.findByText("C01-S000002's refund was sent by Raast: it can't be voided."),
        ).toBeDefined();
        expect(f.voids).toEqual([]);
      });
    });

    describe('return and exchange (POS-12, POS spec §19, W1-13)', () => {
      const payCash = async (f: ReturnType<typeof payCounter>, n: number) => {
        fireEvent.keyDown(window, { key: 'F9' });
        enter(await within(await screen.findByRole('dialog')).findByLabelText(en.pay.cashReceived));
        await waitFor(() => expect(f.docs).toHaveLength(n));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      };

      it('F3 finds a paid bill, takes one pad back, and F9 refunds it in cash at the desk, printed as RETURN', async () => {
        const f = payCounter();
        const box = await sold(f.counter);
        await payCash(f, 1);
        // Paid at the desk: a return (guard 1 sends an unpaid bill of today to the void, W1-23).
        f.setDesk({ status: 'received', at: '2026-11-03T09:10:00.000Z', cashierName: 'Ali' });
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'F3' });
        const find = within(await screen.findByRole('dialog'));
        fireEvent.change(find.getByLabelText(en.return.search), { target: { value: 'C01-S000001' } });
        await find.findByRole('option', { name: /C01-S000001/ });
        enter(find.getByLabelText(en.return.search));
        const marks = within(await screen.findByRole('dialog', { name: /Return from C01-S000001/ }));
        fireEvent.change(marks.getByLabelText(`${en.return.qtyBack} · BRAKE PADS FRONT COROLLA`), {
          target: { value: '1' },
        });
        enter(marks.getByLabelText(`${en.return.qtyBack} · BRAKE PADS FRONT COROLLA`));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByTestId('returned-line').textContent).toContain(en.return.reason.wrong_part);
        expect(total()).toContain('4,500');

        fireEvent.keyDown(window, { key: 'F9' });
        const refund = within(await screen.findByRole('dialog', { name: en.refund.title.cash }));
        expect(plain(refund.getByTestId('refund-total').textContent)).toBe('Rs 4,500');
        fireEvent.submit(refund.getByTestId('refund-total').closest('form')!);
        await waitFor(() => expect(f.docs).toHaveLength(2));
        const r = f.docs[1]!;
        expect([r.version, r.kind, r.cashDue, r.handoverStatus]).toEqual([2, 'return', -450000, 'pending']);
        expect(r.version === 2 && r.returnOf).toEqual({
          id: f.docs[0]!.id,
          number: 'C01-S000001',
          businessDate: f.docs[0]!.businessDate,
        });
        expect(f.printed.at(-1)!.document).toEqual(r);
        await waitFor(() =>
          expect(notice()).toEqual(['Return C01-S000002 printed', 'Refund at the cash desk: Rs 4,500']),
        );
      });

      describe('Labour Charges on a return (W2-39 part B, D-149)', () => {
        const FITTERS = [{ id: 'f1', code: 'F01', name: 'Akram', active: true }];
        /** A pad and Rs 1,500 of Labour Charges by Akram, paid; then F3 opens the bill. */
        const soldWithLabour = async () => {
          const f = payCounter({ fitters: () => Promise.resolve(FITTERS) });
          const box = await sold(f.counter);
          fireEvent.keyDown(window, { key: 'b', altKey: true });
          const d = within(await screen.findByRole('dialog'));
          fireEvent.change(d.getByLabelText(en.labour.fitter), { target: { value: 'f1' } });
          fireEvent.change(d.getByLabelText(en.labour.charge), { target: { value: '1500' } });
          fireEvent.click(d.getByRole('button', { name: en.labour.add }));
          await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
          await payCash(f, 1);
          f.setDesk({ status: 'received', at: '2026-11-03T09:10:00.000Z', cashierName: 'Ali' });
          await waitFor(() => expect(document.activeElement).toBe(box));
          return f;
        };
        const openReturn = async () => {
          fireEvent.keyDown(window, { key: 'F3' });
          const find = within(await screen.findByRole('dialog'));
          fireEvent.change(find.getByLabelText(en.return.search), { target: { value: 'C01-S000001' } });
          await find.findByRole('option', { name: /C01-S000001/ });
          enter(find.getByLabelText(en.return.search));
          return within(await screen.findByRole('dialog', { name: /Return from C01-S000001/ }));
        };
        const refundCash = async (f: ReturnType<typeof payCounter>, n: number, amount: string) => {
          fireEvent.keyDown(window, { key: 'F9' });
          const refund = within(await screen.findByRole('dialog', { name: en.refund.title.cash }));
          expect(plain(refund.getByTestId('refund-total').textContent)).toBe(amount);
          fireEvent.submit(refund.getByTestId('refund-total').closest('form')!);
          await waitFor(() => expect(f.docs).toHaveLength(n));
        };

        it('lists them under the items, not refunded; the items come back alone, and new labour can be added', async () => {
          const f = await soldWithLabour();
          const marks = await openReturn();
          expect(plain(marks.getByTestId('return-labour').textContent)).toBe(
            `Labour Charges · Akram${en.return.labourKept}${en.return.refundLabour_one}Rs 1,500`,
          );
          expect(marks.getByLabelText<HTMLInputElement>(en.return.refundLabour_one).checked).toBe(false);
          fireEvent.change(marks.getByLabelText(`${en.return.qtyBack} · BRAKE PADS FRONT COROLLA`), {
            target: { value: '1' },
          });
          enter(marks.getByLabelText(`${en.return.qtyBack} · BRAKE PADS FRONT COROLLA`));
          await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
          expect(screen.queryByTestId('returned-labour')).toBeNull();
          // An exchange can add new Labour Charges, as any bill can: Rs 4,500 back, Rs 800 charged.
          fireEvent.keyDown(window, { key: 'b', altKey: true });
          const d = within(await screen.findByRole('dialog'));
          fireEvent.change(d.getByLabelText(en.labour.fitter), { target: { value: 'f1' } });
          fireEvent.change(d.getByLabelText(en.labour.charge), { target: { value: '800' } });
          fireEvent.click(d.getByRole('button', { name: en.labour.add }));
          await waitFor(() => expect(total()).toBe('-Rs 3,700'));
          await refundCash(f, 2, 'Rs 3,700');
          const r = f.docs[1]!;
          expect(r.kind).toBe('exchange');
          expect(r.labour).toEqual([{ lineNo: 2, fitterId: 'f1', amount: 80000 }]);
        });

        it("ticked, a manager's PIN lets them come back whole, once", async () => {
          const f = await soldWithLabour();
          const marks = await openReturn();
          fireEvent.click(marks.getByLabelText(en.return.refundLabour_one));
          expect(plain(marks.getByTestId('return-refund').textContent)).toBe('Rs 1,500');
          fireEvent.submit(marks.getByLabelText(en.return.refundLabour_one).closest('form')!);
          // Labour Charges only: the salesman's role may return items, not refund the fitter's work.
          expect(await screen.findByText(en.return.need.labour_refund)).toBeDefined();
          const dialog = await approval();
          expect(plain(dialog.getByText('Labour Charges · Akram').closest('div')!.textContent)).toBe(
            'Labour Charges · AkramRs 1,500',
          );
          // Esc goes back to the marks as they were (W2-59 part D).
          const kept = await back(/Return from C01-S000001/);
          expect(kept.getByLabelText<HTMLInputElement>(en.return.refundLabour_one).checked).toBe(true);
          fireEvent.submit(kept.getByLabelText(en.return.refundLabour_one).closest('form')!);
          await approveAs(null);
          await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
          expect(plain(screen.getByTestId('returned-labour').textContent)).toBe(
            `${en.labour.lineName}Akram-Rs 1,500`,
          );
          expect(total()).toBe('-Rs 1,500');
          await refundCash(f, 2, 'Rs 1,500');
          const r = f.docs[1]!;
          expect([r.kind, r.lines]).toEqual(['return', []]);
          expect(r.labour).toEqual([
            {
              lineNo: 1,
              fitterId: 'f1',
              amount: -150000,
              returnOf: { documentId: f.docs[0]!.id, number: 'C01-S000001', lineNo: 2 },
            },
          ]);
          expect(r.overrides).toEqual([expect.objectContaining({ kind: 'labour_refund', approvedBy: 'm1' })]);
          expect(f.printed.at(-1)!.fitters).toMatchObject({ f1: 'Akram' });
          // Once: the bill now says so, and nothing to tick.
          await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
          const again = await openReturn();
          expect(plain(again.getByTestId('return-labour').textContent)).toContain(en.return.labourRefunded);
          expect(again.queryByLabelText(en.return.refundLabour_one)).toBeNull();
        });
      });

      it('F3 by an old number lists the current version of a bill corrected in the back office (W2-50)', async () => {
        const f = payCounter();
        const box = await sold(f.counter);
        await payCash(f, 1);
        f.counter.findBills = () =>
          Promise.resolve([
            {
              id: 'id-corrected',
              number: 'C02-S000412-1',
              businessDate: '2026-11-03',
              createdAt: '2026-11-03T09:00:00.000Z',
              total: 500000 as Money,
              customerId: null,
              kind: 'sale',
              lineCount: 2,
              replacedNumber: 'C02-S000412',
            },
          ]);
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'F3' });
        const find = within(await screen.findByRole('dialog'));
        fireEvent.change(find.getByLabelText(en.return.search), { target: { value: 'C02-S000412' } });
        const option = await find.findByRole('option', { name: /C02-S000412-1/ });
        expect(option.textContent).toContain('C02-S000412 was corrected: this is its current version');
      });

      it('Change opens the return as it was marked; the new items stay, and Cancel changes nothing (W2-59 part E)', async () => {
        const f = payCounter();
        const box = await sold(f.counter);
        await payCash(f, 1);
        f.setDesk({ status: 'received', at: '2026-11-03T09:10:00.000Z', cashierName: 'Ali' });
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'F3' });
        const find = within(await screen.findByRole('dialog'));
        fireEvent.change(find.getByLabelText(en.return.search), { target: { value: 'C01-S000001' } });
        enter(find.getByLabelText(en.return.search));
        const PADS = `${en.return.qtyBack} · BRAKE PADS FRONT COROLLA`;
        const REASON = `${en.return.reasonLabel} · BRAKE PADS FRONT COROLLA`;
        const marks = async () =>
          within(await screen.findByRole('dialog', { name: /Return from C01-S000001/ }));
        const first = await marks();
        fireEvent.change(first.getByLabelText(PADS), { target: { value: '1' } });
        enter(first.getByLabelText(PADS));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByTestId('return-source').textContent).toBe('Returned from C01-S000001');
        expect(screen.getByText(en.bill.exchangeHint)).toBeDefined();
        expect(screen.queryByText(en.bill.newItems)).toBeNull();

        // An exchange: the hose goes out, under its own heading, and stays while the return is changed.
        await add(box, 'hose');
        expect(screen.getByText(en.bill.newItems)).toBeDefined();
        expect(screen.queryByText(en.bill.exchangeHint)).toBeNull();
        expect(total()).toBe('-Rs 4,300');
        fireEvent.click(screen.getByRole('button', { name: en.return.change }));
        const again = await marks();
        expect(again.getByLabelText<HTMLInputElement>(PADS).value).toBe('1');
        fireEvent.change(again.getByLabelText(REASON), { target: { value: 'defective' } });
        fireEvent.click(again.getByRole('button', { name: new RegExp(`^${en.dialog.cancel}`) }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByTestId('returned-line').textContent).toContain(en.return.reason.wrong_part);

        // F3 on a marked return is the same way in.
        fireEvent.keyDown(window, { key: 'F3' });
        const third = await marks();
        fireEvent.change(third.getByLabelText(REASON), { target: { value: 'defective' } });
        fireEvent.click(third.getByRole('button', { name: new RegExp(`^${en.return.save}`) }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getAllByTestId('returned-line')).toHaveLength(1);
        expect(screen.getByTestId('returned-line').textContent).toContain(
          `${en.return.reason.defective} · ${en.bill.goesToDamaged}`,
        );
        expect(lines()).toHaveLength(1);
        expect(total()).toBe('-Rs 4,300');
      });

      it('changed, a return that needs an approval asks for it again (W2-59 part E)', async () => {
        const f = payCounter();
        show(f.counter);
        const box = await unlockAs(/Asif Khan/, '4831');
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'F3' });
        const find = within(await screen.findByRole('dialog'));
        fireEvent.click(find.getByRole('option', { name: new RegExp(en.return.noReceipt) }));
        const none = within(await screen.findByRole('dialog', { name: en.return.noReceiptTitle }));
        fireEvent.change(none.getByLabelText(en.return.itemSearch), { target: { value: 'brpd' } });
        fireEvent.click(await none.findByRole('option', { name: /BRAKE PADS/ }));
        const PRICE = `${en.return.price} · BRAKE PADS FRONT COROLLA`;
        fireEvent.change(await none.findByLabelText(PRICE), { target: { value: '4000' } });
        enter(none.getByLabelText(PRICE));
        await approveAs('before_go_live');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(total()).toBe('-Rs 4,000');

        fireEvent.click(screen.getByRole('button', { name: en.return.change }));
        const again = within(await screen.findByRole('dialog', { name: en.return.noReceiptTitle }));
        const price = await again.findByLabelText<HTMLInputElement>(PRICE);
        expect(price.value).toBe('4,000');
        fireEvent.change(price, { target: { value: '3500' } });
        enter(price);
        // Not on the bill before a manager has said yes to the new price.
        await approval();
        expect(total()).toBe('-Rs 4,000');
        await approveAs('before_go_live');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(total()).toBe('-Rs 3,500');
      });

      it('an even exchange says there is nothing to pay, and Enter finishes it (POS-17)', async () => {
        const f = payCounter();
        const box = await sold(f.counter);
        await payCash(f, 1);
        f.setDesk({ status: 'received', at: '2026-11-03T09:10:00.000Z', cashierName: 'Ali' });
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'F3' });
        const find = within(await screen.findByRole('dialog'));
        fireEvent.change(find.getByLabelText(en.return.search), { target: { value: 'C01-S000001' } });
        enter(find.getByLabelText(en.return.search));
        const marks = within(await screen.findByRole('dialog', { name: /Return from C01-S000001/ }));
        fireEvent.click(marks.getByRole('button', { name: en.return.everything }));
        fireEvent.click(marks.getByRole('button', { name: new RegExp(`^${en.return.add}`) }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await add(box, 'brpd');
        expect(total()).toBe('Rs 0');
        fireEvent.keyDown(window, { key: 'F9' });
        const even = within(await screen.findByRole('dialog', { name: en.refund.title.even }));
        expect(plain(even.getByTestId('refund-total').textContent)).toBe('Rs 0');
        expect(even.getByText(en.refund.help.even)).toBeDefined();
        enter(even.getByTestId('refund-total'));
        await waitFor(() => expect(f.docs).toHaveLength(2));
        expect([f.docs[1]!.kind, f.docs[1]!.payments, f.docs[1]!.cashDue]).toEqual(['exchange', [], 0]);
      });

      it('F3 on a bill of today not yet paid at the desk offers the void and reissue instead (W1-23, guard 1)', async () => {
        const f = payCounter();
        const box = await sold(f.counter);
        await payCash(f, 1);
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'F3' });
        const find = within(await screen.findByRole('dialog'));
        fireEvent.change(find.getByLabelText(en.return.search), { target: { value: 'C01-S000001' } });
        await find.findByRole('option', { name: /C01-S000001/ });
        enter(find.getByLabelText(en.return.search));
        expect(
          await screen.findByText(en.return.unpaid.replace(/\{\{number\}\}/g, 'C01-S000001')),
        ).toBeDefined();
        fireEvent.click(screen.getByRole('button', { name: en.return.voidInstead }));
        // The void's approval, on the same bill, with nothing asked: the desk said it isn't paid.
        expect(await screen.findByText(i18n.t('void.why', { number: 'C01-S000001' }))).toBeDefined();
      });

      it("a return without a receipt waits for the manager's PIN, at the price on screen", async () => {
        const f = payCounter();
        show(f.counter);
        const box = await unlockAs(/Asif Khan/, '4831');
        await waitFor(() => expect(document.activeElement).toBe(box));
        fireEvent.keyDown(window, { key: 'F3' });
        const find = within(await screen.findByRole('dialog'));
        fireEvent.click(find.getByRole('option', { name: new RegExp(en.return.noReceipt) }));
        const none = within(await screen.findByRole('dialog', { name: en.return.noReceiptTitle }));
        const itemBox = none.getByLabelText(en.return.itemSearch);
        fireEvent.change(itemBox, { target: { value: 'brpd' } });
        await none.findByRole('option', { name: /BRAKE PADS/ });
        fireEvent.keyDown(itemBox, { key: 'Enter' });
        const price = await none.findByLabelText(`${en.return.price} · BRAKE PADS FRONT COROLLA`);
        fireEvent.change(price, { target: { value: '4000' } });
        enter(price);

        expect(await screen.findByText(en.return.need.no_receipt_return)).toBeDefined();
        // What comes back and the refund, for the approver; Esc keeps what was typed (W2-59 part D).
        const asked = (await approval()).getByTestId('approval-amount');
        expect(plain(asked.closest('dl')!.textContent)).toContain('BRAKE PADS FRONT COROLLA');
        expect(plain(asked.textContent)).toBe('Rs 4,000');
        const kept = await back(en.return.noReceiptTitle);
        const typed = kept.getByLabelText<HTMLInputElement>(`${en.return.price} · BRAKE PADS FRONT COROLLA`);
        expect(typed.value.replace(/,/g, '')).toBe('4000');
        enter(typed);
        await approveAs('before_go_live');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByTestId('return-source').textContent).toBe(en.bill.returnedNoReceipt);

        fireEvent.keyDown(window, { key: 'F9' });
        const refund = within(await screen.findByRole('dialog', { name: en.refund.title.cash }));
        fireEvent.submit(refund.getByTestId('refund-total').closest('form')!);
        await waitFor(() => expect(f.docs).toHaveLength(1));
        const r = f.docs[0]!;
        expect(r.version === 2 && r.noReceipt).toEqual({ ref: null });
        expect(r.overrides).toEqual([
          expect.objectContaining({
            kind: 'no_receipt_return',
            approvedBy: 'm1',
            reason: 'before_go_live',
            values: { lines: [{ lineNo: 1, suggested: null, price: 400000 }] },
          }),
        ]);
      });

      it('a marked return stays when a held bill is recalled over it; Alt+C clears it, then the recall opens (W2-60)', async () => {
        const f = payCounter();
        const box = await sold(f.counter);
        await payCash(f, 1);
        f.setDesk({ status: 'received', at: '2026-11-03T09:10:00.000Z', cashierName: 'Ali' });
        await waitFor(() => expect(document.activeElement).toBe(box));
        await add(box, 'hose');
        key('F8');
        await screen.findByLabelText(en.hold.label);
        fireEvent.click(action(en.hold.action));
        await screen.findByText(en.bill.empty);

        fireEvent.keyDown(window, { key: 'F3' });
        const find = within(await screen.findByRole('dialog'));
        fireEvent.change(find.getByLabelText(en.return.search), { target: { value: 'C01-S000001' } });
        await find.findByRole('option', { name: /C01-S000001/ });
        enter(find.getByLabelText(en.return.search));
        const marks = within(await screen.findByRole('dialog', { name: /Return from C01-S000001/ }));
        const back = marks.getByLabelText(`${en.return.qtyBack} · BRAKE PADS FRONT COROLLA`);
        fireEvent.change(back, { target: { value: '1' } });
        enter(back);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getAllByTestId('returned-line')).toHaveLength(1);

        const recallHeld = async () => {
          key('F8', { shiftKey: true });
          const list = within(await screen.findByRole('dialog', { name: en.recall.title }));
          await list.findByRole('option');
          key('Enter');
          return list;
        };
        const list = await recallHeld();
        expect((await list.findByRole('alert')).textContent).toBe(en.hold.error.return_open);
        expect(f.held).toHaveLength(1);
        fireEvent.click(action(en.dialog.cancel));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getAllByTestId('returned-line')).toHaveLength(1);

        // Its scanned pick list is refused the same way (W2-72).
        fireEvent.change(box, { target: { value: 'C01-P000001' } });
        fireEvent.keyDown(box, { key: 'Enter' });
        expect(await screen.findByText(en.hold.error.return_open)).toBeDefined();
        expect(screen.getAllByTestId('returned-line')).toHaveLength(1);
        expect(f.held).toHaveLength(1);

        // The way out the message names.
        fireEvent.keyDown(window, { key: 'c', altKey: true });
        await screen.findByRole('dialog', { name: en.clear.title });
        fireEvent.click(action(en.clear.action));
        await waitFor(() => expect(screen.queryByTestId('returned-line')).toBeNull());
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await recallHeld();
        await waitFor(() => expect(total()).toBe('Rs 200'));
        expect(f.waiting()).toEqual([]);
      });

      // W2-76 (D-185), the owner, 1 Jan: Return closed Find bill, so after Cancel the bill had to be found again.
      describe('Return from Find bill', () => {
        const PADS = `${en.return.qtyBack} · BRAKE PADS FRONT COROLLA`;
        /** By its title: behind another pop-up it is hidden from screen readers, and has no name for a role. */
        const findBill = () =>
          screen
            .queryByText(en.findBill.title, { selector: 'h2' })
            ?.closest<HTMLElement>('[role="dialog"]') ?? null;
        const chosen = () => within(findBill()!).getByRole('option', { selected: true }).textContent;
        const returning = async () =>
          within(await screen.findByRole('dialog', { name: /Return from C01-S000001/ }));
        const noReturn = () => expect(screen.queryByRole('dialog', { name: /Return from/ })).toBeNull();
        /** Two bills paid at the desk; Find bill is open with the older one chosen, the keys in its list. */
        const found = async (f: ReturnType<typeof payCounter>, paid = true) => {
          const box = await sold(f.counter);
          await payCash(f, 1);
          await waitFor(() => expect(document.activeElement).toBe(box));
          await add(box, 'hose');
          await payCash(f, 2);
          if (paid) f.setDesk({ status: 'received', at: '2026-11-03T09:10:00.000Z', cashierName: 'Ali' });
          await waitFor(() => expect(document.activeElement).toBe(box));
          await openFindBill();
          return box;
        };
        const openFindBill = async () => {
          key('p', { altKey: true });
          const find = within(await screen.findByRole('dialog', { name: en.findBill.title }));
          await waitFor(() => expect(find.getAllByRole('option')).toHaveLength(2));
          fireEvent.keyDown(find.getByLabelText(en.findBill.search), { key: 'ArrowDown' });
          expect(chosen()).toContain('C01-S000001');
          return find;
        };

        it('opens over it, and Esc goes back to the same bill of the list, with the keys in it', async () => {
          const f = payCounter();
          await found(f);
          const keys = document.activeElement!;
          fireEvent.keyDown(keys, { key: 'F3' });
          const marks = await returning();
          expect(findBill()).not.toBeNull();
          expect(marks.getByRole('button', { name: new RegExp(`^${en.findBill.back}`) })).toBeDefined();
          fireEvent.change(marks.getByLabelText(PADS), { target: { value: '1' } });
          await escape();
          // One Esc, one pop-up.
          noReturn();
          expect(chosen()).toContain('C01-S000001');
          await waitFor(() => expect(document.activeElement).toBe(keys));
          // And once more from there, with its button.
          fireEvent.keyDown(keys, { key: 'F3' });
          fireEvent.click(
            (await returning()).getByRole('button', { name: new RegExp(`^${en.findBill.back}`) }),
          );
          await waitFor(noReturn);
          expect(chosen()).toContain('C01-S000001');
          await escape();
          expect(findBill()).toBeNull();
        });

        it('from an opened bill, Esc goes back to that bill', async () => {
          const f = payCounter();
          await found(f);
          fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
          fireEvent.keyDown(await screen.findByTestId('bill-sheet'), { key: 'F3' });
          const marks = await returning();
          expect(marks.getByRole('button', { name: new RegExp(`^${en.return.backToBill}`) })).toBeDefined();
          await escape();
          noReturn();
          expect(screen.getByTestId('bill-sheet').getAttribute('aria-label')).toBe('C01-S000001');
        });

        it('Add to bill closes both: the return is on the bill', async () => {
          const f = payCounter();
          const box = await found(f);
          fireEvent.keyDown(document.activeElement!, { key: 'F3' });
          const marks = await returning();
          fireEvent.change(marks.getByLabelText(PADS), { target: { value: '1' } });
          enter(marks.getByLabelText(PADS));
          await waitFor(() => expect(screen.queryByRole('dialog', { hidden: true })).toBeNull());
          expect(screen.getAllByTestId('returned-line')).toHaveLength(1);
          await waitFor(() => expect(document.activeElement).toBe(box));
        });

        it("a manager's approval opens over both; Esc keeps what was marked, then goes back to the list", async () => {
          const f = payCounter({
            returnPolicy: (ids) =>
              Promise.resolve({ windowDays: 30, items: ids.map(() => ({ returnable: false })) }),
          });
          await found(f);
          fireEvent.keyDown(document.activeElement!, { key: 'F3' });
          const marks = await returning();
          fireEvent.change(marks.getByLabelText(PADS), { target: { value: '1' } });
          enter(marks.getByLabelText(PADS));
          await approval();
          await escape();
          expect((await returning()).getByLabelText<HTMLInputElement>(PADS).value).toBe('1');
          await escape();
          noReturn();
          expect(chosen()).toContain('C01-S000001');

          // Approved, both close.
          fireEvent.keyDown(document.activeElement!, { key: 'F3' });
          const again = await returning();
          fireEvent.change(again.getByLabelText(PADS), { target: { value: '1' } });
          enter(again.getByLabelText(PADS));
          await approveAs(null);
          await waitFor(() => expect(screen.queryByRole('dialog', { hidden: true })).toBeNull());
          expect(screen.getAllByTestId('returned-line')).toHaveLength(1);
        });

        it('with a bill open at the counter it stays, and says why no return can start', async () => {
          const f = payCounter();
          const box = await found(f);
          await escape();
          await waitFor(() => expect(document.activeElement).toBe(box));
          await add(box, 'hose');
          const find = await openFindBill();
          fireEvent.keyDown(document.activeElement!, { key: 'F3' });
          expect(await find.findByText(en.findBill.holdFirst)).toBeDefined();
          noReturn();
          expect(chosen()).toContain('C01-S000001');
          await escape();
          // Said there, not at the counter.
          expect(screen.queryByText(en.return.holdFirst)).toBeNull();
          expect(lines()).toHaveLength(1);
        });

        it('a bill of today not paid at the desk: the question is over it, and Cancel goes back to the list', async () => {
          const f = payCounter();
          await found(f, false);
          const asks = () => screen.findByText(en.return.unpaid.replace(/\{\{number\}\}/g, 'C01-S000001'));
          fireEvent.keyDown(document.activeElement!, { key: 'F3' });
          await asks();
          expect(findBill()).not.toBeNull();
          await escape();
          expect(chosen()).toContain('C01-S000001');
          noReturn();

          // Void and reissue leaves Find bill: what goes on is at the counter.
          fireEvent.keyDown(document.activeElement!, { key: 'F3' });
          await asks();
          fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${en.return.voidInstead}`) }));
          expect(await screen.findByText(i18n.t('void.why', { number: 'C01-S000001' }))).toBeDefined();
          expect(findBill()).toBeNull();
        });

        it('offline, the counter asks if the cash arrived: yes opens Return over Find bill', async () => {
          const f = payCounter();
          await found(f, false);
          f.setDesk({ status: 'unknown', at: null, cashierName: null });
          fireEvent.keyDown(document.activeElement!, { key: 'F3' });
          fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${en.void.ask.cashYes}`) }));
          await returning();
          await escape();
          expect(chosen()).toContain('C01-S000001');
        });

        // W2-77 (D-186), the owner, 2 Jan: "Keep the PIN". Without it, somebody with a part and no bill could be given
        // another customer's bill for the same part, and the PIN of a return without a receipt would be passed by.
        describe('a bill found by its item', () => {
          const chip = () => screen.queryByTestId('item');
          /** As `found`; then the pads are looked for and their bills listed, the keys still in the search box. */
          const byItem = async (f: ReturnType<typeof payCounter>, paid = true) => {
            const every = f.counter.findBillList.bind(f.counter);
            f.counter.findBillList = async (ask, split) => {
              const list = await every(ask, split);
              const pads = list.rows.filter((r) => r.number === 'C01-S000001');
              if (ask.item !== undefined) {
                const rows = pads.map((r) => ({ ...r, item: { qty: toQty(1000), prices: [r.total] } }));
                return { ...list, ids: rows.map((r) => r.id), rows };
              }
              if (ask.text !== 'pads') return list;
              const item = {
                id: 'BRPD001',
                code: 'BRPD001',
                name: 'BRAKE PADS FRONT COROLLA',
                variant: null,
                bills: 1,
                sold: toQty(1000),
                last: pads[0]!.createdAt,
              };
              return { today: list.today, ids: [], rows: [], items: [item] };
            };
            const box = await found(f, paid);
            await openItem();
            return box;
          };
          const openItem = async () => {
            const search = within(findBill()!).getByLabelText(en.findBill.search);
            search.focus();
            fireEvent.change(search, { target: { value: 'pads' } });
            fireEvent.keyDown(search, { key: 'Enter' });
            await waitFor(() => expect(chip()).not.toBeNull());
            await waitFor(() => expect(chosen()).toContain('C01-S000001'));
          };
          const addOne = (marks: Awaited<ReturnType<typeof returning>>) => {
            fireEvent.change(marks.getByLabelText(PADS), { target: { value: '1' } });
            enter(marks.getByLabelText(PADS));
          };
          const why = () => screen.findByText('Bill found by its item');
          const closed = () =>
            waitFor(() => expect(screen.queryByRole('dialog', { hidden: true })).toBeNull());

          it('a return of it takes a manager: Lost bill is chosen, and Esc goes back one step at a time', async () => {
            const f = payCounter();
            await byItem(f);
            fireEvent.keyDown(document.activeElement!, { key: 'F3' });
            const marks = await returning();
            expect(marks.getByText(en.return.foundByItem)).toBeDefined();
            addOne(marks);
            const ask = await approval();
            await why();
            expect(ask.getByLabelText<HTMLSelectElement>(en.approval.reason).value).toBe('lost_bill');
            await escape();
            expect((await returning()).getByLabelText<HTMLInputElement>(PADS).value).toBe('1');
            await escape();
            noReturn();
            // The item and its bills are as they were.
            expect(chip()!.textContent).toContain('BRAKE PADS FRONT COROLLA');
            expect(chosen()).toContain('C01-S000001');

            fireEvent.keyDown(document.activeElement!, { key: 'F3' });
            addOne(await returning());
            await approveAs(null);
            await closed();
            expect(screen.getAllByTestId('returned-line')).toHaveLength(1);

            // Who approved it, and why, goes with the return.
            fireEvent.keyDown(window, { key: 'F9' });
            const refund = within(await screen.findByRole('dialog', { name: en.refund.title.cash }));
            fireEvent.submit(refund.getByTestId('refund-total').closest('form')!);
            await waitFor(() => expect(f.docs).toHaveLength(3));
            expect(f.docs[2]!.overrides).toMatchObject([
              { kind: 'item_found_return', reason: 'lost_bill', values: {} },
            ]);
          });

          it('from an opened bill too; changed afterwards, it is asked for again', async () => {
            const f = payCounter();
            await byItem(f);
            fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
            fireEvent.keyDown(await screen.findByTestId('bill-sheet'), { key: 'F3' });
            addOne(await returning());
            await why();
            await approveAs(null);
            await closed();

            fireEvent.click(screen.getByRole('button', { name: en.return.change }));
            const again = await returning();
            expect(again.getByText(en.return.foundByItem)).toBeDefined();
            enter(again.getByLabelText(PADS));
            await why();
            await approveAs(null);
            await closed();
            expect(screen.getAllByTestId('returned-line')).toHaveLength(1);
          });

          it('older than the return window as well: one PIN for both', async () => {
            const f = payCounter({
              returnPolicy: (ids) =>
                Promise.resolve({ windowDays: 30, items: ids.map(() => ({ returnable: false })) }),
            });
            await byItem(f);
            fireEvent.keyDown(document.activeElement!, { key: 'F3' });
            addOne(await returning());
            await approval();
            expect(screen.getByText(en.return.need.return_outside_policy)).toBeDefined();
            await why();
            await approveAs(null);
            await closed();
            expect(screen.getAllByTestId('returned-line')).toHaveLength(1);
          });

          it('of today and not paid at the desk: that question first, and then the manager all the same', async () => {
            const f = payCounter();
            await byItem(f, false);
            f.setDesk({ status: 'unknown', at: null, cashierName: null });
            fireEvent.keyDown(document.activeElement!, { key: 'F3' });
            fireEvent.click(
              await screen.findByRole('button', { name: new RegExp(`^${en.void.ask.cashYes}`) }),
            );
            const marks = await returning();
            expect(marks.getByText(en.return.foundByItem)).toBeDefined();
            addOne(marks);
            await why();
          });

          it('found by its number after that, nobody is asked', async () => {
            const f = payCounter();
            await byItem(f);
            fireEvent.keyDown(document.activeElement!, { key: 'F3' });
            await returning();
            await escape();
            fireEvent.change(within(findBill()!).getByLabelText(en.findBill.search), {
              target: { value: 'C01-S000001' },
            });
            expect(chip()).toBeNull();
            await waitFor(() => expect(within(findBill()!).getAllByRole('option')).toHaveLength(2));
            // The list here has both bills whatever is typed: the older one.
            fireEvent.keyDown(within(findBill()!).getByLabelText(en.findBill.search), { key: 'ArrowDown' });
            fireEvent.keyDown(document.activeElement!, { key: 'F3' });
            const marks = await returning();
            expect(marks.queryByText(en.return.foundByItem)).toBeNull();
            addOne(marks);
            await closed();
            expect(screen.getAllByTestId('returned-line')).toHaveLength(1);
          });

          it('nor when F3 at the counter finds the same bill', async () => {
            const f = payCounter();
            const box = await byItem(f);
            fireEvent.keyDown(document.activeElement!, { key: 'F3' });
            await returning();
            await escape();
            await escape();
            await waitFor(() => expect(document.activeElement).toBe(box));
            fireEvent.keyDown(window, { key: 'F3' });
            const find = within(await screen.findByRole('dialog'));
            fireEvent.change(find.getByLabelText(en.return.search), { target: { value: 'C01-S000001' } });
            enter(find.getByLabelText(en.return.search));
            addOne(await returning());
            await closed();
            expect(screen.getAllByTestId('returned-line')).toHaveLength(1);
          });
        });

        it('closed while the bill is being read, no return opens after it', async () => {
          const f = payCounter();
          await found(f);
          const read = f.counter.returnableBill.bind(f.counter);
          let answer = () => {};
          f.counter.returnableBill = async (id) => {
            await new Promise<void>((go) => (answer = go));
            return read(id);
          };
          fireEvent.keyDown(document.activeElement!, { key: 'F3' });
          await escape();
          await act(async () => {
            answer();
            await new Promise((done) => setTimeout(done, 20));
          });
          expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();
        });
      });

      describe('a returned item deleted from the bill (W2-66, D-174)', () => {
        const returned = () => screen.queryAllByTestId('returned-line');
        const picked = () =>
          within(screen.getByRole('grid', { name: en.keys.lines }))
            .getAllByRole('row')
            .filter((r) => r.getAttribute('aria-selected') === 'true')
            .map((r) => r.dataset['testid'] ?? 'item');
        /** A pad and a hose, paid at the desk, and both marked to come back. */
        const bothBack = async () => {
          const f = payCounter();
          const box = await sold(f.counter);
          await add(box, 'hose');
          await payCash(f, 1);
          f.setDesk({ status: 'received', at: '2026-11-03T09:10:00.000Z', cashierName: 'Ali' });
          await waitFor(() => expect(document.activeElement).toBe(box));
          fireEvent.keyDown(window, { key: 'F3' });
          const find = within(await screen.findByRole('dialog'));
          fireEvent.change(find.getByLabelText(en.return.search), { target: { value: 'C01-S000001' } });
          await find.findByRole('option', { name: /C01-S000001/ });
          enter(find.getByLabelText(en.return.search));
          const marks = within(await screen.findByRole('dialog', { name: /Return from C01-S000001/ }));
          fireEvent.click(marks.getByRole('button', { name: en.return.everything }));
          fireEvent.click(marks.getByRole('button', { name: new RegExp(`^${en.return.add}`) }));
          await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
          expect(returned()).toHaveLength(2);
          expect(total()).toBe('-Rs 4,700');
          return { f, box };
        };

        it('Tab reaches it, Del takes it off, and the refund follows', async () => {
          const { box } = await bothBack();
          fireEvent.keyDown(box, { key: 'Tab' });
          await waitFor(() => expect(document.activeElement).toBe(billPanel()));
          expect(returned()[0]!.getAttribute('aria-selected')).toBe('true');
          key('ArrowDown');
          expect(returned()[1]!.getAttribute('aria-selected')).toBe('true');
          // Its quantity and price are the return's: only Change alters them.
          key('+');
          expect(notices().getByRole('alert').textContent).toBe(en.return.rowKeys);
          // Nothing to discount either, and the bill has nothing sold (W2-80).
          byHand('d');
          expect(notices().getByRole('alert').textContent).toBe(en.return.rowKeys);
          shiftD();
          await act(() => new Promise((r) => setTimeout(r, 70)));
          expect(screen.queryByRole('dialog')).toBeNull();
          key('Delete');
          expect(returned()).toHaveLength(1);
          expect(returned()[0]!.textContent).toContain('BRAKE PADS FRONT COROLLA');
          expect(picked()).toEqual(['returned-line']);
          expect(total()).toBe('-Rs 4,500');
          expect(screen.queryByRole('dialog')).toBeNull();
          // The last one: nothing is left, and the search has the keys.
          key('Delete');
          expect(returned()).toHaveLength(0);
          expect(screen.queryByTestId('return-source')).toBeNull();
          expect(document.activeElement).toBe(box);
          expect(total()).toBe('Rs 0');
        });

        it.each(['QTRG001', 'PLUG001', 'DOOR001'])(
          'a scan of %s on a returned item reaches the search whole (W2-80)',
          async (code) => {
            const { box } = await bothBack();
            fireEvent.keyDown(box, { key: 'Tab' });
            await waitFor(() => expect(document.activeElement).toBe(billPanel()));
            scan(code);
            expect(document.activeElement).toBe(box);
            expect((box as HTMLInputElement).value).toBe(code);
            await act(() => new Promise((r) => setTimeout(r, 70)));
            expect(screen.queryByRole('dialog')).toBeNull();
          },
        );

        it('Q opens Change without the deleted item', async () => {
          const { box } = await bothBack();
          fireEvent.keyDown(box, { key: 'Tab' });
          await waitFor(() => expect(document.activeElement).toBe(billPanel()));
          key('Delete');
          expect(returned()).toHaveLength(1);
          key('q');
          const marks = within(await screen.findByRole('dialog', { name: /Return from C01-S000001/ }));
          const back = (name: string) =>
            marks.getByLabelText<HTMLInputElement>(`${en.return.qtyBack} · ${name}`).value;
          expect(back('BRAKE PADS FRONT COROLLA')).toBe('');
          expect(back('FUEL HOSE')).toBe('1');
        });

        it('↑ goes from the new items up to the returned ones; the bin on the last one leaves a normal sale', async () => {
          const { f, box } = await bothBack();
          await add(box, 'hose');
          expect(total()).toBe('-Rs 4,500');
          fireEvent.keyDown(box, { key: 'Tab' });
          await waitFor(() => expect(document.activeElement).toBe(billPanel()));
          expect(picked()).toEqual(['item']);
          key('ArrowUp');
          expect(returned()[1]!.getAttribute('aria-selected')).toBe('true');
          key('ArrowDown');
          expect(picked()).toEqual(['item']);
          key('Escape');

          for (const name of ['BRAKE PADS FRONT COROLLA', 'FUEL HOSE'])
            fireEvent.click(
              within(returned()[0]!).getByRole('button', { name: i18n.t('line.delete', { item: name }) }),
            );
          expect(returned()).toHaveLength(0);
          expect(screen.queryByText(en.bill.newItems)).toBeNull();
          expect(lines()).toHaveLength(1);
          expect(total()).toBe('Rs 200');
          await payCash(f, 2);
          expect([f.docs[1]!.kind, f.docs[1]!.cashDue]).toEqual(['sale', 20000]);
        });

        it('without a receipt the approval stays: less comes back, and no new PIN', async () => {
          const f = payCounter();
          show(f.counter);
          const box = await unlockAs(/Asif Khan/, '4831');
          await waitFor(() => expect(document.activeElement).toBe(box));
          fireEvent.keyDown(window, { key: 'F3' });
          const find = within(await screen.findByRole('dialog'));
          fireEvent.click(find.getByRole('option', { name: new RegExp(en.return.noReceipt) }));
          const none = within(await screen.findByRole('dialog', { name: en.return.noReceiptTitle }));
          const priced = async (text: string, name: string, option: RegExp, price: string) => {
            fireEvent.change(none.getByLabelText(en.return.itemSearch), { target: { value: text } });
            fireEvent.click(await none.findByRole('option', { name: option }));
            const label = `${en.return.price} · ${name}`;
            fireEvent.change(await none.findByLabelText(label), { target: { value: price } });
            return none.getByLabelText(label);
          };
          await priced('brpd', 'BRAKE PADS FRONT COROLLA', /BRAKE PADS/, '4000');
          enter(await priced('hose', 'FUEL HOSE', /HOSE/, '150'));
          await approveAs('before_go_live');
          await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
          expect(total()).toBe('-Rs 4,150');

          fireEvent.click(
            within(returned()[0]!).getByRole('button', {
              name: i18n.t('line.delete', { item: 'BRAKE PADS FRONT COROLLA' }),
            }),
          );
          expect(total()).toBe('-Rs 150');
          expect(screen.queryByRole('dialog')).toBeNull();
          fireEvent.keyDown(window, { key: 'F9' });
          const refund = within(await screen.findByRole('dialog', { name: en.refund.title.cash }));
          fireEvent.submit(refund.getByTestId('refund-total').closest('form')!);
          await waitFor(() => expect(f.docs).toHaveLength(1));
          expect(f.docs[0]!.overrides).toEqual([
            expect.objectContaining({
              kind: 'no_receipt_return',
              approvedBy: 'm1',
              values: { lines: [expect.objectContaining({ lineNo: 1, price: 15000 })] },
            }),
          ]);
        });
      });

      it('F3 on a bill with lines asks to hold it first', async () => {
        const f = payCounter();
        await sold(f.counter);
        fireEvent.keyDown(window, { key: 'F3' });
        expect(await screen.findByText(en.return.holdFirst)).toBeDefined();
        expect(screen.queryByRole('dialog')).toBeNull();
      });
    });
  });
});

// W1-07: push at start-up, the offline warnings (SYN-06, owner answer 1), the counter's health page (PLT-09, POS spec
// §14, owner answer 4) and a revoked counter (owner answer 3).
describe('push, offline warnings and counter health (W1-07)', () => {
  const HOUR = 3_600_000;
  const MANAGER: RoleGrant = {
    permissions: ['admin.devices'],
    limits: { maxDiscountBp: 10000, voidWindow: 'same_day' },
    branchId: null,
  };
  const boss = staff({ id: 'm1', fullName: 'Boss Man', shortCode: '99', pinVerifier: '2468' });
  const REFUSED = {
    id: 'doc-7',
    family: 'S' as const,
    seq: 7,
    number: 'C01-S000007',
    error: 'bad_schema',
    attempts: 1,
    createdAt: '2026-10-25T05:00:00.000Z',
  };
  const offlineFor = (hours: number) => ({
    pull: () => Promise.resolve({ ok: false as const, reason: 'offline' as const }),
    push: () => Promise.resolve(OFFLINE_PUSH),
    status: () =>
      Promise.resolve({
        outboxCount: 4,
        lastSyncAt: null,
        lastContactAt: new Date(Date.now() - hours * HOUR).toISOString(),
        attention: 0,
      }),
  });

  it('pushes at start-up: the handshake, even with nothing to send', async () => {
    const f = fakeCounter();
    show(f.counter);
    await screen.findByRole('button', { name: /Asif Khan/ });
    await waitFor(() => expect(f.pushes.n).toBeGreaterThan(0));
  });

  // Bug (owner, 2026-12-17): the server nudges while the push is still being answered, so that pull starts before
  // the push is acknowledged. It brings the balances with the push in them, yet the documents count as unsynced
  // (accepted after the last complete pull began) until the next pull: up to 5 minutes with the nudge up. A fitter
  // paid Rs 5,000 showed "Owes the shop Rs 8,000". A push the server took must be followed by a pull that starts
  // after it.
  it('pulls again after a push the server took, so its documents count as synced', async () => {
    const order: string[] = [];
    let release: (o: PushOutcome) => void = () => undefined;
    let first = true;
    const f = fakeCounter({
      pull: () => {
        order.push('pull');
        return Promise.resolve({ ok: true, rows: 0 });
      },
      push: () => {
        if (!first) return Promise.resolve(PUSHED);
        first = false;
        return new Promise<PushOutcome>((resolve) => {
          release = (o) => {
            order.push('acked');
            resolve(o);
          };
        });
      },
    });
    show(f.counter);
    await screen.findByRole('button', { name: /Asif Khan/ });
    await waitFor(() => expect(order).toContain('pull'));
    release({ ...PUSHED, accepted: 1 });
    await waitFor(() => expect(order.slice(order.indexOf('acked'))).toContain('pull'));
  });

  it('says nothing for 7 hours offline, warns at 8 hours, and selling goes on', async () => {
    show(fakeCounter(offlineFor(7)).counter);
    await screen.findByRole('button', { name: /Asif Khan/ });
    expect(screen.queryByText(/not reached the server/)).toBeNull();
    cleanup();
    show(fakeCounter(offlineFor(9.5)).counter);
    expect(await screen.findByText(i18n.t('status.offlineWarning', { hours: 9 }))).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /Asif Khan/ }));
    enterPin('4831');
    expect(await screen.findByRole('combobox')).toBeDefined();
  });

  it('warns strongly after 48 hours', async () => {
    show(fakeCounter(offlineFor(49)).counter);
    expect(await screen.findByText(i18n.t('status.offlineStrong', { days: 2 }))).toBeDefined();
  });

  /** Counter health, opened from the top bar (W2-66: what matters first, then four checks). */
  const openHealth = async (over: Partial<Counter> = {}) => {
    const f = fakeCounter(over);
    show(f.counter);
    await screen.findByRole('button', { name: /Asif Khan/ });
    fireEvent.click(screen.getByRole('button', { name: en.status.openHealth }));
    return { f, health: within(await screen.findByRole('dialog', { name: en.health.title })) };
  };
  const check = (health: Pick<typeof screen, 'getByText'>, name: string) => {
    const row = health.getByText(name).closest('li')!;
    return { ok: row.dataset['ok'] === 'true', text: plain(row.textContent) };
  };

  it('Counter health says first what the server refused, then the checks, and the rest is for support', async () => {
    const { health } = await openHealth({ needsAttention: () => Promise.resolve([REFUSED]) });
    expect(health.getByRole('status').textContent).toBe(
      `${i18n.t('health.state.refused', { count: 1 })}${en.health.state.refusedHelp} ${i18n.t('health.state.alsoWaiting', { count: 1 })}`,
    );
    expect(health.getByText('C01-S000007')).toBeDefined();
    expect(health.getByText(en.health.error.bad_schema)).toBeDefined();
    expect(check(health, en.health.check.internet)).toEqual({
      ok: true,
      text: `${en.health.check.internet}${en.health.online}`,
    });
    expect(check(health, en.health.check.clock).ok).toBe(true);
    expect(check(health, en.health.check.storage)).toEqual({
      ok: true,
      text: `${en.health.check.storage}${en.health.persisted}`,
    });
    const support = plain(health.getByTestId('health-support').textContent);
    for (const text of ['0.7.0', '41 MB', en.health.sseOff]) expect(support).toContain(text);
  });

  it('with nothing refused it says how many bills wait, and since when', async () => {
    const { health } = await openHealth();
    expect(health.getByRole('status').textContent).toMatch(
      /^2 bills are waiting on this counterThe oldest since /,
    );
    expect(health.queryByRole('button', { name: en.health.tryAgain })).toBeNull();
  });

  it('with nothing waiting it says that every bill has reached the server', async () => {
    const { health } = await openHealth({
      health: () => Promise.resolve({ ...HEALTH, outboxCount: 0, oldestUnsyncedAt: null }),
    });
    expect(health.getByRole('status').textContent).toBe(
      `${en.health.state.allSent}${en.health.state.allSentHelp}`,
    );
  });

  it('marks what needs a look: no internet, a wrong clock, storage the browser may clear', async () => {
    const { health } = await openHealth({
      ...offlineFor(1),
      health: () => Promise.resolve({ ...HEALTH, storagePersisted: false, serverOffsetMs: 9 * 60_000 }),
    });
    expect(check(health, en.health.check.internet)).toEqual({
      ok: false,
      text: `${en.health.check.internet}${en.health.offline}`,
    });
    expect(check(health, en.health.check.lastContact).ok).toBe(false);
    expect(check(health, en.health.check.clock)).toEqual({
      ok: false,
      text: `${en.health.check.clock}${i18n.t('health.clockBad', { minutes: 9 })}`,
    });
    expect(check(health, en.health.check.storage).ok).toBe(false);
  });

  it('Alt+S opens it too, even on the staff list', async () => {
    show(fakeCounter().counter);
    await screen.findByRole('button', { name: /Asif Khan/ });
    fireEvent.keyDown(window, { key: 's', altKey: true });
    expect(await screen.findByRole('dialog', { name: en.health.title })).toBeDefined();
  });

  // Bug (CI, 2026-11-08): Alt+S read the phase from a ref updated by an effect that runs after the paint, so a key
  // pressed as the staff list appeared was ignored. Pressed the instant the list is in the page, it must still open.
  it('Alt+S opens it the moment the staff list appears', async () => {
    const pressed = new Promise<void>((resolve) => {
      const watch = new MutationObserver(() => {
        if (!screen.queryByRole('button', { name: /Asif Khan/ })) return;
        watch.disconnect();
        fireEvent.keyDown(window, { key: 's', altKey: true });
        resolve();
      });
      watch.observe(document.body, { childList: true, subtree: true });
    });
    show(fakeCounter().counter);
    await pressed;
    expect(await screen.findByRole('dialog', { name: en.health.title })).toBeDefined();
  });

  const WITH_BOSS: Partial<Counter> = {
    staff: () => Promise.resolve([staff(), boss]),
    grants: (id) => Promise.resolve(id === 'm1' ? [MANAGER] : []),
  };

  it('Try again needs a manager’s own PIN with admin.devices; a wrong one counts against them', async () => {
    let refused = [REFUSED];
    const { f, health } = await openHealth({ ...WITH_BOSS, needsAttention: () => Promise.resolve(refused) });
    fireEvent.click(health.getByRole('button', { name: en.health.tryAgain }));
    // The manager and the PIN on one screen (W2-66). Only one with admin.devices is offered (W2-22).
    const again = within(await screen.findByRole('dialog', { name: en.health.tryAgain }));
    const pin = again.getByLabelText<HTMLInputElement>(en.approval.pin);
    expect(pin.disabled).toBe(true);
    fireEvent.click(await again.findByRole('button', { name: /Boss Man/ }));
    expect(again.queryByRole('button', { name: /Asif Khan/ })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(pin));
    fireEvent.change(pin, { target: { value: '0000' } });
    fireEvent.submit(pin.closest('form')!);
    expect(await again.findByText(i18n.t('approval.wrong', { count: 4, name: 'Boss Man' }))).toBeDefined();
    expect(await f.counter.getPinState('m1')).toEqual({ failures: 1, locked: false });
    refused = [];
    fireEvent.change(pin, { target: { value: '2468' } });
    fireEvent.submit(pin.closest('form')!);
    const after = within(await screen.findByRole('dialog', { name: en.health.title }));
    expect(after.getByText(i18n.t('health.retried', { number: 'C01-S000007' }))).toBeDefined();
    expect(after.queryByRole('button', { name: en.health.tryAgain })).toBeNull();
    expect(f.calls).toContain('retry doc-7');
  });

  it('Esc goes back from the PIN to Counter health, and nothing is sent', async () => {
    const { f, health } = await openHealth({
      ...WITH_BOSS,
      needsAttention: () => Promise.resolve([REFUSED]),
    });
    fireEvent.click(health.getByRole('button', { name: en.health.tryAgain }));
    const again = within(await screen.findByRole('dialog', { name: en.health.tryAgain }));
    fireEvent.click(again.getByRole('button', { name: new RegExp(`^${en.dialog.back}`) }));
    await screen.findByRole('dialog', { name: en.health.title });
    expect(f.calls.filter((c) => c.startsWith('retry'))).toEqual([]);
  });

  // PLT-12, owner answer 6 to W1-20: the log goes to support only after a manager's own PIN.
  it('Send diagnostics needs a manager’s PIN, then sends as them', async () => {
    const { f, health } = await openHealth(WITH_BOSS);
    fireEvent.click(health.getByRole('button', { name: en.health.diagnostics.send }));
    const send = within(await screen.findByRole('dialog', { name: en.health.diagnostics.title }));
    fireEvent.click(await send.findByRole('button', { name: /Boss Man/ }));
    fireEvent.change(send.getByLabelText(en.approval.pin), { target: { value: '2468' } });
    fireEvent.submit(send.getByLabelText(en.approval.pin).closest('form')!);
    const after = within(await screen.findByRole('dialog', { name: en.health.title }));
    expect(after.getByText(en.health.diagnostics.sent)).toBeDefined();
    expect(f.calls).toContain('diagnostics m1');
  });

  it('diagnostics that could not be sent say why, and the PIN is asked again', async () => {
    const { health } = await openHealth({
      ...WITH_BOSS,
      sendDiagnostics: () => Promise.resolve('offline'),
    });
    fireEvent.click(health.getByRole('button', { name: en.health.diagnostics.send }));
    const send = within(await screen.findByRole('dialog', { name: en.health.diagnostics.title }));
    fireEvent.click(await send.findByRole('button', { name: /Boss Man/ }));
    fireEvent.change(send.getByLabelText(en.approval.pin), { target: { value: '2468' } });
    fireEvent.submit(send.getByLabelText(en.approval.pin).closest('form')!);
    expect((await send.findByRole('alert')).textContent).toBe(en.health.diagnostics.offline);
  });

  it('a revoked counter stops selling and says how many bills it still holds', async () => {
    const f = fakeCounter({
      push: () => Promise.resolve({ ok: false, reason: 'revoked' }),
      status: () => Promise.resolve({ outboxCount: 3, lastSyncAt: null, lastContactAt: null, attention: 0 }),
    });
    show(f.counter);
    expect(await screen.findByText(i18n.t('revoked.body', { count: 3 }))).toBeDefined();
    expect(screen.queryByRole('button', { name: /Asif Khan/ })).toBeNull();
  });
});
