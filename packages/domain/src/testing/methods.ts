import type { PaymentMethodInfo } from '../tender';

/**
 * Delux's payment methods (infra/db/tenants/delux.json) as they were until W2-78: every method with a bank account
 * needs a reference. No method asks for one since (D-187, `withoutReference`), but the rule is still there for one
 * that does.
 */
export const DELUX_METHODS: PaymentMethodInfo[] = [
  { code: 'cash', isCash: true, requiresReference: false },
  { code: 'bank_transfer', isCash: false, requiresReference: true },
  { code: 'raast', isCash: false, requiresReference: true },
  { code: 'jazzcash', isCash: false, requiresReference: true },
  { code: 'easypaisa', isCash: false, requiresReference: true },
  { code: 'card', isCash: false, requiresReference: true },
  { code: 'on_account', isCash: false, requiresReference: false },
];

/** The methods as a shop has them since W2-78 (D-187): none asks for a reference. */
export const withoutReference = (methods: readonly PaymentMethodInfo[]): PaymentMethodInfo[] =>
  methods.map((m) => ({ ...m, requiresReference: false }));

/** The banks of the bank golden cases (W2-23, D-131): Meezan 1–3 and Soneri, a JazzCash wallet, card clearing. */
export const BANK = {
  meezan1: '019a8000-0000-7000-8000-0000000000b1',
  meezan2: '019a8000-0000-7000-8000-0000000000b2',
  meezan3: '019a8000-0000-7000-8000-0000000000b3',
  soneri: '019a8000-0000-7000-8000-0000000000b4',
  jazzcash: '019a8000-0000-7000-8000-0000000000b5',
  card: '019a8000-0000-7000-8000-0000000000b6',
  /** A bank of the shop linked to no method. */
  other: '019a8000-0000-7000-8000-0000000000b9',
} as const;

/**
 * Delux's methods as a counter pulls them once the owner has linked the banks (owner answer 4 to W2-23): bank transfer
 * and Raast take all four banks, in the order the owner set; JazzCash and card one each; Easypaisa none yet.
 */
export const BANKED_METHODS: PaymentMethodInfo[] = [
  { code: 'cash', isCash: true, requiresReference: false, banks: [] },
  {
    code: 'bank_transfer',
    isCash: false,
    requiresReference: true,
    banks: [BANK.meezan1, BANK.meezan3, BANK.meezan2, BANK.soneri],
  },
  {
    code: 'raast',
    isCash: false,
    requiresReference: true,
    banks: [BANK.meezan1, BANK.meezan2, BANK.meezan3, BANK.soneri],
  },
  { code: 'jazzcash', isCash: false, requiresReference: true, banks: [BANK.jazzcash] },
  { code: 'easypaisa', isCash: false, requiresReference: true, banks: [] },
  { code: 'card', isCash: false, requiresReference: true, banks: [BANK.card] },
  { code: 'on_account', isCash: false, requiresReference: false, banks: [] },
];
