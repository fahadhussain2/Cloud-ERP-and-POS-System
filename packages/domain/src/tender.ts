import { DomainError } from './errors';
import { toSafeNumber } from './exact';
import { money, sub, sum, type Money } from './money';

// Paying a bill on the counter (POS spec §12, POS-06, POS-17, D-047, D-053): which tenders are valid, the change, what
// goes to the cash desk, and the quick-cash amounts. The counter checks with these; the server re-checks synced bills
// with the same functions (W1-07).

/** Payment method codes (data model §5); a tenant turns them on and off. */
export type PaymentMethodCode =
  'cash' | 'bank_transfer' | 'raast' | 'jazzcash' | 'easypaisa' | 'card' | 'on_account';

/** An active payment method as the counter pulled it. */
export interface PaymentMethodInfo {
  code: PaymentMethodCode;
  isCash: boolean;
  requiresReference: boolean;
  /**
   * The active banks money by this method goes into, in the order the cashier sees them (W2-23, D-131). Absent: the
   * banks aren't checked, as in the server's re-check, which records a bank problem as an exception instead.
   */
  banks?: readonly string[];
}

/** One row of what the customer pays: a method and its amount, with a reference for non-cash methods. */
export interface TenderLine {
  method: string;
  amount: Money;
  reference: string | null;
  /** The bank it was paid into, or refunded from (W2-23); a method with one bank needs none. */
  bankAccountId?: string | null;
}

export interface Tender {
  payments: TenderLine[];
  /** What the customer handed over for the cash row; null = the exact amount. */
  cashReceived: Money | null;
}

/** The first problem with a tender (POS spec §12), shown as the i18n key `tender.<code>`. */
export type TenderProblem =
  | 'no_payment'
  | 'unknown_method'
  | 'on_account_needs_customer'
  | 'duplicate_method'
  | 'amount_not_positive'
  | 'amount_not_rounded'
  // A bank on each payment (W2-23, D-131): a bank the method doesn't take; none, on a method with several.
  | 'unknown_bank'
  | 'bank_required'
  | 'reference_required'
  | 'reference_too_long'
  | 'sum_mismatch'
  | 'cash_received_without_cash'
  | 'cash_received_short'
  // A bill with returned lines (W1-13, POS spec §19): one refund row, or none for an even exchange.
  | 'refund_one_method'
  | 'refund_needs_account'
  | 'cash_received_on_refund'
  | 'even_takes_no_payment';

/** At most this many characters in a payment reference. */
export const MAX_REFERENCE_LENGTH = 40;

/** A payment as the finalized document carries it (sync spec §6.1). */
export interface SettledPayment {
  method: PaymentMethodCode;
  amount: Money;
  /** Cash only: what was handed over, null = exact. */
  cashReceived: Money | null;
  /** Cash only: the change; null for other methods. */
  changeDue: Money | null;
  /** Trimmed; null when there is none. */
  reference: string | null;
  /** The bank it went into (W2-23): the one named, or the method's only bank; absent when neither is known. */
  bankAccountId?: string;
}

export interface Settlement {
  payments: SettledPayment[];
  /** The cash row's amount (0 without one): what the salesman brings to the cash desk. */
  cashDue: Money;
  change: Money;
}

const isCashRow = (methods: readonly PaymentMethodInfo[], line: TenderLine) =>
  methods.some((m) => m.code === line.method && m.isCash);

const trimmed = (reference: string | null) => reference?.trim() ?? '';

/** Does the cashier choose the bank (W2-23)? Only for a method with more than one. */
export const needsBankChoice = (method: PaymentMethodInfo): boolean => (method.banks?.length ?? 0) > 1;

/** A row's bank problem against its method's banks, or null; none when the banks aren't known (the server). */
function bankProblem(method: PaymentMethodInfo, line: TenderLine): 'unknown_bank' | 'bank_required' | null {
  if (method.banks === undefined) return null;
  const named = line.bankAccountId ?? null;
  if (named !== null) return method.banks.includes(named) ? null : 'unknown_bank';
  return needsBankChoice(method) ? 'bank_required' : null;
}

/** The first bank problem of the rows, a stranger before a missing one, or null. */
function banksProblem(rows: readonly TenderLine[], info: readonly PaymentMethodInfo[]): TenderProblem | null {
  const problems = rows.map((r, i) => bankProblem(info[i]!, r));
  return problems.includes('unknown_bank')
    ? 'unknown_bank'
    : problems.includes('bank_required')
      ? 'bank_required'
      : null;
}

