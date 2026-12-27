# W2-68 Fitters as a tab at the cash desk, and a simpler Cash out

| | |
|---|---|
| **Module** | cash-desk (`apps/pos/src/desk`, `screens/CashDeskScreen.tsx`, `db/desk.ts`), with one new function in `packages/domain`. **Not** the counter, the back office, `packages/ui`, the API, the database, sync, posting or any printed slip |
| **Status** | **Accepted** (owner, in chat, 2026-12-27), D-176; to be merged to `staging` when it is done, not from 11 January as proposed |
| **Refs** | CSH-01, CSH-02, CSH-06, POS-17; D-176 (new; amends D-149 and D-174); keeps D-159; cash desk spec §1, §3, §9; CLAUDE.md rules 1, 2, 6, 10 |
| **Depends on** | Nothing: the new desk (W2-66) is in `staging` and `main` |
| **Size** | one part, one branch, one pull request; medium. About 2 hours of Claude's working time, test and CI runs included: the five parts of W2-66 were planned at about 6 |
| **Test-first** | Yes: the tests are committed before the code |
| **Mockup** | The private design canvas, page *Cash desk*, the last three rows: *Fitters as a tab beside the bills* (boards 1 to 9; board 1 can be tried). Its people, bills and amounts are made up. Where this plan and a board differ, the plan says so |

## The problem

- The fitters are inside *Cash out*. The cashier has to open a pop-up to see who can be paid, and it doesn't show which bill a fitter is still waiting for.
- *Cash out* is too busy: six buttons, and a row for every fitter.

## What the owner agreed (27 Dec, in chat)

The fitters come in the place of the bills, as a tab. A *Pay* button on the right opens *Cash out* with *Fitter payment* already chosen. In *Cash out*, what the cash is for is a drop-down, *Fitter payment* stays in it, and the fitters are a drop-down too, not a row each.

## What the cashier sees

### The Fitters tab

- **Two tabs under the scan box:** *Bills* `B` with how many wait, and *Fitters* `F` with how many can be paid now. The number on the *Cash out* button goes.
- **The list,** in this order, each group with its name: *To pay*, *Owes the shop*, *Waiting for the bill's cash*, *Nothing to pay*. A row has the name, today's jobs and the amount.
- **On the right, the fitter:** the amount that can be paid now, in the same large figures as a bill, and **today's jobs**: bill number, time, labour amount, and *Bill not paid yet* where the cash is still to come.
- **One button, `Enter`:** *Pay fitter*, or *Take cash* from one who owes the shop. A fitter with nothing to pay has no button, only the reason.

| Key | On the Fitters tab |
|---|---|
| `↑ ↓` | another fitter |
| `Enter` | opens *Cash out*, filled in. It pays nothing by itself |
| `B` or `Esc` | back to the bills |
| a scan, or a bill's digits | the bills come back, with that bill |

`B` and `F` work like `E` and `V` today: only while the scan box is empty.

### Cash out (`Alt+M`, or *Pay fitter*)

Four boxes: **What for** (six choices), then **who or what** (expense category, supplier, fitter or bank account; not for the safe), **Amount** and **Note**.

- **A fitter's choice says what matters:** *Rashid · Rs 1,500*, *Salman · owes Rs 300*. One with nothing to pay is grey and can't be picked. Picking one fills in the amount, which can be lowered but never raised above it. The note is optional.
- **From *Pay fitter*:** the kind, the fitter and the amount are filled in, and the amount has the keys. `Enter` pays and prints. `Esc` closes it, back on the same fitter, with nothing paid.
- **After paying,** the desk stays on the tab it was opened from.
- **By keys:** `↑ ↓` or a first letter chooses in a drop-down, and `Enter` goes to the next box that needs something, then pays. The numbers `1` to `6` go with the buttons.

## How

