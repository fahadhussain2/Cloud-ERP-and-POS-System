# W2-21 The money documents get their own pages, with what the cash desk records

| | |
|---|---|
| **Issue** | #242 |
| **Module** | accounting (back-office screens and their API, read only), with sales and purchasing (the menu) and platform (the menu, the report frame); **not** `apps/pos` or `packages/ui` |
| **Status** | Built (2026-11-30) on branch `w2-21-money-pages`; accepted by the owner (2026-11-29), questions 1 and 2 as recommended |
| **Refs** | ACC-04, ACC-05, PUR-09, CSH-05, CSH-06; CLAUDE.md rules 3, 5, 10; D-108 (back-office accounting), D-116 (the report frame, 92 days), D-126 (Sales lists its documents), D-127 (the back-office kit), D-129 (new, below) |
| **Depends on** | nothing |
| **Size** | about 2½ days: the list query with the desk's records and its integration tests ¾; the five pages on the report frame, the menu and the routes 1; the desk record's details page ¼; e2e, the test sheet and docs ½ |
| **Test-first** | Yes: every list under RLS, its permissions and filters, desk rows included (integration); the pages (component); from the menu to a desk expense and back (e2e) |

## Why

The owner's staging test (2026-11-29): a petrol expense paid out at the cash desk (Cash out → Shop expense) posted to its account (6311), but **Accounting → Money doesn't show it**. The Money page lists only what the back office itself makes (bank receipts, expenses, transfers, supplier payments, vouchers). Nothing the desk records is on it: a customer's collection, a shop expense, a supplier paid in cash, a bank deposit, cash moved to or from the safe. They are posted and in the ledgers, the Cash book and the Day book, but nowhere can someone read through them as a list, with who paid, at which branch, and why. **Cash leaving the drawer is where a shop most needs that list.**

In the same discussion the owner asked:

- for the page's four *New …* buttons to sit on the right;
- whether its type buttons should be tabs;
- whether each kind of document should have its own page, with customer payments under Sales and supplier payments under Purchasing.

Separate pages are what Purchasing (Goods receipts, Purchase returns), Stock (Transfers, Adjustments) and Sales (Bills, Returns, D-126) already do, and how accounting software for small shops lays these out. Each page shows the columns its document needs, in place of one "Description" column for every kind. The view of everything together already exists as reports (Day book, Cash book).

Also found: the Money page has **no date filter**. It shows the newest 300 documents, which with the desk's records would be a few weeks at most.

## What changes

### The menu

| Sales | Purchasing | Accounting |
|---|---|---|
| Customers | Suppliers | **Expenses** |
| Bills | Goods receipts | **Transfers** |
| Returns | Purchase returns | **Journal vouchers** |
| **Customer payments** | **Supplier payments** | Accounts |
| | | Expense categories |
| | | Periods |

- **Money leaves the menu.** Its address (`#/accounting/money`) opens *Customer payments*, so a bookmark still lands somewhere.
- **Who sees the five pages:** exactly who opens Money today (`acc.receipt.create`, `acc.payment.create`, `acc.expense.create`, `acc.journal.post`, `acc.period.close` or `reports.financial`). Nobody gains anything:
  - The manager still sees no accounting (BO-129). *Customer payments* and *Supplier payments* don't show in their Sales or Purchasing menu.
  - A purchaser with only `pur.receive` doesn't see *Supplier payments*, as they don't see Money today.
- **The New buttons**, each where it already works, one per page, at the top right as on *Goods receipts*:
  - *New customer payment* opens today's bank receipt form;
  - *New expense* and *New transfer* open today's forms;
  - *New journal voucher* opens a new voucher;
  - *New supplier payment* opens the supplier page's *Pay* form, with a supplier picker first; *Pay* on a supplier's page stays as it is.
  - Each button shows only with the permission it needs today.

### The five pages

All five are on the report frame (D-116), as *Bills* and *Returns* are:

- **Period:** the date presets and any two dates, up to 92 days. A page **opens on this month** (question 1).
- **Toolbar:**
  - the search runs on the server: number, party or category name, reference, note;
  - *From*: **All / Back office / Cash desk**;
  - each page's own filter, if it has one.
