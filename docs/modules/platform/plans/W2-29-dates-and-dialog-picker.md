# W2-29 Back office: dates day first, and pickers whose list is never cut off

| | |
|---|---|
| **Issue** | #274 |
| **Module** | platform (the back office's controls: `apps/backoffice/src/ui/`), and the screens with a date field or a date shown in the browser's language: accounting, inventory, purchasing, reports, settings. **Not** `apps/pos` or `packages/ui` |
| **Status** | Accepted by the owner (2026-12-05, PR #275): Monday first, the emptied-date rule, our own date box; D-141 |
| **Refs** | W2-12 to W2-15 (the back office's own controls, D-127); W2-13 (the search pickers, owner answer 3); rule 10 (tenant-locale formatting); D-141 (proposed here) |
| **Depends on** | nothing |
| **Size** | about 2 to 2½ days |
| **Test-first** | Part 1 is a bug: a failing test committed and locked first. Part 2 changes agreed behaviour: its tests change with the plan |

## The problem

The owner, 2026-12-05:

1. **A picker's list is cut off.** In *New expense category*, the Account list is hidden inside the dialog. In *New journal voucher*, the Account list of a line is cut off at the bottom of the lines' box (the owner's screenshot: three accounts showing, the rest behind a scroll bar). Find every place this happens and fix them all.
2. **Dates must read day first, DD/MM/YYYY, never MM/DD/YYYY.** *05-Dec-2026, 11:28 am* (as the POS prints) is fine; times stay 12-hour; charts keep *Dec 2026*.

### Part 1: why a list is cut off

Every back-office search picker is one control, `ui/SearchBox.tsx` (used by `ListPicker`, `AccountSelect`, `PartyPicker` and `ItemPicker`). It draws its list in one of two ways:

- **`page`:** over the page, under the box. Used by the item pickers on document lines (receipts, returns, transfers, adjustments, reports) and the item page's tables (W2-16, W2-24). Never cut off.
- **`inline` (the default):** inside the box's own container. Chosen for dialogs, because a list drawn outside a dialog can't be clicked (the dialog blocks everything outside it).

An `inline` list is cut off by **any container around it that scrolls or hides what overflows**:
- a dialog's middle part, which scrolls (W2-12, `ui/FormDialog.tsx`);
- a table, which scrolls sideways on a narrow screen (`Table`), and so also cuts off what hangs below it;
- a panel that hides what overflows (`overflow-hidden`).

**A search of every picker** (every `SearchBox`, `ListPicker`, `AccountSelect`, `PartyPicker` and `ItemPicker` in `apps/backoffice/src`) found these `inline` ones inside such a container:

| Screen | Picker | Cut off by | File |
|---|---|---|---|
| Accounting → Expense categories → *New category* / edit | Account | the dialog | `accounting/AccountsScreens.tsx` |
| Accounting → Journal vouchers → *New journal voucher* (and a draft) | each line's Account, and its Customer or supplier | the lines' table | `accounting/VoucherScreen.tsx` |
| Accounting → *New bank receipt* | Customer | the dialog | `accounting/MoneyScreen.tsx` |
| Purchasing → Suppliers → *Pay by bank* | Supplier | the dialog | `purchasing/SuppliersScreen.tsx` |
| Customers → *New customer* → *From an existing supplier* | Supplier | the dialog | `customers/CustomersScreen.tsx` |
| Catalog → Items | the Category filter | the list's panel (when it lists few items) | `catalog/ItemsScreen.tsx` |

The other `inline` pickers (the supplier on a supplier bill and a return, the item page's brand, category and unit, the report filters) sit in containers that don't cut anything off. They are fixed all the same by the design below.

### Part 2: where the month comes first

**The POS:** nowhere. It formats every date in the shop's locale (*05-Dec-2026*). It doesn't change.

**The back office, in two ways:**

1. **10 places format in the browser's language instead of the shop's.** On a PC whose Chrome is in English (US) they show *12/5/2026, 2:35:00 PM* or *Dec 5, 2026*:

| Screen | What | File |
|---|---|---|
| Every report, the bill page | *Printed by … at …* | `reports/frame/ReportFrame.tsx`, `reports/BillScreen.tsx` |
| The bill page | its time, its payments' times | `reports/BillScreen.tsx` |
| Sales registers | the bill's time | `reports/ReportViews.tsx` (two places) |
| Sales documents | when | `reports/SalesDocumentScreens.tsx` |
| Partner reports | when | `reports/PartnerReportScreens.tsx` |
| A money document | when the desk took it | `accounting/MoneyScreen.tsx` |
| Counters | last seen | `screens/CountersScreen.tsx` |
| Diagnostics | sent at | `screens/ReportsScreens.tsx` |
| AI connections | when | `screens/AiConnectionsScreen.tsx` |

2. **12 date fields use the browser's own date box** (`<input type="date">`). It shows *mm/dd/yyyy* whenever Chrome's language is English (US), and **no code can change its format**:

| Screen | Field | File |
|---|---|---|
| Every report | From, To, the day (one shared field) | `reports/frame/ReportFrame.tsx` |
| Accounts | Balances at | `accounting/AccountsScreens.tsx` |
| Money in / out | Date | `accounting/MoneyScreen.tsx` |
| A money document | Date of the reversal (in a dialog) | `accounting/MoneyScreen.tsx` |
| Voucher | Date | `accounting/VoucherScreen.tsx` |
| Stock adjustment | Adjusted on | `inventory/AdjustmentScreen.tsx` |
| Stock transfer | Moved on, Received on | `inventory/TransferScreen.tsx` |
| Supplier bill | Bill date, Received on | `purchasing/ReceiptScreen.tsx` |
| Supplier return | Returned on | `purchasing/ReturnScreen.tsx` |
| Pay a supplier | Date | `purchasing/SuppliersScreen.tsx` |

Dates kept as stored (*2026-12-05*, year first) in tables and CSV files aren't month first: **they don't change** (owner, 2026-12-05).

## Design

### 1. A picker's list is never cut off

**No more `inline`:** every picker's list is drawn over everything around it, so no container can cut it off. `SearchBox` chooses where by itself:
- **in a dialog:** over the dialog, under its box, still inside the dialog's own layer, so it is clicked and scrolled with the mouse wheel as now, and the dialog stays open;
- **anywhere else:** over the page, as the `page` pickers already are.

As the `page` pickers do today:
- it opens **above the box** when there is no room under it (W2-16);
- it follows the box when the page or the dialog scrolls;
- it closes as now (Esc, a pick, leaving the box); focus stays in the box.

One change in `ui/SearchBox.tsx` (and the dialog's frame, so a list may reach past its edge). The callers drop their `floating` choice. A new picker anywhere gets it without thinking about it.

### 2. Dates and times in the shop's locale

- One pair of functions in the back office (`ui/dates.ts`): `formatDate` (*05-Dec-2026*) and `formatDateTime` (*05-Dec-2026, 2:35 pm*), in the **shop's locale and time zone**, as the POS prints them. The 10 places above use them.
- Times stay 12-hour; chart months stay *Dec 2026*; nothing else changes.

### 3. Our own date box: DD/MM/YYYY

`ui/DateInput.tsx` replaces the browser's date box in the 12 fields. It keeps their label, error, *min* and *max*, and what they store (`YYYY-MM-DD`): only how it is shown and typed changes.

**Typing:**
- It shows **DD/MM/YYYY** (*05/12/2026*), with *DD/MM/YYYY* as its placeholder.
- It takes the date typed **day first**: *05/12/2026*, *5/12/2026*, *5-12-2026*, *5.12.26*, *05122026*. A two-digit year is 20xx. It shows the date as *05/12/2026* when you leave the box.
- A date that doesn't exist (*31/02/2026*) or is outside *min*/*max* says so under the box, *Enter the date as DD/MM/YYYY* or the field's own message, and the field keeps its last good date. Emptying the box empties the field: on a screen that saves, it stays empty and Save asks for the date; on a screen that only shows, empty means today (question 2).
- A report filter changes only when a whole date has been typed, not at each key.

**The calendar:**
- A calendar button at the end of the box (and `Alt+↓` in it) opens **a month** under the box: *‹ December 2026 ›*, the days Monday to Sunday, today marked, the chosen day filled. Days outside *min*/*max* are greyed and can't be picked.
- Keys: `← → ↑ ↓` a day or a week, `PageUp`/`PageDown` a month, `Home`/`End` the week's first and last day, `Enter` picks, `Esc` closes. The mouse clicks.
- In a dialog it opens over the dialog, as the pickers do (§1).
- Day and month names from the shop's locale; logical CSS (rule 10); the back office's look (D-127), in light and dark.

No new library: the box and its month are written here, as the other back-office controls are (W2-12 to W2-15).

## What doesn't change

- The POS: its screens, prints and dates. `apps/pos` and `packages/ui` aren't touched; `e2e/pos-look.spec.ts` passes unchanged.
- What the server stores and the API sends: dates stay `YYYY-MM-DD`, times ISO.
- CSV files, the stored dates in tables, chart months.

## Tests

**Part 1, written first and locked (a bug):**
- `accounting/AccountsScreens.test.tsx`: typing in Account in *New expense category* shows its list **outside the dialog's scrolling middle**, still inside the dialog; a click on a hit picks it and the dialog stays open.
- `accounting/accounting.test.tsx`: typing in a line's Account in *New journal voucher* shows its list **outside the lines' table**; a click picks it.
- `ui/ui.test.tsx`: a picker's list is never drawn inside its box's container: in a dialog it hangs from the dialog itself, elsewhere from the page; in both it is clicked and picks.

**`ui/dates.test.ts`:** *05-Dec-2026* and *05-Dec-2026, 2:35 pm* in `en-PK` and Asia/Karachi, whatever the browser's language.

**`ui/DateInput.test.tsx`:**
- shows `2026-12-05` as *05/12/2026*;
- each typed form above stores `2026-12-05`; *31/02/2026*, *13/13/2026* and text are refused, and the last good date is kept;
- *min*/*max* refuse a date outside them, and grey it in the month;
- the calendar: `Alt+↓` opens it on the chosen month; the keys move, `Enter` picks, `Esc` closes; the mouse picks;
- in a dialog, the month is clickable and the dialog stays open.

**The journal voucher (`accounting/accounting.test.tsx`):** an emptied Date stays empty, says *Enter the date*, and Save is refused with focus on it; Accounts' *Balances at* emptied shows today's balances.

**The screens:** the tests that type `2026-12-05` into a date field type *05/12/2026* (5 unit test files; `e2e/ledger`, `reports` and `till` specs). Their expectations otherwise don't change.

## Verify

- `pnpm check`; `pnpm e2e`, `pos-look` unchanged (in CI).
- On staging, with Chrome in English (US): every date field shows and takes DD/MM/YYYY; *Printed by* on a report reads *05-Dec-2026, 2:35 pm*; each picker in the table of Part 1 shows its whole list and picks.

## Order

1. Part 1's failing tests, committed and locked; the fix; unlocked.
2. `formatDate` / `formatDateTime` and the 10 places.
3. `DateInput` and its tests, then the 12 fields and the tests that type dates.
4. Docs: the platform README (the controls), D-141 as built, "as built" here.

## Questions for the owner

1. **The week starts on Monday** in the calendar. **Answered (owner, 2026-12-05): Monday.**
2. **An emptied date field.** **Answered (owner, 2026-12-05): one rule everywhere.** On a screen that **saves** (journal voucher, supplier bill, stock adjustment, transfer, supplier return, money in/out, pay a supplier, a reversal), an emptied date **stays empty**, says *Enter the date* under the box, and Save is refused with focus on it: a document's date is never filled in silently, since a wrong date in the books needs a reversal. On a screen that only **shows** (Accounts' *Balances at*, the report filters), an empty date means **today**. Only the journal voucher changes: today it puts today's date back by itself.

## Out of scope

- The POS, CSV files and dates in tables (owner, 2026-12-05: only month-first dates change).
- A language or locale choice per user: the shop's locale is used throughout.

## As built

- **Part 1, the lists:** `ui/floating.ts` (`useFloating`) places a pop-up from its box, in a dialog over the dialog, elsewhere over the page, and is shared by `SearchBox` and the date box's month. `SearchBox` lost its `floating` choice and its callers dropped it. `FormDialog` no longer hides what reaches past its edge (its footer keeps the round corners).
- **Part 2, shown dates:** `ui/dates.tsx` (a `.tsx`, since it holds `ShopDatesProvider`) with `formatDate`, `formatDateTime`, `formatTime` and `useDates()`. The shop's locale and time zone come from **`/api/auth/me`**, which now carries `locale` and `timeZone` (the sign-in answer too); until it answers, Delux's (`en-PK`, Asia/Karachi). The 10 places use it.
- **Part 3, the date box:** `ui/DateInput.tsx` (`DateBox`, `DateInput`, `parseDay`, `showDay`) in the 12 fields. A day outside *min*/*max* is refused by the box itself (*Not after 19/11/2026.*), which keeps the last good date, so a later day no longer reaches the screens' own *can't be after* check; that message now comes only from the server.
- **The emptied-date rule:** "only the journal voucher changes" was wrong. The tests written first showed that money in/out, a reversal, a stock transfer and adjustment, a goods receipt, a purchase return and a supplier payment showed nothing under an emptied date, and some sent it to the server. All now say *Enter the date.* under the box (`app.date.required`); Save draft, Save, Post and Pay send nothing and put the cursor on it. On the stock screens, Post and Receive stay greyed with that reason, as they already were for a date that can't post (owner's review of W1-19). The voucher starts on the business date and no longer puts it back.
- **Not changed:** messages that name a stored date (*The books are locked up to 2026-11-06*, *can't be after 2026-11-19*) still write it year first, as before; it is not month first (out of scope, owner 2026-12-05).
- **Tests:** `ui/floating` via `ui.test.tsx`, `ui/dates.test.tsx`, `ui/DateInput.test.tsx` (11), the emptied date on every saving screen, *Balances at* emptied shows today; the unit tests and the `ledger`, `reports` and `till` flows type DD/MM/YYYY (`dayFirst`).

## Decision

[D-141](../../../06-DECISION-LOG.md).