| Choice | Why |
|---|---|
| **No rule of money changes.** `fittersToPay`, `checkCashMovement`, the documents and the voucher stay as they are | Only the way to them is new. The same figures feed the tab and the drop-down, and the worker still refuses more than can be paid |
| **`fitterDay`**, a new pure function in `packages/domain`: one fitter's jobs, what is left from before, what was paid, from the same input as `fittersToPay` | The amount and the jobs under it must agree. `fittersToPay` and its golden cases stay untouched; the API uses them too |
| **`fitterFigures`** in `db/desk.ts` also reads each bill's number and time | The desk already pulls both. No new table, no new pull |
| **The box adds up.** Under the jobs come *From before* (a balance not made by today's jobs) and *Paid today*, only when there are any | Not on a board. A fitter owed from yesterday would otherwise see jobs that don't make the amount |
| **`QueuePanel` keeps the scan box** and gets the tabs; the fitters' list and the fitter on the right are two new small files | The scanner must work on both tabs, and `CashDeskScreen.tsx` is long enough |
| **`CashOut` gets an optional start** (kind and fitter). Both ways in open the same pop-up | One place where a fitter is paid |
| **The drop-downs are today's `PickSelect`**, with choices that can be off | Expense, supplier and bank use it already; it works on the shop's Windows 7 with Chrome 109 |
| **The pop-up keeps one size** for all six choices, lower than today's | The owner's rule of 24 Dec. The 300 px kept free for the fitters' rows go |
| **A held `Enter` doesn't pay.** The key must be let go before it pays in the pop-up it has just opened | The same key opens and pays |
| **The labels stay today's:** *Expense category* and *Bank account* | The boards say *What was bought* and *Bank*; the staff learn the words that are there |

**Not drawn, built in the same style:** no session, or another cashier's (the right side as today; the list can be read, and *Pay* says why not); offline; a corrected bill, which changes a fitter's amount without being a job; a bill with two fitters (each sees their own amount); more jobs than fit (the box scrolls, the page never does).

## Scope

- **In:** the above; i18n texts (en); logical CSS; the cash desk spec §1, §3 and §9; D-176; the module's README; the desk's rows of the ERP Test Suite sheet.
- **Out:** paying several fitters at once; opening a job's bill from the list (*Find bill* does it); fitters in the back office; the voucher.

## Tests written first

- **Golden** (`packages/domain/golden/`): `fitterDay` with jobs paid and waiting, a balance from before, a part paid today, a refund, a corrected bill, one who owes the shop, a payment not synced yet. In every case the box adds up to `fittersToPay`.
- **Database worker** (`desk.test.ts`): number and time of each job; a voided bill is no job; taking the bill's cash moves its amount from waiting to payable.
- **Components** (`apps/pos`):
  - The tab: `F`, `B`, `Esc` and a click; the four groups and their order; the number counts only who can be paid; a scan or typed digits bring the bills back; the chosen fitter stays chosen when the figures change; `Enter` pays nothing by itself.
  - *Pay fitter*: opens filled in; another fitter picked in it; `Esc` pays nothing; a held `Enter` pays nothing; back on the tab after paying.
  - *Cash out*: each of the six kinds by keys and by mouse; never more than can be paid, or than is owed; the note where it is needed; more than the drawer asks once more; a fitter who can no longer be paid while the pop-up is open isn't paid.
- **e2e:** the fitter's flow in `till.spec.ts` goes through the tab with the same figures (a bill of Rs 2,400, Rs 1,500 to the fitter, his page ends at zero), and once from `Alt+M`. The desk's pop-up check measures the new *Cash out*. At 1366 × 768 and 1366 × 690 nothing is cut and the page never scrolls. New look-pictures in `z-desk-look.spec.ts`.

Today's tests of the six buttons, their numbers and the fitters' rows go with them. Tests of the rules, posting and sync keep their expected values; if one must change, the work stops and asks.

## Verify

1. `pnpm check` and the whole `pnpm e2e` with their output, and pictures of every changed screen in the pull request.
2. `git diff` shows nothing changed in `packages/ui`, `apps/backoffice`, `apps/api`, `packages/db`, `packages/posting` or `packages/contracts`.
3. **On staging, by the owner:** pay a fitter in full and in part from the tab, and one from `Alt+M`; one whose bill isn't paid yet, then take that bill's cash and pay; one who owes the shop; an expense, a supplier, a bank deposit and the safe. The vouchers, *Today's cash* and the fitters' pages match.
4. On the shop's cash desk PC (Windows 7, Chrome 109), with its scanner.

## The owner's answer

1. **When does it go into `staging`?** Now (27 Dec). Proposed was from Mon 11 Jan 2027, after the first full week. So the next release to production carries it, also one made for an urgent repair, and it is part of the owner's check before the opening.

## Risks

| Risk | Mitigation |
|---|---|
| A cashier who thinks of a bill presses `Enter` on the *Fitters* tab | It opens a pop-up that names the fitter; nothing is paid before the second `Enter` |
| A fitter is paid twice, from the tab and from *Cash out* | One pop-up, one set of figures; what was paid lowers the amount at once, also offline |
| The jobs and the amount don't agree, and the fitter argues at the desk | *From before* and *Paid today* close the gap; golden cases check the sum |
| The cashier doesn't notice waiting bills while on *Fitters* | The number on *Bills* always shows; a scan brings them back |
| Someone used to `Alt+M`, `3` | The numbers do nothing any more. Shown to the cashier before the release that brings it |

## Decision

**[D-176](../../../06-DECISION-LOG.md): fitters are a tab at the cash desk, and *Cash out* chooses by drop-downs.** Amends D-174 (fitters only in *Cash out*, their number on its button) and D-149. D-174 refused tabs for bills, fitters and voided bills as too busy; here there are two, and refunds and voided bills stay in the bills' list.
