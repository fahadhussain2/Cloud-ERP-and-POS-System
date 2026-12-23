# W2-58 Payments say where the money went, and the payment lists open the customer or supplier

| | |
|---|---|
| **From** | The owner in chat, 2026-12-24: a supplier paid from the safe shows as *Paid by bank*; a customer's payment into the safe or a wallet shows as *Bank receipt* |
| **Module** | accounting, customers, purchasing, reports (`apps/api`, `apps/backoffice`, `packages/contracts`). **Not** `apps/pos`, `packages/ui`, `packages/posting` or the database |
| **Status** | Accepted by the owner in chat (2026-12-24), with the clickable names added the same day |
| **Refs** | ACC-04, PUR-09, RPT-16; D-129 (the money pages), D-131 (banks and wallets), D-160 (paid from the safe) |
| **Size** | Small: one PR, this plan its first commit. No migration, no posting change |

## The problem

1. **The wording is fixed text.** A back-office supplier payment always reads *Paid by bank*, and a customer's *Bank receipt*, from when a bank was the only choice. Since wallets (D-131) and the safe (D-160) that is wrong. The money itself is posted to the right account; only the label is wrong.
2. **A reversal on the supplier's page reads *Entry journal_voucher*.** Its query never joined the vouchers, so the number fell back to the type's internal name. The customer's page already shows it properly.
3. **The names on Customer payments and Supplier payments are plain text.** The owner wants to open the customer or supplier from there.

## Design

### The wording

| Where | Before | After |
|---|---|---|
| Customer's page, ledger | Bank receipt CR000002 | Received into Cash in safe CR000002 |
| Supplier's page, ledger | Paid by bank SP000003 | Paid from Cash in safe SP000003 |
| Supplier's page, a reversal | Entry journal_voucher | Voucher JV000001 |
| Ledger report and statements, a line | Bank receipt / Bank payment | Received into … / Paid from … |
| The report's totals by kind, the journal's filter, User activity | Bank receipt / Bank payment | Customer receipt / Supplier payment |
| The document's own page | *Bank receipt CR000002* | *Customer receipt CR000002*, with **Received into**; a supplier payment, with **Paid from** |
| The New window | New bank receipt | New customer payment, as its button |
| Purchase register, a receipt paid from a bank account | Paid by bank | Paid by bank or wallet |

- **The place is read, not stored again:** each ledger line gets `place`, the bank or wallet's name, or the safe's account name when no bank is set (as the money lists do). Null for every other kind of line. Old documents read right too.
- One SQL fragment for the safe's name (`accounting/safe.ts`), shared by the three queries.

### The names open the page

- Each row of the money lists carries `partyId`. On Customer payments the name opens the customer, on Supplier payments the supplier, for the back office's rows and the cash desk's.
- **Only for someone who may open that page** (the menu's own rule: `cust.edit` or `cust.terms.edit`; `pur.receive` or `acc.payment.create`). For anyone else it stays plain text, instead of a link that lands elsewhere.
- Sorting, search, CSV and print don't change.

## Tests (first)

- **Integration:** the customer's page, the supplier's page and the ledger report give `place` for a bank and for the safe, and null for other lines; a reversed supplier payment shows its voucher's number; the money lists give `partyId`, the desk's rows included; a document's page gives where the money went.
- **Back office:** the new wording on both pages, the report, the statement and the document's page; the names as links, and as plain text without the permission.
- **e2e:** from Customer payments to the customer, whose ledger says *Received into Bank: HBL*.

## Risks

- **A statement given to a customer names the shop's account** (*Received into Cash in safe*). It is true and helps to match a transfer; if the owner prefers a neutral *Payment received* on paper, it is one text.

## As built (2026-12-24)

- `place` is on each line of the customer's page, the supplier's page and the ledger report (screen, statement and all statements). The three queries share `SAFE_NAME` from `accounting/safe.ts`, moved there from the partner reports.
- The document's page takes `from` and `to` from the money list's own row, so the two always agree.
- `mayOpen(screen, permissions)` in `layout/menu.ts` is the rule the address bar already followed, now shared with the links.
- A line that names a place may wrap: with the shop's longest bank name the amounts stay on the page and on paper.
- CSV, posting, the POS and the database are unchanged.
