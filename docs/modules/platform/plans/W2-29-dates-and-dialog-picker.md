# W2-29 Back office: dates day first, and pickers that open over a dialog

| | |
|---|---|
| **Issue** | #274 |
| **Module** | platform (the back office's controls: `apps/backoffice/src/ui/`), and the screens with a date field or a date shown in the browser's language: accounting, inventory, purchasing, reports, settings. **Not** `apps/pos` or `packages/ui` |
| **Status** | Proposed |
| **Refs** | W2-12 to W2-15 (the back office's own controls, D-127); W2-13 (the search pickers, owner answer 3); rule 10 (tenant-locale formatting); D-141 (proposed here) |
| **Depends on** | nothing |
| **Size** | about 2 days |
| **Test-first** | Part 1 is a bug: a failing test committed and locked first. Part 2 changes agreed behaviour: its tests change with the plan |

## The problem

The owner, 2026-12-05:

1. **The Account list in *New expense category* is hidden inside the dialog.** Typing in Account opens its list, but it can't be seen without scrolling the dialog.
2. **Dates must read day first, DD/MM/YYYY, never MM/DD/YYYY.** *05-Dec-2026, 11:28 am* (as the POS prints) is fine; times stay 12-hour; charts keep *Dec 2026*.

### Part 1: why the list is hidden

A back-office dialog has its title at the top, its fields in a middle part that scrolls, and its buttons fixed at the bottom (W2-12, `ui/FormDialog.tsx`). A search picker (`ui/SearchBox.tsx`, used by `ListPicker` and `AccountSelect`) draws its list **inside that scrolling middle**, on purpose: a list drawn outside the dialog can't be clicked (the dialog blocks everything outside it). Account is the last field of *New expense category*, so its list falls below the middle part's bottom edge and is cut off.

The same happens to **every search picker near the bottom of a dialog** (16 pickers sit in dialogs).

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

### 1. A picker's list opens over the dialog

- In a dialog, the list is drawn **over the dialog, under its box**, still inside the dialog's own layer: it is clicked and scrolled with the mouse wheel as now, and focus stays in the box.
- It opens **above the box** when there is no room under it, as pickers on a page already do (W2-16).
- It follows the box when the dialog's middle scrolls, and closes as now (Esc, a pick, leaving the box).
- One change in `ui/SearchBox.tsx` (and the dialog's frame, so the list may reach past its edge): every picker in every dialog gets it. Pickers on a page and in a table line don't change.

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

**Part 1, written first and locked (a bug):** in `accounting/AccountsScreens.test.tsx`, typing in Account in *New expense category* shows its list **outside the dialog's scrolling middle**, inside the dialog; a click on a hit picks it and the dialog stays open.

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
- On staging, with Chrome in English (US): every date field shows and takes DD/MM/YYYY; *Printed by* on a report reads *05-Dec-2026, 2:35 pm*; *New expense category*'s Account list shows in full and picks.

## Order

1. Part 1's failing test, committed and locked; the fix; unlocked.
2. `formatDate` / `formatDateTime` and the 10 places.
3. `DateInput` and its tests, then the 12 fields and the tests that type dates.
4. Docs: the platform README (the controls), D-141 as built, "as built" here.

## Questions for the owner

1. **The week starts on Monday** in the calendar. **Answered (owner, 2026-12-05): Monday.**
2. **An emptied date field.** **Answered (owner, 2026-12-05): one rule everywhere.** On a screen that **saves** (journal voucher, supplier bill, stock adjustment, transfer, supplier return, money in/out, pay a supplier, a reversal), an emptied date **stays empty**, says *Enter the date* under the box, and Save is refused with focus on it: a document's date is never filled in silently, since a wrong date in the books needs a reversal. On a screen that only **shows** (Accounts' *Balances at*, the report filters), an empty date means **today**. Only the journal voucher changes: today it puts today's date back by itself.

## Out of scope

- The POS, CSV files and dates in tables (owner, 2026-12-05: only month-first dates change).
- A language or locale choice per user: the shop's locale is used throughout.

## Decision

[D-141](../../../06-DECISION-LOG.md).
