import type { AccountingDocumentType, MoneyListRow } from '@erp/contracts';
import type { TFunction } from 'i18next';

import { href } from '../router';

// The money lists' own pages (W2-21, D-129): where each lives and its menu name; how a row says where it came from.

export const LIST_PAGE: Record<AccountingDocumentType, { href: string; nav: string }> = {
  customer_receipt: { href: href.customerPayments, nav: 'nav.customerPayments' },
  supplier_payment: { href: href.supplierPayments, nav: 'nav.supplierPayments' },
  expense: { href: href.expenses, nav: 'nav.expenses' },
  fund_transfer: { href: href.fundTransfers, nav: 'nav.fundTransfers' },
  journal_voucher: { href: href.vouchers, nav: 'nav.vouchers' },
};

/** "Cash desk · Main · D01 · Nadia": a desk record's branch, desk and cashier. */
export const deskWho = (
  t: TFunction,
  d: { branch: string | null; desk: string | null; cashier?: string | null },
) => t('accounting.lists.fromDesk', { branch: d.branch ?? '', desk: d.desk ?? '', by: d.cashier ?? '' });

/** Where a row came from: the back office with who saved it, or the cash desk with its branch, desk and cashier. */
export const sourceText = (t: TFunction, r: MoneyListRow) =>
  r.source === 'desk'
    ? deskWho(t, { branch: r.branch, desk: r.desk, cashier: r.by })
    : t('accounting.lists.fromOffice', { by: r.by ?? '' });
