# W2-26 Back office: a message after every save, and one menu group open at a time

| | |
|---|---|
| **Issue** | #265 |
| **Module** | platform (the back office's frame: `apps/backoffice/src/layout/`), and the screens that save without a message: accounting, inventory, purchasing, catalog (labels), reports. **Not** `apps/pos` or `packages/ui` |
| **Status** | Accepted by the owner (2026-12-04), questions 1 and 2 as written: a 0.2 s slide, the messages as drafted; D-138 |
| **Refs** | W2-12 owner answer 6 (a toast for the result of an action); W1-28 (the side menu); D-127 (the POS keeps its look); D-138 (proposed here) |
| **Depends on** | nothing |
| **Size** | about 1 day |
| **Test-first** | Part 1 is a bug: failing tests committed and locked first. Part 2 changes agreed behaviour: its tests change with the plan |

## The problem

The owner, 2026-12-04:

1. **No message after deactivating a bank account.** The page reloads and the row changes, but nothing says it worked.
2. **The side menu's groups can all be open together.** Opening Stock, then Accounting, then Settings leaves all three open, and the menu grows past the screen. The owner wants one open at a time, with a gentle slide.

### Part 1: which actions are silent

W2-12 (owner answer 6) set the rule: the result of an action shows as a green toast in the top-end corner, gone after a few seconds (`notify.done`, `apps/backoffice/src/ui/notify.tsx`). Customers, suppliers, items, categories, staff, counters, stock settings, shop settings and AI connections follow it. A search of every write the back office makes (`api('POST' | 'PUT' | 'PATCH' | 'DELETE', …)`) found these that don't:

| Screen | Action | File |
|---|---|---|
| Bank accounts | add, rename, *Stop using*, *Use again* | `accounting/BankAccountsScreen.tsx` |
| Accounts | add an account, *Stop using*, *Use again* | `accounting/AccountsScreens.tsx` |
| Expense categories | add, edit (also stop or use again) | `accounting/AccountsScreens.tsx` |
| Payment methods | which banks a method uses | `accounting/PaymentMethodsScreen.tsx` |
| Periods | lock, reopen | `accounting/PeriodsScreen.tsx` |
| A money document's page | *Reverse* | `accounting/MoneyScreen.tsx` |
| Journal vouchers | save the draft, post, delete the draft | `accounting/VoucherScreen.tsx` |
| Adjustments | post (or send for approval), approve, reject | `inventory/AdjustmentScreen.tsx` |
| Transfers | post (send), receive | `inventory/TransferScreen.tsx` |
| Goods receipts | post | `purchasing/ReceiptScreen.tsx` |
| Purchase returns | post | `purchasing/ReturnScreen.tsx` |
| Print labels | save the label layout | `catalog/LabelsScreen.tsx` |
| Exceptions report | mark reviewed | `reports/ReportViews.tsx` |
| Cash variance | acknowledge | `screens/ReportsScreens.tsx` |

Left as they are, on purpose:

- **Sign in, change password, connect:** the next screen is the result.
- **A new counter's enrolment code:** the code itself is shown, which is the result.
- **+ Add brand / origin on the item form:** the new name is picked in the box at once.

## Design

### 1. A message after every save (the bug)

- **Each action in the table calls `notify.done`** with its own words, after the server says yes and before the page reloads or moves (a toast outlives both, as the refusals already do).
- **The words name the thing and say what happened**, as the other screens do ("Khan Motors saved."). Examples, final wording in `en.json`:

  | Action | Message |
  |---|---|
  | A bank account added / renamed | *Meezan 3 added.* / *Meezan 3 saved.* |
  | *Stop using* / *Use again* (bank account, account, category) | *Meezan 3 is no longer used. Its history stays.* / *Meezan 3 is in use again.* |
  | Payment method's banks | *Bank transfer: banks saved.* |
  | Lock / reopen | *Locked up to 30 Nov 2026.* / *Reopened: the lock date is now 31 Oct 2026.* |
  | Reverse | *PV-000123 reversed.* |
  | Voucher draft saved / posted / deleted | *Draft saved.* / *JV-000045 is posted.* / *Draft deleted.* |
  | Adjustment posted / sent for approval / approved / rejected | *ADJ-000012 is posted.* / *Sent to an approver.* / *ADJ-000012 approved and posted.* / *ADJ-000012 rejected.* |
  | Transfer sent / received | *TR-000008 is on its way.* / *TR-000008 received.* |
  | Goods receipt / purchase return posted | *GRN-000031 is posted.* / *PR-000004 is posted.* |
  | Label layout | *Label layout saved.* |
  | Exception reviewed / cash variance acknowledged | *Marked reviewed.* / *Acknowledged.* |

  The document numbers above are examples of the shape: each message uses the number the server returns.
- **Where the result depends on the server** (an adjustment that needs approval posts or waits; a transfer is sent, not received), the message follows the status the server gives back, never the button pressed.
- Text through i18n keys (rule 10).

### 2. One menu group open at a time, with a slide

As on the mockup canvas the owner reviewed ([Sidebar: one group open at a time](https://claude.ai/artifact/R3rsoNzLQUTMshNYKCtAof)):

- **Opening a group closes the one that was open.** Both move together: the old one slides shut while the new one slides open.
- **Clicking the open group closes it**, so the menu can be all closed.
- **Arriving at a screen** (from search, a link, the dashboard) opens its group and closes the others.
- **The slide:** the group's list grows from 0 to its height and fades in, and its chevron turns, in about 0.2 s with an ease-out. Done in CSS (`grid-template-rows` 0fr → 1fr), so no measuring in script and no library.
- **Reduce motion:** with the computer's *reduce motion* setting on, the group opens at once, with no slide.
- **Remembered in this browser, as now**, but only one group: a saved menu from before with several open keeps the current screen's group, or else the first.
- **Unchanged:** the collapsed rail and its flyouts, the groups with one entry (direct links), the badges, the account at the foot. A closed group's entries stay out of the Tab order and out of screen readers, as now.

## Tests

**Part 1, written first and failing, then locked** (`node .claude/hooks/bugfix-lock.mjs lock …`). One test per action in the table, in the screen's own test file: the action succeeds against the mocked API, and a `status` toast with the expected words is shown. And for the server-dependent ones:

- an adjustment whose post comes back *awaiting approval* says *Sent to an approver*, not *posted*;
- a refused action still shows only its problem toast, no green one.

**Part 2, changed with this plan** (`layout/Shell.test.tsx`):

- opening Stock closes Catalog; only one group has `aria-expanded="true"`;
- clicking the open group closes it;
- going to a screen in another group opens that group and closes the others;
- a saved state with two groups open loads as one (the current screen's group);
- the test that today expects Stock and Accounting open together is replaced by these.

**e2e:** `e2e/backoffice.ts`'s `menu()` opens closed groups one after another until the link shows. With one group open at a time that loops forever (opening the second closes the first). It changes to open **the group that holds the link** (by the menu's own names), or to use the screen search. Every flow that uses `menu()` then proves the change; `shell.spec.ts` gains the one-open check.

## Verify

- `pnpm check`;
- `pnpm test:integration` (nothing server-side changes; run as a guard);
- `pnpm e2e`;
- `git diff --name-only origin/staging...HEAD -- apps/pos packages/ui`: empty.

## Order

1. The failing tests for part 1, committed and locked.
2. The messages, screen by screen, with their `en.json` keys; unlock.
3. The menu: `Sidebar.tsx`, `menu.ts` (the saved state), the slide's CSS in the back office's own stylesheet, `Shell.test.tsx`.
4. `e2e/backoffice.ts`'s `menu()` and `shell.spec.ts`.
5. Docs: D-138 as built; the W1-28 plan's menu line points here; "as built" here.

## Questions for the owner

The owner accepted the plan as written (2026-12-04): a 0.2 s slide, and the messages as drafted.

1. **The slide's speed.** Owner: 0.2 s. The mockup's Tweaks let you try 0 to 0.5 s. **Recommended: 0.2 s**, quick enough not to slow anyone down.
2. **The messages' words.** The table above is a first draft. Any you'd like said differently?

## Out of scope

- The POS's messages (D-127).
- Changing any screen's layout, or what the actions do.
- The rail (collapsed menu): its groups already open one at a time, as flyouts.

## As built

- **The messages:** each action in the table calls `notify.done` once the server says yes, before the page reloads or moves. Keys in `en.json`: `accounting.banks.added` / `saved`, `accounting.accounts.added` / `stopped` / `resumed` (also used for banks and categories), `accounting.categories.added` / `saved`, `accounting.paymentMethods.saved`, `accounting.periods.lockedTo` / `reopened`, `accounting.document.reversed`, `accounting.voucher.saved` / `posted` / `deleted`, `inventory.done.*`, `purchasing.postedAs`, `labels.template.saved`, `reports.exc.done.*`, `reports.ack.done`.
- **Wording as built** (the draft above, adjusted to what the screens know):
  - a reversal names both: *EX000001 is reversed by JV000002.*;
  - an adjustment waiting for approval: *Sent for the owner's approval.*, as the screen already says; sent back: *Sent back with your note.* (a draft has no number);
  - locking and reopening show the date as the Periods page does (*Locked up to 2026-10-31.*);
  - an exception names its bill, or its kind when it has none (*S-C1-000001: marked reviewed.*), and says *dismissed* or *open again* for those choices;
  - an acknowledgement names the cashier and the counter (*Acknowledged: Ali's session on D01.*);
  - an expense category whose *In use* box changed says *no longer used* or *in use again* instead of *saved*.
- **Tests:** 24 tests in the screens' own test files (and a new `AccountsScreens.test.tsx`), committed failing and locked before the code.
- **The menu:** `toggle` keeps at most one group open; arriving in a group sets it as the only one open; `readMenuState` keeps the first of an older saved list. Each group's list is always in the page inside a `data-slot="menu-panel"` grid that animates `grid-template-rows` 0fr → 1fr and opacity in 200 ms ease-out (`motion-reduce:transition-none`); closed, it is `invisible` (from the end of the slide), `inert` and `aria-hidden`. The chevron is one icon that turns 90°.
- **e2e:** `menu()` opens the group whose button controls the entry's list, unless that button already says it is open (`aria-expanded`), so it never clicks a link while its group slides shut; *Transfers* is under both Stock and Accounting, so `menu()` takes the group's name for it (`stock.spec`). `shell.spec` opens Stock, then Accounting, and checks Stock closed. `stock.spec` reads the adjustment's gain/loss figure from the form, not from whichever status a toast also shows.
- **Nothing changed in `apps/pos` or `packages/ui`.**

## Decision

[D-138](../../../06-DECISION-LOG.md).