/** The bank a settled row keeps: the one named, else the method's only bank; undefined when neither. */
function bankOf(methods: readonly PaymentMethodInfo[], line: TenderLine): string | undefined {
  if (line.bankAccountId) return line.bankAccountId;
  const banks = methods.find((m) => m.code === line.method)?.banks;
  return banks?.length === 1 ? banks[0] : undefined;
}

const withBank = (payment: SettledPayment, bank: string | undefined): SettledPayment =>
  bank === undefined ? payment : { ...payment, bankAccountId: bank };

interface TenderInput {
  total: Money;
  increment: Money;
  methods: readonly PaymentMethodInfo[];
  tender: Tender;
  hasCreditCustomer: boolean;
  /** The bill has returned lines (W1-13): its total may be 0 (an even exchange) or negative (a refund). */
  hasReturns?: boolean;
  /** The bill's customer has a customer account, so a refund may go on account (credit allowed or not). */
  hasCustomerAccount?: boolean;
}

/** The first problem with a tender in the order of POS spec §12, or null when it is valid. */
export function checkTender(input: TenderInput): TenderProblem | null {
  const { total, increment, methods, tender } = input;
  if (increment <= 0)
    throw new DomainError('invalid_increment', `the rounding increment must be positive: ${increment}`);
  const rows = tender.payments;
  if (input.hasReturns === true && total <= 0) return checkRefund(input);
  if (rows.length === 0) return 'no_payment';
  const info = rows.map((r) => methods.find((m) => m.code === r.method));
  if (info.some((m) => m === undefined)) return 'unknown_method';
  if (rows.some((r) => r.method === 'on_account') && !input.hasCreditCustomer)
    return 'on_account_needs_customer';
  if (new Set(rows.map((r) => r.method)).size !== rows.length) return 'duplicate_method';
  if (rows.some((r) => r.amount <= 0)) return 'amount_not_positive';
  if (rows.some((r) => r.amount % increment !== 0)) return 'amount_not_rounded';
  const bank = banksProblem(rows, info as PaymentMethodInfo[]);
  if (bank !== null) return bank;
  if (rows.some((r, i) => info[i]!.requiresReference && trimmed(r.reference) === ''))
    return 'reference_required';
  // A reference on a cash row is dropped, so only the others count.
  if (rows.some((r, i) => !info[i]!.isCash && trimmed(r.reference).length > MAX_REFERENCE_LENGTH))
    return 'reference_too_long';
  if (sum(rows.map((r) => r.amount)) !== total) return 'sum_mismatch';
  if (tender.cashReceived !== null) {
    const cash = rows.find((r) => isCashRow(methods, r));
    if (cash === undefined) return 'cash_received_without_cash';
    if (tender.cashReceived < cash.amount) return 'cash_received_short';
  }
  return null;
}

/**
 * A bill with returned lines whose total is 0 or below (POS spec §19, PRD W7, D-007): an even exchange takes no
 * payment; a refund is one row for the whole (negative) total: cash at the desk, on account for a customer with a
 * customer account, or a transfer to a bank or wallet method with its reference (owner answer 1 to W1-13).
 */
function checkRefund(input: TenderInput): TenderProblem | null {
  const { total, increment, methods, tender } = input;
  const rows = tender.payments;
  if (total === 0) return rows.length === 0 ? null : 'even_takes_no_payment';
  if (rows.length === 0) return 'no_payment';
  if (rows.length > 1) return 'refund_one_method';
  const row = rows[0]!;
  const info = methods.find((m) => m.code === row.method);
  if (info === undefined) return 'unknown_method';
  if (row.method === 'on_account' && input.hasCustomerAccount !== true) return 'refund_needs_account';
  if (row.amount % increment !== 0) return 'amount_not_rounded';
  const bank = bankProblem(info, row);
  if (bank !== null) return bank;
  if (info.requiresReference && trimmed(row.reference) === '') return 'reference_required';
  if (!info.isCash && trimmed(row.reference).length > MAX_REFERENCE_LENGTH) return 'reference_too_long';
  if (row.amount !== total) return 'sum_mismatch';
  if (tender.cashReceived !== null) return 'cash_received_on_refund';
  return null;
}

