import { checkTender, type Money, type Tender, type TenderLine } from '@erp/domain';
import type { MoneyFormat } from '@erp/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { CheckoutSettings, PaymentMethodRow } from '../db/checkout';

// What the payment pop-ups share (POS spec §12, §15). The rules are checkTender's.

/** Finalizes: the i18n key of what went wrong, or null. */
export type Pay = (tender: Tender) => Promise<string | null>;

export interface PayProps {
  settings: CheckoutSettings;
  total: Money;
  money: MoneyFormat;
  onPay: Pay;
  /** The bill couldn't be saved, or something no field of the pop-up is about: already in words. */
  onProblem: (text: string) => void;
  onClose: () => void;
}

/** Runs one payment at a time: a second Enter while the first is saving does nothing. */
export function usePaying({ onPay, onProblem }: Pick<PayProps, 'onPay' | 'onProblem'>) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const pay = async (tender: Tender) => {
    if (busy) return;
    setBusy(true);
    const problem = await onPay(tender);
    setBusy(false);
    if (problem) onProblem(t(problem));
  };
  return { busy, pay, action: busy ? t('pay.saving') : t('pay.finalize') };
}

/** Does the cashier choose this method's bank (W2-23)? Only when it takes more than one. */
export const choosesBank = (method: PaymentMethodRow | undefined) => (method?.bankOptions.length ?? 0) > 1;

/** A payment row with its bank, when one was chosen. */
export const withBank = (line: TenderLine, bank: string | null): TenderLine =>
  bank === null ? line : { ...line, bankAccountId: bank };

/** The reference field's label for a method (POS spec §12), "(optional)" when the method doesn't require one. */
export function useReferenceLabel() {
  const { t, i18n } = useTranslation();
  return (method: PaymentMethodRow) => {
    const key = `pay.reference.${method.code}`;
    const label = t(i18n.exists(key) ? key : 'pay.reference.other');
    return method.requiresReference ? label : t('pay.optional', { label });
  };
}

export const check = (s: CheckoutSettings, total: Money, tender: Tender, hasCreditCustomer = false) =>
  checkTender({ total, increment: s.increment, methods: s.methods, tender, hasCreditCustomer });

/** Puts the cursor in a field of a pop-up, with what is in it selected. */
export const goTo = (id: string) => {
  const el = document.getElementById(id);
  el?.focus();
  if (el instanceof HTMLInputElement) el.select();
};
