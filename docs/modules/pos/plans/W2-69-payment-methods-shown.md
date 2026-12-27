# W2-69 Payment methods shown or hidden, and one row of payment buttons

| | |
|---|---|
| **Module** | pos (`counter/PaymentPad.tsx`, `db/checkout.ts`, `screens/CounterScreen.tsx`, `print/bill-printer.ts`, `desk/DeskBills.tsx`), accounting (`apps/backoffice/src/accounting/PaymentMethodsScreen.tsx`, `apps/api/src/accounting/routes.ts`), and two reads in `apps/api` (bills list, corrections). **Not** `packages/domain`, `packages/posting`, `packages/db`, `packages/ui` or the sync contract |
| **Status** | **Accepted** (owner, in chat, 2026-12-27), D-177 |
| **Refs** | POS-03, POS-06, POS-17, ACC-08, CSH-05; D-177 (new; amends D-012, D-053 and the pad of D-169); keeps D-131; POS spec §11, §12, §19; CLAUDE.md rules 3, 6, 7, 10 |
| **Depends on** | Nothing. No migration: `payment_methods.is_active` exists, and the counters already receive and obey it |
| **Size** | one part, one branch, one pull request; small to medium. About 1½ hours of Claude's working time, test and CI runs included (W2-68 was planned at 2) |
| **Test-first** | Yes: the tests are committed before the code |

## The problem

- The payment buttons take two rows under the bill. The owner wants one, to give the bill more room.
- The shop doesn't use *Raast* and *Card* as buttons of their own. On DCAC, from 1 October to 27 December, there is one Raast bill (`C09-S000014`, Rs 5,000) and no Card bill.
- The methods can't simply be deleted: saved bills point to them (rule 3), and a shop may get a card machine later.

## What the owner agreed (27 Dec, in chat)

A switch per method in the back office, not a hard removal. *Split payment* comes up to the first row. *Cash* can never be hidden.

## What changes

### Back office: *Accounting → Payment methods*

A new column, **At the counter**:

| Method | Shows |
|---|---|
| Cash, On account | *Always on*, no switch |
| Bank transfer, Raast, JazzCash, Easypaisa, Card | a switch and no words beside it: green when on, grey when off; a hidden method's name is grey too |

- It needs the page's own permission, `acc.chart.edit`. Who may only read the page sees the same switches but can't press them.
- It saves at once and says so (*Raast is hidden at the counters*). No question first: it is undone the same way.
- **Switching on a method that has no bank is refused** (*Choose its bank first*): its payments couldn't be posted.
- A hidden method keeps its banks, and they can still be changed.

### Counter: one row

**Cash `F9` · Bank · JazzCash · Easypaisa · On account · Split**

- About 54 px of height go to the bill. With six buttons instead of today's seven in that row, each is a little wider than now.
- *Split payment* is called *Split* on the button. `Shift+F9` works as before; the full name and the key are in its tooltip.
- **A return** has one row too: *Refund cash at desk* `F9` · *Credit to account* · *Refund by transfer*. **An even exchange** has its one button; the line *Nothing to pay* under it goes. So the block has the same height on a sale and on a return.
- **When all seven methods are on,** *Split* keeps a second row, as today, because eight buttons would cut the names. The number of rows depends only on the shop's methods, never on the bill, so nothing moves while someone sells.

### Everywhere else

| Place | A hidden method |
|---|---|
| Split payment, *Refund by transfer*, the cash desk's *Receive payment* | not offered (already so today) |
| Bills already paid with it: reprint, *Find bill*, void, return, the desk | keep its proper name |
| Back office, *Bills* list filter | still offered if a bill was ever paid with it |
| Back office, *Correct a bill* and *Correct a return* | offered only when that document was paid with it |
| Reports and ledgers | unchanged |

## How

| Choice | Why |
|---|---|
| **`PUT /accounting/payment-methods/:id` with `{ active }`**, beside today's `/banks` route. For `cash` and `on_account` it answers 409 `always_on` | The rule holds on the server, not only on the page. The audit log records each change by its trigger |
| **On account is locked too** | Hiding it would stop all credit sales at once; credit is controlled per customer |
| **The server keeps accepting a hidden method** in push, with no exception | A counter that was offline may still sell with it (rule 7). Today's behaviour, now tested |
| **`checkoutSettings` gives a second list, `known`:** every method with its banks, hidden ones too. Names and prints read `known`; paying reads `methods` | Today the names come from the active list, so a reprint would say `raast` |
| **The counter reads its methods again after each sync.** Today it does so only when it opens and when someone pays | Otherwise a hidden button stays until the next bill |
| **A button pressed just as it goes** says *That payment method isn't active on this counter* and opens nothing | `openPay` reads the methods fresh, but opens the pop-up of the old button |
| **A pop-up that is open stays open;** saving checks the methods again, as today | No bill is lost: the salesman picks another way |
| **`lookupsOf` takes the document's own methods** and adds them to the active ones | The bill's method must stay choosable, or the box is empty |
| **A small `Switch` in `apps/backoffice/src/ui`** (`role="switch"`) | There is none yet, and `packages/ui` stays untouched |
| **The setup script stays as it is** | It never writes `is_active`, so running it again doesn't bring a hidden method back |