/** The payments as the document keeps them, the cash due and the change. Refuses a tender `checkTender` refuses. */
export function settleTender(input: TenderInput): Settlement {
  const problem = checkTender(input);
  if (problem !== null) throw new DomainError('invalid_tender', `the tender is not valid: ${problem}`);
  const { methods, tender } = input;
  if (input.hasReturns === true && input.total <= 0) {
    // A refund records no cash received or change; its cash row is a payout at the desk (cash due below 0).
    const payments = tender.payments.map((r): SettledPayment => {
      const cash = isCashRow(methods, r);
      const reference = cash ? '' : trimmed(r.reference);
      const payment: SettledPayment = {
        method: r.method as PaymentMethodCode,
        amount: r.amount,
        cashReceived: null,
        changeDue: null,
        reference: reference || null,
      };
      return cash ? payment : withBank(payment, bankOf(methods, r));
    });
    const cash = payments.find((p) =>
      isCashRow(methods, { method: p.method, amount: p.amount, reference: null }),
    );
    return { payments, cashDue: cash?.amount ?? money(0), change: money(0) };
  }
  let cashDue = money(0);
  let change = money(0);
  const payments = tender.payments.map((r): SettledPayment => {
    const method = r.method as PaymentMethodCode;
    if (!isCashRow(methods, r)) {
      const reference = trimmed(r.reference);
      return withBank(
        { method, amount: r.amount, cashReceived: null, changeDue: null, reference: reference || null },
        bankOf(methods, r),
      );
    }
    cashDue = r.amount;
    change = tender.cashReceived === null ? money(0) : sub(tender.cashReceived, r.amount);
    return {
      method,
      amount: r.amount,
      cashReceived: tender.cashReceived,
      changeDue: change,
      reference: null,
    };
  });
  return { payments, cashDue, change };
}

const QUICK_CASH_NOTES = [500n, 1_000n, 5_000n, 10_000n];
const QUICK_CASH_TOP_UP = 5_000n;

/**
 * The quick-cash amounts above `total` (POS spec §12): for each of 500, 1,000, 5,000 and 10,000 major units, the next
 * multiple strictly above the total; the three smallest distinct ones, topped up with multiples of 5,000. `unit` is one
 * major unit in minor units (Rs 1 = 100).
 */
export function quickCash(total: Money, unit: Money): Money[] {
  const t = BigInt(total);
  const above = (step: bigint) => (t / step + 1n) * step;
  // Each note is a multiple of the one before, so its next multiple is never smaller: the list is already in order.
  const picked = [...new Set(QUICK_CASH_NOTES.map((n) => above(n * BigInt(unit))))].slice(0, 3);
  const topUp = QUICK_CASH_TOP_UP * BigInt(unit);
  while (picked.length < 3) picked.push((picked.at(-1)! / topUp + 1n) * topUp);
  return picked.map((a) => toSafeNumber(a) as Money);
}

/** A method's banks as the server holds them (W2-23, D-131). */
export interface MethodBanks {
  code: PaymentMethodCode;
  /** Its first bank (`payment_methods.bank_account_id`): for a payment that names none. */
  first: string | null;
  /** Its active linked banks, in order. */
  active: readonly string[];
}

export type PaymentBankException = 'bank_missing' | 'bank_not_linked';

export interface PaymentBank {
  bankAccountId: string | null;
  exception: PaymentBankException | null;
}

/**
 * The bank a synced payment is stored and posted with, and its exception (W2-23, D-131, owner answer 6): the bank the
 * document names, even one the method doesn't take (`bank_not_linked`); else the method's first bank, flagged
 * `bank_missing` when it takes several (a counter from before W2-23). Cash and on account take none. Never a refusal
 * (rule 7): the owner moves a wrong one with a fund transfer.
 */
export function paymentBank(method: MethodBanks, named: string | null | undefined): PaymentBank {
  const bank = named ?? null;
  if (method.code === 'cash' || method.code === 'on_account')
    return { bankAccountId: null, exception: bank === null ? null : 'bank_not_linked' };
  if (bank !== null)
    return { bankAccountId: bank, exception: method.active.includes(bank) ? null : 'bank_not_linked' };
  return { bankAccountId: method.first, exception: method.active.length > 1 ? 'bank_missing' : null };
}