- **Key figures:** how many documents and their total. Reversed ones are marked in the list and left out of the total.
- **The list:** sorting, CSV and print, newest first.
- **Filters in the address,** so Back, a refresh or a bookmark keeps them.
- **Every number opens its details** (below).

| Page | Address | Its documents | Columns |
|---|---|---|---|
| **Customer payments** | `#/sales/payments` | Back office: customer receipts (`CR`). Desk: customer collections (`erp.payments`), by any method | Number · Date · Customer · Received by (the bank, or the desk's method: Cash, Bank transfer…) · Reference · Amount · From · Status |
| **Supplier payments** | `#/purchasing/payments` | Back office: supplier payments by bank. Desk: supplier payments from the drawer | Number · Date · Supplier · Paid from (the bank, or *Cash drawer*) · Reference · Amount · From · Status |
| **Expenses** | `#/accounting/expenses` | Back office: expenses from a bank or the safe (`EX`). Desk: shop expenses from the drawer. Its own filter: **Expense category** | Number · Date · Category · Paid from (the bank, *Safe* or *Cash drawer*) · Note · Amount · From · Status |
| **Transfers** | `#/accounting/transfers` | Back office: fund transfers (`FT`). Desk: bank deposits, cash to the safe, cash from the safe | Number · Date · From → To · Reference · Amount · From · Status |
| **Journal vouchers** | `#/accounting/vouchers` | Journal vouchers (`JV`) only; the desk makes none, so no *From* filter. **Drafts are always at the top**, whatever the period, as on Money today | Number · Date · Narration · Amount · Status (Draft, Posted, Reversed) · Reverses |

- **The *From* column:**
  - back-office rows say *Back office* with the person who saved them;
  - desk rows say ***Cash desk*** with the branch, the desk and the cashier (for example "Cash desk · Main · D01 · Imran").
- **Status:**
  - *Posted*, *Reversed* (with the voucher that reversed it) or *Draft*, as today;
  - for a desk row, **Not posted yet** when the server holds it but it has no posting. That is either a moment after it arrives, or for good when it has an exception (an unknown category or supplier). Then the details page names the exception. The server never refuses a desk document (rule 7), so the owner sees it here rather than missing it.
- **Left out:** the desk's *cash given back for a voided bill* (`void_cash`). It isn't a money document: it belongs to its bill, and the bill's details and *Voids and returns* already show it.

### A desk record's details

Every desk row opens a **read-only details page**: the same page a back-office document opens today (`#/accounting/documents/<type>/<id>`), for the desk's two record types.

- **What it shows:**
  - the number, the business date and the time on the desk's clock;
  - the branch, the desk and the cashier;
  - what was paid (the category, the supplier or the customer, the bank) and the method for a collection;
  - the amount, the reference and the note;
  - **its journal** as posted, or why it isn't posted (its exception).
- **No Reverse, no Edit.** A desk document is final (rule 3), and back-office reversal covers only the back office's own documents (D-108). Correcting a desk entry stays as it is today.
- **Its link back** goes to its list (*Expenses*, …), as a back-office document's does. A voucher's link back goes to *Journal vouchers* in place of Money.

### The API

- **`GET /api/accounting/documents`** takes:
  - `type` (required now): `customer_receipt`, `supplier_payment`, `expense`, `fund_transfer` or `journal_voucher`;
  - `from` and `to`: the period, up to 92 days;
  - `source`: `office`, `desk` or empty for both;
  - `q`: the search;
  - `categoryId`: for expenses.

  The list query is the back office's documents (as today), plus, for the first four types, the desk's records of that kind, read from `erp.payments` (collections) and `erp.cash_movements` (expense, supplier payment, bank deposit, to or from the safe).
- **Each row also carries:**
  - its `source`;
  - for a desk row: the branch, the desk and the cashier;
  - `posted` (a posting exists).
- **Paging:** the 300-row limit goes. A list returns its whole period, which is at most 92 days, with the frame's paging if it is long (as the Cash book).
- **The CSV** comes from the same query, with the same filters.
- **`GET /api/accounting/documents/:type/:id`** also answers `cash_movement` and `payment`: the desk record, its journal (posted under those source types) and its open exception, if any. `canReverse` is always false for them.
- **Permissions:** the `read` permission as today; under RLS like every query (rule 5).
- **Nothing is written,** and no table, migration, posting rule or sync message changes.

### Not changed

- **Nothing on the cash desk or the counter:** `apps/pos` and `packages/ui` are untouched. `git diff --name-only origin/staging...HEAD -- apps/pos packages/ui` is shown **empty** in the PR, and `pos-look` passes.
- **The forms:** bank receipt, expense, transfer, journal voucher, and the supplier's *Pay* form (which only gains a supplier picker when opened from the list).
- **Document numbers, posting, the reports,** the customer's and the supplier's ledgers.

## Tests

- **API (`accounting.int.test.ts`), with a desk session's records seeded:**
  - each type lists its back-office documents **and the desk's records of that kind**:
    - a desk collection under customer payments;
    - a desk shop expense under expenses;
    - a desk supplier payment under supplier payments;
    - a bank deposit and both safe moves under transfers;
  - a desk record that didn't post (an unknown category) is listed as not posted;
  - `void_cash` is never listed;
  - `source=office` and `source=desk` each give only theirs;
  - the period and the 92-day limit; the search (number, party, reference, note); the expense category filter;
  - reversed documents are marked and left out of the total;
  - a voucher draft is listed whatever the period;
  - a desk record's details carry its journal, or its exception, and `canReverse` false;
  - another shop's records never show (RLS);
  - a manager is refused, as for Money today.
- **Back office (`accounting.test.tsx`, `purchasing.test.tsx`, `Shell.test.tsx`):**
  - the menu: *Customer payments* under Sales and *Supplier payments* under Purchasing, only for the accounting permissions; Money gone; `#/accounting/money` opens *Customer payments*;
  - each page's columns;
  - the *From* filter and its column;
  - each page's New button, at the top right, only with its permission;
  - *New supplier payment* asks for the supplier first, then saves as *Pay* does;
  - a desk row opens its details with no Reverse;
  - the voucher's link back goes to *Journal vouchers*.
- **e2e:**
  - the cash desk flow's shop expense is found under **Accounting → Expenses**, marked *Cash desk*;
  - its details show its journal;
  - *From: Back office* hides it;
  - the accounting flow's documents are found on their own pages.

## Verify

- `pnpm check`;
- the integration tests;
- `pnpm e2e` (`pos-look` in CI);
- `git diff --name-only origin/staging...HEAD -- apps/pos packages/ui` shown **empty**;
- screenshots of the five pages, light and dark, in the PR.

## The manual test sheet

After merge, in the *ERP Test Suite* sheet (Backoffice tab):

- **Rows to update, as they name the Money page:**
  - BO-010 (the menu);
  - BO-087 (pay a supplier: it is now also listed under *Supplier payments*);
  - BO-117 to BO-123 (receipt, expense, transfer, duplicate warning, voucher, voucher checks, reversal);
  - BO-129 (the manager sees no accounting, now also none under Sales and Purchasing).
- **New rows from BO-169:**
  - each page lists the desk's records with *Cash desk*;
  - the *From* filter;
  - a desk record's details (read only);
  - a desk record not posted;
  - the old Money address.

## Order

1. Tests.
2. The API: the list with the desk's records, the filters, the desk record's details.
3. The report frame's page takes an `actions` slot for the New button. This is a back-office file (`apps/backoffice/src/reports/frame`), not `packages/ui`.
4. The five pages, the menu, the routes, the Money address, the details page for a desk record, the supplier picker in *Pay*.
5. Docs:
   - D-129;
   - a line under D-108 (the money documents' pages);
   - the accounting spec, if it names the Money page;
   - "as built" notes here.

One branch off `staging`, one PR.

## Questions for the owner

1. **What a page opens on:** **this month** (recommended: payments and expenses are read by the month), or today, as *Bills* does? **Owner: this month.**
2. **The desk record's details page:** a read-only page with its journal (recommended), or nothing to open, the row alone? **Owner: the read-only page.**

## Out of scope

- **Reversing or correcting a desk entry from the back office:** unchanged (D-108 covers back-office documents).
- **The bank a desk bank transfer goes into:** on hold, owner, 2026-11-29.
- **Back-office expenses paid from the drawer:** the back office never touches the cash drawer (D-108).
- **A list of the desk's cash sessions,** and cash given back for voided bills: in the reports already.

## D-129 (added to the decision log with the build)

### D-129 Each money document has its own page, with what the cash desk records; Money leaves the menu (2026-11-29)
- **Context:** the owner's staging test: a petrol expense paid out at the cash desk posted, but the Money page didn't list it; the page lists only the back office's own documents and has no date filter. The owner also asked for the New buttons on the right, then for a page per document with customer payments under Sales and supplier payments under Purchasing.
- **Decision:**
  - **Pages:** *Customer payments* (Sales), *Supplier payments* (Purchasing), and *Expenses*, *Transfers*, *Journal vouchers* (Accounting), each on the report frame: up to 92 days, opening on this month, search, *From* (back office / cash desk), CSV and print, and its own New button at the top right. **Money leaves the menu;** its address opens *Customer payments*.
  - **Desk records listed:** each page except vouchers also lists the cash desk's records of its kind (collections, shop expenses, supplier payments, bank deposits, safe moves), read only, marked *Cash desk* with branch, desk and cashier, and *Not posted yet* when they have no posting. Their details page shows the journal or the exception, with no Reverse.
  - **Left out:** cash given back for a voided bill.
  - **Permissions:** the pages open for whoever opened Money.
- **Alternatives:**
  - one Money page with tabs per type;
  - all five pages under Accounting;
  - desk expenses only;
  - a separate *Cash desk payouts* report.
- **Why:** documents are found where the work belongs (taking money is selling, paying is buying), as the rest of the back office does; each kind gets the columns it needs; cash leaving the drawer can be read through, not only totalled.
- **Trade-off:** five menu entries where Money was one; the manual test rows that name Money are rewritten.
- **Status:** Accepted (owner, 2026-11-29). [Plan](modules/accounting/plans/W2-21-money-pages.md).

## As built (2026-11-30)

- **The API:** `GET /api/accounting/documents` now takes `type` (required), the period, `source`, `q` and `categoryId`, and answers a list view (`MoneyListView`: the money format, the period, the rows, the total) in place of a bare array. The query (`apps/api/src/accounting/money-lists.ts`) is the back office's documents as before plus the desk's `erp.payments` (collections) and `erp.cash_movements` (every kind but `void_cash`), each row carrying its source, branch, desk and cashier. A desk row with no posting is `not_posted`. The 300-row cap is gone: up to 2,000 rows are shown, the total and the CSV count them all, as on *Bills*.
- **Details:** `GET /api/accounting/documents/:type/:id` also answers `payment` and `cash_movement`, with `source`, `desk` (branch, desk, cashier, the desk's time, its kind, from and to) and `exception` (the open one, a failed posting first). `canReverse` is false for anything from the desk.
- **The back office:**
  - one screen, `MoneyListScreen`, takes the list and draws its columns (`apps/backoffice/src/accounting/MoneyListScreens.tsx`);
  - the report frame's page gained an `actions` slot for the New button;
  - the supplier's *Pay* form (`PayDialog`) is shared, with a supplier picker when opened from the list;
  - the menu marks a document's details under its own list (`list` on the route; a desk cash movement's link carries `?in=`);
  - `MoneyScreen` keeps the forms and the details page; its old list is gone.
- **Strings:** the old Money page's strings went; the five pages' are under `accounting.lists`, the desk records' kinds under `accounting.deskKinds`.
- **Found on the way, not fixed here:** a desk collection or cash movement that the server can't post (an unknown category, say), or posts after the lock date, makes its push fail with a 500. The posting's exception counts itself on the document (`UPDATE … SET exception_count`), and the app role may not update `erp.payments` or `erp.cash_movements` (migration 0012). The desk then retries that push for ever. The integration test first wrote its "not posted" desk expense directly, with its exception. Fixed by PR #245 (the owner's option A: posting no longer counts exceptions on these two tables), after which the test pushes it like the others; its exception code is the engine's `target_unmapped`.
- **Tests:** written first and committed. The API's 13 integration tests and the old accounting ones, the back office's 13 page tests and the moved form tests, the menu's, and the e2e: the accounting flow on the new pages, and the desk's tea expense found under *Expenses*, marked *Cash desk*, hidden by *From: Back office*, opening its journal with no Reverse.