## Scope

- **In:** the above; i18n texts (en); logical CSS; POS spec §11, §12 and §19; the accounting spec; PRD POS-17; D-177; both READMEs; the rows of the ERP Test Suite sheet.
- **Out:** renaming methods or changing their order; adding new ones; methods per counter or branch; hiding *On account*.

## Tests written first

- **API (integration):**
  - off and on again, with the audit entry; refused without `acc.chart.edit`; another shop's method isn't found;
  - `cash` and `on_account` refused; switching on without a bank refused;
  - a bill pushed with a hidden method is accepted and posted, with no exception;
  - the bills list offers a hidden method only if a bill used it; a correction offers it only on such a bill.
- **Counter database** (`checkout.test.ts`): `methods` has the active ones, `known` has all; a reprint of a hidden method's bill has its name and its bank.
- **Counter components:**
  - one row with six and with seven buttons, two rows with eight; the same number of rows for a sale, a return and an even exchange;
  - only Cash and On account on: the row is *Cash · On account · Split*, and a return has no *Refund by transfer*;
  - `F9` and `Shift+F9` unchanged; a method hidden by a sync leaves the row; one pressed too late opens nothing and says why.
- **Back office components:** *Always on* without a switch for the two; a switch for the five; saving, the message and a refusal; a reader can't press the switches; a screen reader hears the method and on or off.
- **e2e:** the owner hides Raast and Card, the counter shows the one row, a bill is paid by Bank and one by Split, then both are switched on again (the other tests use Raast). At 1366 × 768 and 1366 × 690 no button's name is cut and the page never scrolls. New look-pictures.

Tests of the money rules, posting and sync keep their expected values; if one must change, the work stops and asks.

## Verify

1. `pnpm check`, `pnpm test:integration` and the whole `pnpm e2e` with their output, and pictures of the changed screens in the pull request.
2. `git diff` shows nothing changed in `packages/domain`, `packages/posting`, `packages/db` or `packages/ui`.
3. **On staging, by the owner:** hide Raast and Card and see them leave the counter; pay by each remaining button and by Split; a refund by transfer; reprint an old Raast bill; correct it; switch Card on and off again.
4. **After the release:** the owner hides Raast and Card on production. Until then the seven methods stay on, so the counter keeps two rows.

## Risks

| Risk | Mitigation |
|---|---|
| Staff look for *Raast* when a customer pays by Raast | It is *Bank*, with the bank chosen as usual. To be told to the staff before the switch is used |
| Reports no longer show Raast apart from bank transfers | Accepted with the switch. The reference box can still hold the Raast ID |
| A bank can't be stopped while a hidden method still takes it | As today: the message names the method, and its banks can still be changed. A late bill may still need that bank |
| An offline counter keeps the button until it syncs | Its bills are accepted and posted as usual |
| The counter changes again days before the opening | Same keys, same order; only *Split* moves. Nothing changes on production until the owner uses the switch |

## The owner's answer

1. **Does it go into the release before the opening (1 January)?** Yes, as recommended, so the staff learn one layout only. If it isn't checked on staging by 30 December, it waits for the first release after the opening.

## Decision

**[D-177](../../../06-DECISION-LOG.md): payment methods are shown or hidden in the back office, and the payment buttons have one row.** Cash and On account are always on. Hiding is only for new payments; what was paid keeps its method. Amends D-012 (which methods there are), D-053 and D-169 (*Split payment* in a row of its own). Refused: deleting Raast and Card, because saved bills point to them.

## Results (27 Dec 2026)

- **On the developer's PC:** format, lint, types and the build clean; 4,387 unit and 838 integration tests pass; the whole `pnpm e2e` in order: 122 passed, 2 skipped (the look-pictures, which only the CI's Linux compares).
- **Nothing changed** in `packages/domain`, `packages/posting`, `packages/db` or `packages/ui`; no migration, no change to the sync contract.
- **One row, measured** at 1366 × 768 and 1366 × 690 by `e2e/z-payment-methods.spec.ts`: six buttons with Raast and Card hidden, three on a return; no name cut, no scrolling. The buttons leave an open counter by themselves.
- **Test sheet:** BO-246 to BO-249 and POS-223 to POS-226.
- **Left:** the owner's check on staging (Verify 3), and hiding Raast and Card on production after the release (Verify 4).
