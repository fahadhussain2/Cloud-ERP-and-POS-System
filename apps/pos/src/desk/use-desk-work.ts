import { DomainError, replacedNumber, type DeskSession, type Money } from '@erp/domain';
import { formatMoney, type MoneyFormat } from '@erp/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { useMessages } from '../counter/use-messages';
import type { DeskLookups, VoidCashRow } from '../db/desk';
import type { DeskSlip } from '../print/DeskSlipPrint';
import { printJobFromBillView } from '../print/from-bill-view';
import type { ApprovalAttempt } from '../screens/ApprovalDialog';
import type { CashDeskCounter } from '../screens/CashDeskScreen';
import {
  approversHere,
  checkVarianceApprover,
  checkVoidCashApprover,
  type ApproverRule,
} from '../unlock/approve';
import type { StaffUser } from '../unlock/unlock';
import type { CashOutInput } from './CashOut';
import type { CloseInput, ConfirmVariance } from './CloseDay';
import type { PaymentInput } from './ReceivePayment';

/**
 * What the cash desk writes and prints (cash desk spec §4-§8): every confirmation is a document in this desk's outbox,
 * written before anything else happens (rule 6); then its slip, and a failed print never undoes it (POS spec §13). The
 * worker checks every rule and permission; a refusal comes back as words.
 */
