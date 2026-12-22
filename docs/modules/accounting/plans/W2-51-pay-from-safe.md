# W2-51 Cash in safe on back-office payments and receipts

| | |
|---|---|
| **Issue** | to be opened |
| **Module** | accounting (customer receipts, the safe warning), purchasing (supplier payments, goods receipts paid with the bill), posting, reports (money lists, partner reports). **Not** the POS or the cash desk |
| **Status** | Accepted by the owner (2026-12-16) |
| **Refs** | PUR-09 (supplier payments), ACC-04 (customer receipts); D-098 (the safe, `CASH_SAFE`), D-105 (cash purchases paid at the desk), D-108 (back-office accounting, the drawer is the desk's), D-160 (new, below); posting rules §5.1, §6 |
| **Depends on** | nothing |
| **Size** | about 2 days, one PR |
| **Test-first** | Posting golden cases and the integration tests come before their code |

## The problem

On the back office, a **supplier payment** and a **customer receipt** can only name a bank (`bank_account_id NOT NULL` in `0017_purchasing.sql` and `0019_accounting.sql`). A **goods receipt** can be paid with the bill only by bank. An **expense** and a **transfer** already offer *Cash in safe* (D-108).

The owner pays suppliers from the safe and sometimes takes a customer's cash at the office straight into the safe. Today that needs a journal voucher, or cash moved to the drawer first.

## Design

**The safe, never the drawer.** The cash drawer stays the desk's alone (D-098, D-108): the back office never posts to `CASH_DRAWER`. A supplier paid from the drawer is the desk's cash-out (W1-11), as today. The forms say so in one line: *Paying from the drawer? Do it at the cash desk.*

### Database (migration `0036_pay_from_safe.sql`)

- `supplier_payments.bank_account_id` and `customer_receipts.bank_account_id`: `DROP NOT NULL`. **Null = the safe**, as `expenses.paid_from_bank_account_id` already means.
- `goods_receipts.paid_from_safe boolean NOT NULL DEFAULT false`, with `CHECK (NOT (paid_from_safe AND paid_from_bank_account_id IS NOT NULL))`. Null bank and false = on the supplier's account (unchanged); null bank and true = paid from the safe.
- The posted-document guards (`guard_posted`) cover the new column as they cover the others.
- Mirrored in `packages/db/src/schema.ts`.

### Contracts (`packages/contracts`)

- `SupplierPaymentRequest.bankAccountId` → `paidFrom: End` (a bank id or `'safe'`, as `ExpenseRequest`).
- `CustomerReceiptRequest.bankAccountId` → `receivedInto: End`.
- `ReceiptDraft.paidFrom`: `End.nullable()` (null = on account).
- These requests come only from the back office, which is deployed with the API, so the rename needs no old shape.

### Posting (`packages/posting`)

- `postSupplierPayment`: `Dr AP_CONTROL / Cr` the bank or `CASH_SAFE` (`placeOf`, shared with expenses).
- `postCustomerReceipt`: `Dr` the bank or `CASH_SAFE` `/ Cr AR_CONTROL`.
- `postGoodsReceipt`: paid with the bill also `Dr AP_CONTROL / Cr` the bank or `CASH_SAFE`.
- `PostingSupplierPayment.bankAccountId` and `PostingCustomerReceipt.bankAccountId` become `string | null`. `PostingGoodsReceipt.paidFrom` becomes `string | 'safe' | null`. `load.ts` reads the new column.
- Amendments and cancellations of a goods receipt never touch its payment (W2-31), so nothing changes there. Reversal swaps the journal as posted, so it already covers the safe.

### API

- `POST /purchasing/payments`, `POST /accounting/receipts` and the goods receipt save take `'safe'`. `activeBank(safeOf(...))` checks a bank as for expenses.
- **The safe warning (owner, 2026-12-16: warn, don't block):** a back-office document that pays out of the safe (supplier payment, goods receipt paid from the safe, expense, transfer from the safe) is refused once with `409 safe_below_zero { balance }` when the safe's ledger balance on its date would go below zero. Sending it again with `allowSafeBelowZero: true` saves it. The balance is the `CASH_SAFE` account's journal balance up to and including the document's date.
- Permissions are unchanged: supplier payments and receipts paid with the bill with `acc.payment.create`, customer receipts with `acc.receipt.create`.

### Back office

- **Supplier payment** (`SuppliersScreen.tsx`), **customer receipt** (`MoneyScreen.tsx`): *Cash in safe* first in the list, then the banks, as on the expense form. Not preselected.
- **Goods receipt** (`ReceiptScreen.tsx`): *Paid* offers *On account* (default), *Cash in safe*, then the banks. The printed receipt (`PurchaseDocument.tsx`) says *Paid from Cash in safe*.
- **The warning** on the payment, receipt, expense and transfer forms is a toast and the main button becomes *Save anyway*, as a possible duplicate already is; on a goods receipt, Post opens a confirm dialog (*Not enough in the safe*, *Post anyway*). The text: *The books show Rs 120 in the safe on 16 Dec, less than this.* All texts are i18n keys.
- The purchase register's *Payment* says *Paid from the safe* (`paidBy: 'safe'`).

### Reports

- Money lists (`money-lists.ts`): a supplier payment's *from* and a customer receipt's *to* fall back to the safe's name, as for expenses.
- Partner reports (`reports/partners.ts` lines 417, 423): `JOIN erp.bank_accounts` becomes `LEFT JOIN` with the safe's name as fallback, otherwise a safe payment would drop out of the list.
- The purchase register (`reports/sales.ts` line 722, `bank` flag) shows a receipt paid from the safe as paid.
- Ledger-based reports (cash book, account ledger, balance sheet) read `CASH_SAFE` already.

## Tests (first)

- **Posting golden:** `post-supplier-payment.json`, `post-customer-receipt.json`, `post-goods-receipt.json`: one case each from the safe.
- **Integration:** a supplier payment, a customer receipt and a goods receipt from the safe post to 1130; the bank-and-safe check constraint; `safe_below_zero` refused once and saved with the flag (an expense too); money lists and the partner reports list the safe payment by the safe's name; the schema mirror test.
- **Back office:** the three forms offer *Cash in safe*; Save anyway and the goods receipt's dialog on `safe_below_zero`.
- **e2e:** a supplier paid from the safe shows on Supplier payments.

## Docs

- Decision log D-160 (amends D-105, D-108).
- Posting rules §5.1 and §6: the safe on these documents.
- Data model: the nullable columns and `paid_from_safe`.

## Risks

- **A goods receipt paid from the safe for a cash purchase** skips the desk, the reverse of D-105's "one place handles cash". Fine for the safe: D-105 is about the drawer count, which this leaves alone.
- **The safe's ledger balance can trail the real safe** (a close not yet synced). That's why it only warns.
