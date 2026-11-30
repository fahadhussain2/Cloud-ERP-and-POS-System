# W2-22 Approvals on the counter: only people who may approve are listed, and the owner may acknowledge their own variance

| | |
|---|---|
| **Issue** | #247 |
| **Module** | cash desk and POS: `packages/domain` (permissions, the close's checks), the POS's approval pickers (`apps/pos/src/unlock/approve.ts` and every dialog that lists approvers), the acknowledgement route and the back office's *Acknowledge* button. **Not** `packages/ui` |
| **Status** | Accepted by the owner (2026-11-30), questions 1–4 as recommended |
| **Refs** | POS-04, CSH-07, RPT-02, PLT-07; PRD §4 (a cashier can't approve their own variance); D-092 (approvals by the approver's own PIN; the seller may approve their own price); D-098 (the counted close, owner answer 1 to W1-11); D-111 (cash given back for a voided bill); D-130 (new, below); [W1-05 plan](../../pos/plans/W1-05-bill-building.md), [W1-11 plan](W1-11-collections-cash-out-close.md), [W1-23 plan](W1-23-void-cash-settlement.md) |
| **Depends on** | nothing |
| **Size** | about 1½ days: domain and its tests ¼; the shared approver list and the nine pickers ½; API, back office and integration tests ¼; e2e, the test sheet and docs ½ |
| **Test-first** | Yes: the bug (a list shows people who can't approve) gets its failing tests first, committed and locked; the owner exception's domain and integration tests come before its code |

## The problem

The owner's tests (2026-11-30):

1. **A cash desk** signed in as someone with the Owner, Manager and Cashier roles: closing the day short asked for a manager's acknowledgement, but the list of names held only the salesmen, not the owner. The owner could not go on.
2. **A salesman's price below the floor:** the approval step lists the salesmen too, though none of them may approve it.

The same cause is behind both, and behind every approval on the counter: **each dialog lists every staff member** (less, sometimes, the session's cashier or the locked person), while the PIN check behind it (`apps/pos/src/unlock/approve.ts`) allows only some of them. Picking anyone else ends in *not allowed* after their PIN. The approvals:

| Approval | Where | Who may (the PIN check) |
|---|---|---|
| A price past the seller's limit, or below the floor | counter | `canApprove`: `pos.override.approve` with a limit that covers the discount, or `pos.price.below_floor` |
| Over a customer's credit limit or the offline cap | counter | `pos.credit.over_limit` |
| A void | counter | `canVoid` (`pos.void` with a window) |
| A return's approvals | counter | `canApproveReturn` (every permission its needs take) |
| A refund by transfer | counter | `canApproveReturn` with `refund_transfer` |
| A drawer variance | desk | `cash.variance.approve`, never the session's cashier |
| Cash given back for a voided bill | desk | `pos.void`, never the session's cashier |
| A manager's *Try again* on a refused bill | health dialog | `admin.devices` |
| A manager unlocking a locked person | unlock screen | `admin.devices` |

On top of that, the owner's name was left out of the variance list on purpose, because "never the session's own cashier" (PRD §4, D-098) applies to everyone, the owner too. *Acknowledge later* was there, but easy to miss under a list that looked like the way on. If the owner runs the desk, nobody can ever acknowledge that variance, as the back office refuses it too (`own_variance`).

The rule is right for a cashier or a manager: whoever counted the drawer must not sign off its shortage. For the owner it protects nothing: the cash is theirs (owner, 2026-11-30: "Owner exception too").

## Design

### 1. Every approval lists only people who may approve it

- **One rule per approval, used twice.** Each check in `approve.ts` gets its *who may* as a function of a person and their grants (`mayApprove…`). The PIN check uses it as today, and the dialog's list uses the same function. The list and the check can't disagree again.
- **One shared list:** a small hook in `apps/pos` (`useApprovers(staff, mayApprove)`) loads each person's grants from the counter's local data (`counter.grants`, offline) when the dialog opens, and keeps only those who may. The staff list on a counter is short; nothing is cached across dialogs.
- **The seller stays in the price, credit, void and return lists when they hold the permission themselves** (D-092: the seller may approve their own price, still with their PIN and a reason). Nothing about who may approve changes, only who is listed.
- **Prices:** the list depends on the line's need: below the floor lists `pos.price.below_floor` holders; past the seller's limit lists `pos.override.approve` holders **whose own limit covers the discount**. A manager whose limit is too small for this discount isn't listed.
- **Nobody may approve:** the dialog says so in one line in place of the list, naming what's needed ("No one on this counter can approve a price below the floor. Ask a manager to sign in on a counter, or change the price."). The dialog can only be closed. Sign-in isn't required for a person to be listed: everyone with a PIN on this counter's staff list counts, as today.
- No new look: the line uses the dialog's existing muted text, and the pickers are as today (`StaffPicker`), just with fewer names. The short-code field still finds only people in the list.
- **Not changed:** the sign-in screen's list (everyone signs in).

### 2. The drawer variance: the owner's exception (D-130)

- **A new permission, `cash.variance.approve_own`:** acknowledge the variance of one's own session. The Owner's template has it (through `*`). No other template has it. The owner could give it to a role later, but nothing does today.
- **One check for everywhere**, in `packages/domain`: `canAcknowledgeVariance(grants, branchId, ownSession)` = `cash.variance.approve` here, and, for one's own session, `cash.variance.approve_own` too.
- It replaces the `own_variance` checks in:
  - `checkClose` (the POS's close);
  - `reviewSession` (the server's findings on a pushed close: an own-session acknowledgement by the owner is stored, no `cash_not_permitted`);
  - `checkVarianceApprover` (the PIN check on the counter, and so its list);
  - `POST /api/reports/cash-sessions/:id/acknowledge` (the back office). It still answers 403 `own_variance` for anyone else.
- **Still with a PIN:** the owner picks their own name and enters their PIN, as for any approval on the counter (D-092). The desk may have been left signed in; the PIN is what proves it's them.
- **Nobody may acknowledge:** the variance's one line says it will wait for the back office, and *Acknowledge later* is ticked, so *Close & print* works straight away.
- Nothing else changes: the variance still needs a reason, posts when the close arrives (acknowledged or not), and the slip and reports show who acknowledged it.

### 3. The back office

- *Acknowledge* on a waiting variance (day reconciliation, cash variance) shows for the owner on their own session too. For a manager on their own session it stays hidden, rather than shown and then refused.
- The API's answer for a manager's own session stays 403 `own_variance`.

## Questions for the owner

1. **The owner's exception: a permission, or "the Owner role" written into the code?** Recommended: the permission `cash.variance.approve_own`, held through the Owner's `*`. It follows the shop's other owner-only rights (`inv.adjust.approve`, `support.trace`) and needs no migration.
2. **The owner still enters their PIN for their own variance?** Recommended: yes, as for every approval on the counter (D-092).
3. **Nobody may acknowledge a variance: tick *Acknowledge later* for you?** Recommended: yes, with the one line saying why.
4. **A seller who may approve their own price stays in the list?** Recommended: yes, as D-092 already allows it; only people who can't approve leave the list.

## Tests

- **Domain (`permissions.test.ts`, `drawer.test.ts`):**
  - `canAcknowledgeVariance`: a manager may on someone else's session, not on their own; the owner may on both; a cashier or a salesman on neither; a branch-scoped manager not in another branch.
  - `checkClose`: the owner as cashier and acknowledger passes; a manager as both still gets `own_variance`.
  - `reviewSession`: the owner's own acknowledgement gives no finding; a manager's still gives `cash_not_permitted` with `ownVariance`.
- **POS, failing first, committed and locked:**
  - `CounterScreen.test.tsx`: a price below the floor lists the manager and not the salesmen.
  - `CashDeskScreen.test.tsx`: a short close lists the manager and not the salesmen.
- **POS, then:**
  - `approve.test.ts`: each `mayApprove…` agrees with its PIN check for an owner, a manager, a cashier and a salesman.
  - Prices: a discount past a manager's own limit doesn't list that manager; a seller holding `pos.override.approve` with a limit that covers it is listed; nobody may → the line shows and the dialog only closes.
  - Credit, void, return, refund by transfer, *Try again* and the manager unlock: each lists only its holders (one test each).
  - The desk: the owner as cashier sees their own name and is approved with their PIN; a manager as cashier doesn't see their own; with only salesmen on the counter the line shows, *Acknowledge later* is ticked and the close goes through; the give-back dialog lists only `pos.void` holders other than the cashier.
- **API (`cash-desk.int.test.ts`):**
  - a pushed close acknowledged by the owner on their own session stores `acknowledged_by_user_id` and opens no exception;
  - the back-office route lets the owner acknowledge their own waiting variance (audited) and still refuses a manager's own (403 `own_variance`).
- **Back office (`ReportsScreens` test):** *Acknowledge* shows for the owner on their own session, not for a manager on theirs.
- **e2e:**
  - `till.spec.ts`: the "short, acknowledged later" flow gets the owner acknowledging their own short close on the counter with their PIN.
  - The price-approval flow checks that the salesman isn't in the approver list.
  - Every other flow must pass unchanged.

## Verify

- `pnpm check`, `pnpm test:integration`, `pnpm e2e`, output shown.
- The `pos-look` screenshots unchanged (no approval dialog is in them; the new line is text only).
- **By hand on `erp_dev`:**
  - a desk signed in as the owner: close short, own name in the list, PIN, closed and acknowledged;
  - a cashier's desk with only salesmen on the counter: the line shows, *Acknowledge later* is ticked, and the owner acknowledges it in the back office;
  - a salesman's price below the floor: only the owner and the manager listed; with no manager on the counter's staff, the line shows.
- The test sheet's approval and cash-close rows (POS-…, BO-…) updated for the shorter lists, the empty line and the owner's own variance.

## Order

1. The two failing POS tests (prices, the close), committed and locked (`node .claude/hooks/bugfix-lock.mjs lock …`).
2. The domain tests, then `cash.variance.approve_own` and `canAcknowledgeVariance`, used by `checkClose` and `reviewSession`.
3. The POS: the `mayApprove…` rules in `approve.ts`, `useApprovers`, the nine pickers, the empty line; unlock the tests.
4. The API route and the back office's button, with their tests.
5. e2e.
6. Docs:
   - D-130 in the decision log (both parts); a line under D-092 and D-098;
   - PRD §4's Cashier row ("Cannot approve their own variance", the owner excepted);
   - the POS spec's approvals (§10) and the cash-desk spec §10 and §11, and its sync table (`cash_not_permitted`);
   - "as built" notes here.

One branch off `staging` (`w2-22-variance-approver`), one PR.

## Out of scope

- Who may approve anything: no permission, limit or role template changes, except the owner's new `cash.variance.approve_own`.
- Marking a self-acknowledged variance differently on the slip or in the reports (the cashier and the acknowledger show the same name already).
- The sign-in screen's list.

## As built (2026-11-30)

- **As planned:**
  - `cash.variance.approve_own` and `canAcknowledgeVariance` in `packages/domain`, used by `checkClose`, `reviewSession`, the counter's PIN check and the acknowledgement route. The role matrix gains the one row: the owner only.
  - One rule per approval in `apps/pos/src/unlock/approve.ts` (`priceApprovers`, `creditApprovers`, `voidApprovers`, `returnApprovers`, `pinManagers`, `varianceApprovers`, `voidCashApprovers`, and `unlockers` in `unlock.ts`), shared by the PIN check and `approversAmong`. The dialogs take `approvers` (or `find`) in place of `staff` and show them with `ApproverPicker`, which says when nobody may.
- **Changed on the way:**
  - The back office's *Acknowledge* shows where the server says so: the day reconciliation gives each session `mayAcknowledge` for the viewer (`canAcknowledgeVariance` with the viewer's grants and whether the session is theirs). The screen no longer reads the viewer's permissions for it, so its `permissions` prop is gone.
  - *Acknowledge later* is ticked and disabled when nobody may acknowledge; it isn't stored as ticked, it follows the list.
- **Tests:**
  - The two failing tests (below the floor, a short close) were committed first (ed625df) and locked; both passed with the fix before the lock was lifted.
  - Five older tests picked someone who can't approve to see *not allowed* (the price, a void, *Try again*, the manager unlock, the close with nobody to acknowledge). They now check that person isn't offered, or that the empty line shows. *Not allowed* is still covered in `approve.test.ts`.
  - The rules are unit-tested in `approve.test.ts` (each approval's list for an owner, a manager, a cashier and a salesman; a manager whose limit doesn't cover the discount; a temporary PIN). The screen tests cover the price, the desk (the owner's own close with their PIN, a manager's own, nobody), the give-back, *Try again* and the manager unlock; credit, return and refund by transfer through the shared dialog and their rules.
  - The API test copies a counted close twice, as the owner's and as a manager's: the report's `mayAcknowledge` per viewer, then the owner acknowledges both and the manager is refused their own.
  - e2e: the price, credit, manager unlock and the till's close check that the salesman (or the session's cashier) isn't offered. The owner acknowledging their own close on a counter isn't in e2e, as the e2e owner has no counter PIN; the screen and API tests cover it.