export function useDeskWork({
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
  closeDialog,
}: {
  counter: CashDeskCounter;
  money: MoneyFormat;
  user: StaffUser;
  staff: readonly StaffUser[];
  branchId: string | null;
  shopName: string;
  timeZone: string;
  offline: boolean;
  /** The open session, whoever's it is. */
  open: DeskSession | null;
  messages: Pick<ReturnType<typeof useMessages>, 'ok' | 'bad'>;
  /** Reads the desk again. */
  reload: () => Promise<void>;
  onSaved: () => void;
  closeDialog: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const rs = (m: number) => formatMoney(m, fmt);

  /** A refused document's i18n key: `<prefix>.<code>`, or the failure with its message. */
  const problemOf = (prefix: string, err: unknown) =>
    err instanceof DomainError
      ? `${prefix}.${err.code}`
      : t('handover.failed', { message: (err as Error).message });

  const written = async (text: string) => {
    closeDialog();
    ok(text);
    await reload();
    onSaved();
  };

  /** Prints a slip after its document is written; a failed print never undoes it (POS spec §13). */
  const printSlip = async (slip: DeskSlip) => {
    try {
      const settings = await counter.checkout();
      counter.printDesk({
        slip,
        profile: settings?.printProfile ?? null,
        shopName,
        headerLines: settings?.receiptHeader ?? [],
        cashierName: user.fullName,
        money: fmt,
        timeZone,
        reprint: null,
      });
    } catch (err) {
      await counter.log('desk.print_failed', {
        kind: slip.kind,
        number: slip.doc.number,
        error: String(err),
      });
    }
  };

  /**
   * The corrected bill, from the server's whole bill (W2-50, D-159): CORRECTED BILL, what was paid on the old number
   * and the difference. Offline, or when the server doesn't answer, nothing prints: the back office prints it.
   */
  const printCorrected = async (number: string): Promise<boolean> => {
    try {
      const view = offline ? null : await counter.serverBill(number);
      if (view === null) return false;
      const settings = await counter.checkout();
      counter.print(
        printJobFromBillView(
          view,
          {
            profile: settings?.printProfile ?? null,
            shopName,
            headerLines: settings?.receiptHeader ?? [],
            money: fmt,
            timeZone,
            reprint: null,
          },
          (code) => t(`override.reason.${code}`),
        ),
      );
      return true;
    } catch (err) {
      await counter.log('desk.print_failed', { kind: 'corrected_bill', number, error: String(err) });
      return false;
    }
  };

  /** Writes a handover (or a payout) and reads the desk again. False when it was refused. */
  const record = async (
    number: string,
    opts: { cashReceived: Money | null; code: { cashDue: Money } | null; method: 'queue' | 'scan' },
  ): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    try {
      const doc = await counter.confirmHandover({ userId: user.id, billNumber: number, ...opts });
      const amount = rs(doc.amount);
      const text =
        doc.kind === 'payout'
          ? t('desk.paid', { amount, number })
          : doc.changeGiven === null
            ? t('desk.receivedNoChange', { amount, number })
            : t('desk.received', { amount, number, change: rs(doc.changeGiven) });
      // A correction's difference settled (W2-50, D-159): the corrected bill prints for the customer.
      const noPrint = replacedNumber(number) !== null && !(await printCorrected(number));
      await written(noPrint ? `${text} ${t('desk.correctedNoPrint', { number })}` : text);
      return true;
    } catch (err) {
      bad(t(problemOf('handover', err)));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const openSession = async (float: Money) => {
    try {
      const doc = await counter.openSession({ userId: user.id, openingFloat: float });
      await written(t('desk.open.opened', { number: doc.number, amount: rs(float) }));
    } catch (err) {
      bad(t(problemOf('handover', err)));
    }
  };

  const receive = async (input: PaymentInput, methods: DeskLookups['methods']): Promise<string | null> => {
    try {
      const doc = await counter.receiveCollection({ userId: user.id, note: null, ...input });
      const method = methods.find((x) => x.id === doc.methodId);
      // The bank too when the cashier chose it (W2-23): "Bank transfer · Meezan 2".
      const bank =
        (method?.bankOptions?.length ?? 0) > 1
          ? method?.bankOptions?.find((b) => b.id === doc.bankAccountId)?.name
          : undefined;
      const methodName = (method?.name ?? doc.methodCode) + (bank === undefined ? '' : ` · ${bank}`);
      await written(
        t('desk.collect.done', { amount: rs(doc.amount), name: doc.customerName, number: doc.number }),
      );
      await printSlip({
        kind: 'collection',
        doc,
        methodName,
        balanceAfter: doc.balanceBefore - doc.amount,
      });
      return null;
    } catch (err) {
      return problemOf('collection', err);
    }
  };

  const recordOut = async (input: CashOutInput): Promise<string | null> => {
    try {
      // The slip's number goes in the note (owner's answer, D-174).
      const doc = await counter.recordCashMovement({ userId: user.id, reference: null, ...input });
      const said = { amount: rs(doc.amount), number: doc.number };
      await written(
        doc.kind === 'fitter_payback'
          ? t('desk.cashOut.doneBack', { ...said, name: doc.targetName ?? '' })
          : doc.kind === 'to_safe' || doc.kind === 'from_safe'
            ? t(`desk.cashOut.done_${doc.kind}`, said)
            : t('desk.cashOut.done', said),
      );
      if (doc.kind !== 'to_safe' && doc.kind !== 'from_safe') await printSlip({ kind: 'cash_out', doc });
      return null;
    } catch (err) {
      return problemOf('cashOut', err);
    }
  };

  /** Who an approval offers: the staff its rule lets approve, with their grants on this counter (W2-22). */
  const among = (rule: ApproverRule) => () => approversHere(counter, staff, rule);

  /** The PIN of who confirms a short or over drawer: their right to, and their own lock (owner answer 1 to W1-11). */
  const confirmVariance: ConfirmVariance = async (approver, pin) => {
    const [before, grants] = await Promise.all([
      counter.getPinState(approver.id),
      counter.grants(approver.id),
    ]);
    const r = await checkVarianceApprover({
      approver,
      approverState: before,
      approverGrants: grants,
      branchId,
      sessionCashierId: open?.cashierId ?? user.id,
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
    await counter.log(`approval.variance.${r.result}`, {
      cashierId: open?.cashierId,
      approverId: approver.id,
    });
    return { result: r.result, failures: r.approverState.failures };
  };

  /**
   * The manager's PIN for cash given back (W1-23, owner answer 1): someone who may void, never the session's cashier;
   * then the movement in one local transaction, and its slip.
   */
  const giveBack =
    (row: Pick<VoidCashRow, 'number'>): ApprovalAttempt =>
    async (approver, pin) => {
      const [before, grants] = await Promise.all([
        counter.getPinState(approver.id),
        counter.grants(approver.id),
      ]);
      const r = await checkVoidCashApprover({
        approver,
        approverState: before,
        approverGrants: grants,
        branchId,
        sessionCashierId: open?.cashierId ?? user.id,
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
      await counter.log(`approval.void_cash.${r.result}`, { bill: row.number, approverId: approver.id });
      if (r.result === 'approved') {
        try {
          const doc = await counter.giveBackVoidCash({
            userId: user.id,
            billNumber: row.number,
            approverId: approver.id,
          });
          await written(
            t('desk.voidCash.done', { amount: rs(doc.amount), bill: row.number, number: doc.number }),
          );
          await printSlip({ kind: 'cash_out', doc });
        } catch (err) {
          closeDialog();
          bad(t(problemOf('voidCash', err)));
        }
      }
      return { result: r.result, failures: r.approverState.failures };
    };

  const closeSession = async (input: CloseInput): Promise<string | null> => {
    try {
      const doc = await counter.closeSession({ userId: user.id, ...input });
      await written(
        doc.variance === 0
          ? t('desk.close.closed', { number: doc.number })
          : t('desk.close.closedVariance', { number: doc.number, amount: rs(doc.variance ?? 0) }),
      );
      await printSlip({
        kind: 'close',
        doc,
        acknowledgedByName: staff.find((s) => s.id === doc.acknowledgedByUserId)?.fullName ?? null,
        toSafe: (doc.countedCash ?? 0) - (doc.leftInDrawer ?? 0),
      });
      return null;
    } catch (err) {
      return problemOf('close', err);
    }
  };

  return { record, openSession, receive, recordOut, closeSession, confirmVariance, giveBack, among };
}
