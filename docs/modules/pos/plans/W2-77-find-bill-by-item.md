# W2-77 Find bill: every bill with an item on it

| | |
|---|---|
| **Module** | pos (`db/find-bill.ts`, `db/worker.ts`, `search/search-index.ts`, `search/bill-query.ts`, `screens/FindBillDialog.tsx`, `screens/FoundBill.tsx`, `screens/use-found-bills.ts`, `screens/CounterScreen.tsx`, `screens/ReturnDialog.tsx`); for the PIN also `packages/domain` (`bill.ts`, `return.ts`), `packages/contracts` (`documents.ts`), one migration in `packages/db` and the back office's texts. The cash desk's Find bill is the same screen and gets the same search. **No change** to the counter's local database, to what it pulls, or to `packages/posting` |
| **Status** | Accepted by the owner in chat, 2027-01-02. Parts A and B built the same day, in review |
| **Refs** | POS-10, POS-12, PLT-07; D-186 (new); keeps D-158 (Find bill, no PIN), D-185 (periods and sorting), D-051 (approvals of a return), D-168 (search by code letters); CLAUDE.md rules 2, 3, 7, 9, 10; POS spec §9, §19, §21; sync spec §6 |
| **Mockup** | [canvas, page *Find bill periods*](https://claude.ai/artifact/MJbgyGjNYUYBhWhdRuUkTA#page-findbill), boards 17 to 25 (2 Jan); board 25 can be tried |
| **Depends on** | W2-76, on staging and in production |
| **Size** | two parts, two pull requests, in this order: **A** the new approval, **B** the search. About two hours of Claude's working time, test runs included |
| **Test-first** | Yes: the tests are committed before the code |

## The problem

A customer comes back with a part, or asks what he paid for it, and has no bill. Find bill takes a bill number, a date, a phone or a customer's name. None of these helps when all that is known is the part. The cashier then opens the day's bills one by one.

## What changes on the screen

### Finding the item

The same search box also takes an item: its name, code, size, part number or barcode, found as the counter's own search finds them (spec §9). The box says *Bill no., phone, customer or item…*. Dates still work.

| What is typed or scanned | What is shown |
|---|---|
| Fits a bill, a phone or a customer | The bills, as today |
| Fits no bill, but items that were sold | **The items** (board 17): name, code and size · *Bills* · *Sold* · *Last sold*, the most bills first |
| Fits both, such as *city* | The bills, as today, with one row above them: *8 items named “city”* (board 19). `↑` or a click goes to it, and `Enter` shows the items |
| A scanned item label | That item, always first in the list, so the scanner's own `Enter` opens its bills |
| A whole bill number, a scanned bill or a date | Only bills. No item is looked for |
| One letter, or fewer than 4 digits | Only bills, as today |

- **`Enter` still opens the first bill** whenever bills are found. The items row is never chosen by itself, so scanning a bill works exactly as it does now.
- **Only items sold in the chosen period** are listed. With no period chosen, it is all 90 days.
- **Voided bills** are listed and counted under *Bills*, so the number matches the list that opens, but not under *Sold*. What came back is taken off *Sold*.

### The bills of an item (board 18)

`Enter` or a double-click on an item lists every bill with it, newest first.

- **The chip** above the table names the item: icon, name, code and size, and ×. It is 28 px high, outside the table, and there is no gap when no item is chosen.
- **The columns:** *Qty* and *Price* of that item take the place of *Items*, and *Total* is called *Bill total*. Both sort like the others.
- **Qty** is what the bill has of the item; a return shows it below zero. **Price** is the rate of one as printed on that bill, before a discount on the whole bill. If the item is there twice at two prices, it says *Mixed*, with both in the tooltip.
- **The same days:** the item opens with the days it was counted in, and the six period buttons work as before.
- **Typing now looks inside these bills:** a customer, a phone, the end of a bill number or a date (board 20).
- **Back to the items:** ×, or `Backspace` in the list or in an empty search box. The text typed before is there again.
- **A whole bill number, a scanned bill or another item's label** leaves the item and finds that instead. A scan is never lost because of the chip.
- **Nothing found** (board 21): *No bill with this item yesterday*, with the usual line of help.

Opening a bill, `← →` to the next one, printing a copy and sorting work as today.

### Return from such a bill: a manager's PIN (boards 23, 24)

The owner's answer of 2 January: **keep the PIN.** Without it, someone with a part and no bill could be matched to another customer's bill for the same part, and the PIN that a return without a receipt needs would be skipped.

| Case | What happens |
|---|---|
| Return while the chip is showing, from the list or from an opened bill | Return opens over Find bill as today, on that item's line, and says *Bill found by its item: a manager approves it next* |
| *Add to bill* | *Manager approval* opens: the returned items, the refund, the reason (*Lost bill* first) and who approves, with their own PIN |
| The return is changed afterwards (*Change* on the bill) | The PIN is asked for again, as after any changed return. The open bill remembers how its bill was found |
| The return needs a PIN for another reason too, such as being older than 30 days | One PIN covers both, as today |
| Return of a bill found by its number, a scan, a date, a name or a phone | Nothing changes |
| Looking at a bill, or printing a copy | Never asks |
| The bill is from today and its cash isn't at the desk yet | Today's question (*Void … instead?*) comes first, unchanged |

- **Who may approve:** whoever may approve a return without a receipt (`pos.return.no_receipt`: managers and owners).
- **The rule is the chip.** While it shows, the PIN is asked for, also when the bills were narrowed by a customer's name. That is one rule the cashier can see.
- **In the back office** the approval shows on the bill and in the overrides report as *Return, bill found by item*. Two older approvals, *Labour Charges above the limit* and *Labour Charges refunded*, have no text there and show as code (found while reading for this plan). They get theirs in the same change.

## How

**The PIN needs a small change on the server.** I said on 1 January that the search needs none. That holds for the search, but not for the PIN. The server and its database accept a fixed list of approval kinds, and a return with an unknown one would be refused. Using an existing kind would avoid the change, but the report would then give a wrong reason.

| Choice | Why |
|---|---|
| **A new approval kind, `item_found_return`.** `returnNeeds` asks for it, `canApproveReturn` checks the permission, and the document carries it like the others | The rule stays in `packages/domain`, shared with the server (rule 2) |
| **The server only checks who approved.** It can't tell how a bill was found, so it can't report a missing PIN | The return is stored either way, as always (rule 7) |
| **The return's source on the open bill keeps `byItem`** | *Change* must ask again. Open bills saved before the update have no such mark and read as today |
| **Part A goes first** | A counter must never send something the server doesn't know yet |
| **Items come from the search index that is already in the counter's memory**, the bills from `bill_lines`, which has an index on the item | Nothing new is stored or pulled |
| **This counter's unsynced bills** are read from their own documents and counted once | A sale made a minute ago is found too, offline as well |
| **One answer holds both** the bills and the items found | The screen never changes twice for one text, and the scanner's `Enter` waits for one list |
| **The list of items is drawn 100 at a time while scrolling**, and the count is the real one | As the bills since W2-76: nothing is cut off silently |

**Measured on 2 January** on this PC, with 12,700 made-up bills, 38,700 lines and 19,552 items (the shop's own number):

| What | Time |
|---|---|
| *oil filter corolla*, 90 days: 326 items fit, 50 were sold | 0.03 s |
| *oil filter*, 90 days: 1,956 fit, 383 were sold | 0.07 to 0.13 s |
| A text that fits every item, 90 days: the worst case | 0.5 s |
| The bills of one item | under 0.02 s |

The shop's older PCs are slower, so the owner's check includes the slowest counter.

**Offline** everything works, from what the counter already has. **Names** are today's: an item renamed since the sale is found by its new name.

## Tests written first

**Part A**
- **Golden cases in `packages/domain`:** the need alone, with an old bill, and with the labour refunded; who may approve it; the document that is built; the server's review with the right approver and with one who may not.
- **Contract:** a return with the new kind is accepted; one with an unknown kind still isn't.
- **API, on a real database:** such a return is stored with its approval, shows in the overrides report and on the bill, and posts like any return. Every approval kind has a text in the back office. An approver without the permission gives the usual exception. A return without the new kind is stored as before.

**Part B**
- **`db/find-bill.test.ts`, on real SQLite:** items by name, code, size, part number and barcode; a text that fits both; only items sold in the period; the three figures with a voided bill, a return, an exchange and an unsynced bill; a corrected bill counted once, on the day it was sold; the exact code first; Qty and Price with the item on two lines; narrowing by name, phone, end of a number and date; 12,700 bills within a time limit.
- **`FindBillDialog.test.tsx`:** each row of the first table above; a fast label scan and a fast bill scan, each opening its own; × and `Backspace`; what leaves the item; sorting by Qty and Price, and back to newest when the item is left; the empty screens. All tests of W2-76 and of 30 December stay as they are.
- **Counter:** each row of the PIN table, from the list, from an opened bill and after `← →`; `Esc` goes back one step at a time; *Change* asks again; a bill found by its number doesn't ask.
- **Cash desk:** the same search, without *Return*.
- **e2e:** scan an item label, open its bills, return one with a PIN, see it in the back office; no text is cut at 1366 × 768 and 1280 × 720.

## Verify

1. `pnpm check`, the integration tests and the whole `pnpm e2e`, with their output shown. New recorded pictures, light and dark, are each looked at.
2. **By the owner, on staging, from a shop PC:** search a part by name, scan a label, open its bills, and make one return with a PIN. On the slowest counter a normal search such as *oil filter* should show within a second.

## Release

A goes to staging first, then B. They can go to production together after step 2, after 20:00. The migration only adds a value to a list. After the first such return in production, the server must not go back to an older version: it would refuse that return until it is updated again.

## Scope

- **In:** the above; i18n texts (en); D-186; POS spec §9, §19 and §21, the sync spec's and data model's lists of approvals; the README of pos; the rows of the ERP Test Suite sheet.
- **Out:** searching by item inside the Return screen (`F3` from the counter); bills older than 90 days; sums over an item's bills (the back office has item sales reports); filters by counter or salesman; a list of all items a customer bought.

## Risks

| Risk | Mitigation |
|---|---|
| A scanned bill opens an item instead | A whole number or bill code never looks for items, and the items row is never chosen by itself. Both have a test with a fast scan |
| Someone notes a bill's number from an item's list and then searches by that number, which asks for no PIN | Known, and accepted by the owner on 2 January. Closing it would mean a PIN for every return |
| The list is slow on an old PC | One question for the period, a time limit in the tests, and the owner's check |
| A counter sends the new approval before the server knows it | Part A first. If it still happened, the return waits under *Needs attention* on the counter and can be sent again |

## Decision

**D-186: Find bill also finds bills by an item on them; a return from such a bill needs a manager's PIN.** Goes in the [decision log](../../../06-DECISION-LOG.md) with the first commit of the build.
