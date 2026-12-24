# W2-59 The counter's new design: the accepted mockups, built in six parts

| | |
|---|---|
| **Module** | pos (the counter), with one new rule and one change in `packages/domain` (part B's line discount, part E's *Change* on a return). **Not** the back office, `packages/ui`, the API, the database, sync or the printed bill |
| **Status** | **Proposed.** The design is final (owner, 2026-12-24, in chat). The plan and its five questions wait for the owner; no code before that |
| **Refs** | POS-02, POS-03, POS-04, POS-05, POS-06, POS-08, POS-11, POS-12, POS-17, PLT-07; D-169 (proposed here); amends D-053, D-127, D-140, D-157, D-158 and, for the counter, D-163; keeps D-056, D-111, D-121, D-130, D-131, D-139, D-146, D-149, D-165; POS spec §7, §9–§12, §15, §17–§21; CLAUDE.md rules 1, 2, 3, 6, 9, 10 |
| **Depends on** | W2-60, the separate fix for recalling over a bill of Labour Charges only (*Found on the way*), in its own pull request |
| **Size** | six parts: A medium, B large, C large, D medium, E medium, F medium. About 6,200 lines of screens and 6,300 lines of their tests are touched. Built by Claude in a few hours of working time in all, most of it test and CI runs (one CI run takes 8 to 18 minutes). The owner's review of each part sets the calendar |
| **Test-first** | Yes: each part's tests are committed before its code |
| **Mockup** | The private design canvas, page *New counter*: 31 numbered boards, a counter to try, and *Today* for comparison. Its people, prices and bills are made up. Sizes and colours are taken from its style sheet. Where this plan and a board differ, the plan says so |

## The problem

The owner finds the counter's screen too busy (22 to 24 Dec): 17 to 19 keys along the bottom, two rows of figures about the customer, list and floor prices on every line (the spec says the floor is never shown), messages that push the bill down, and pop-ups that change size while you type. Changing a price or giving a discount on one line needs a pop-up.

## What the owner agreed

The 31 boards, round by round (22 to 24 Dec, in chat). In short: **today's layout stays** (search on the left, the bill on the right, payment under the total), with less on it, prices and discounts typed on the line, and every pop-up redrawn in one style.

## What the staff see

### The screen

- **Top bar**, white and edge to edge: a tile with the shop's initials, the shop's name and the counter, *Auto Parts & Spares Terminal*, *Online*, the bills waiting with the last sync time, the person, and the lock.
- **Search:** one *Stock* column (the Shop's). It turns amber when the Shop has none and the Godown has some, with the Godown's number on hover. **One click adds** the item.
- **The bill:** the customer large on top, with *Change* and × back to walk-in. A walk-in has a small phone box there. No balance and no price list button.
- **A line:** quantity with − and +, **Price** and **Discount** as boxes, the amount, a bin. A changed price shows the normal price crossed out; a discount shows its percent. List and floor prices are gone from the line. Every line has the same height.
- **Adding an item** scrolls to its line and lights it for about a second. The cursor stays in the search.
- **Under the lines:** *% Discount* (D), *+ Labour* (Alt+B), *Hold* (F8), *Clear* (Alt+C). Then Subtotal, Line discounts, Bill discount and Total.
- **Payment:** Cash (F9), Bank, Raast, JazzCash, Easypaisa, Card, On account, and *Split payment* on its own row. The block has one height, also for a refund.
- **Bottom bar:** *More* (F1), *Return* (F3), *Recall* (Shift+F8, with the count), *Stock position* (Alt+I). *More* holds Price tier (F7), Find bill (Alt+P), Void (Alt+V), Counter health (Alt+S) and the keys of the bill lines.
- **Messages** show at the right of the bottom bar, above any pop-up: green for 4 seconds, red until the next key or click. After a sale, the bill's number, **the cash to bring to the desk and the change** show large in the empty bill until the next item.

**Every key keeps its meaning.** Only `F1` is new; today it does nothing.

### What works differently

| Today | New |
|---|---|
| `P` and `Q` open a pop-up | They put the cursor in the line's box; the mouse does the same |
| A line discount is worked out by hand as a lower price | Type `100` (rupees off the whole line) or `10%` |
| Typing a customer's name leaves *Walk-in* selected, so `Enter` picks Walk-in | The best match is selected; with no match, *Choose* is off |
| The customer pop-up is empty until you type | It lists recent customers (question 5) |
| An approval has two steps, and `Esc` loses what was typed before it | One step; `Esc` goes back to the pop-up it came from, as it was. *Needs approval* on a line opens it again |
| Recalling over an open bill asks twice | The pop-up says the open bill will be held; one `Enter` swaps |
| In a split, the cashier works out the rest | The first part nobody typed in takes the rest |
| Over the credit limit, the button still says *Finalize & print*, and the approval comes as a surprise | The pop-up shows how far over it is, and its button says *Ask a manager* |
| `F7` then `Enter` | `1`, `2`, `3` or one click picks the price tier at once |
| `Esc` closes the whole return | It goes back one step |
| A marked return can only be cleared | *Change* opens it again as it was marked; approvals are asked again |
| Reissue is refused while a bill is open | The open bill is held first, then the reissue opens |
| Quick cash, short cash | The same amounts and rules; a short amount turns red on `Enter`, not while typing |

### A rule for every pop-up

**A pop-up never changes size** while you search, on an error, with a note or with more rows (owner, 24 Dec). Lists scroll inside; a message takes the place of other text.

## How

| Choice | Why |
|---|---|
| **Everything stays in `apps/pos`.** The counter's colours (page `#f6f8fa`, light table heads, orange focus) override the shared ones in `apps/pos/src/styles.css`; new pieces live in `apps/pos/src/counter/` and `apps/pos/src/popup/`. `packages/ui` isn't edited | The back office uses the same shared pieces and must not change |
| **`CounterScreen.tsx` (2,304 lines) keeps the bill's logic;** the top bar, search panel, bill, line, totals, payment block and bottom bar become components beside it | Smaller files where the screen changes, without rewriting rules that work |
| **One stored price per line, as today.** The Discount box is another way to type it: `discountedPrice(list, qty, text, minorUnits)` in `packages/domain`. A percent comes off the price of one piece, rounded down to whole rupees; rupees are shared over the pieces (question 3) | Rule 2, and no change to the document, sync or the server's checks |
| **The discount follows the quantity:** Rs 100 off 2 pieces is Rs 50 a piece, so 3 pieces show 150 | The price is what is stored, and what the bill prints (D-139) |
| **A line's boxes keep the text as typed** while the cursor is in them; the grouped number (1,300) returns afterwards. `Enter` keeps, `Esc` restores | In the mockup, a quick entry joined the old number: 13,001,200 |
| **A scan never lands in a box.** Letters, or more than 7 digits, leave the box as it was and go to the search | A shop code starts with 4 letters, and a maker's barcode has 8 or more digits |
| **Pop-ups stack.** An approval opens over the pop-up that asked and gives control back on `Esc` | Nothing typed is lost |
| **One approval pop-up everywhere:** price, bill discount, credit, labour, return, refund by transfer, void. What it asks for, who may approve (D-130), the PIN rules and the reasons don't change. A price approval still shows list and floor. Nobody is preselected; a typed short code still picks a name; a note is asked only with *Other* | One thing to learn. A wrong PIN counts towards a person's lock, so the name must be a choice |
| **A button that isn't ready looks off but still answers:** `Enter` or a click says what is missing (`aria-disabled`) | A truly disabled button also blocks `Enter`, and the reason would never show |
| **Reissue with an open bill:** hold and open in one local transaction (`apps/pos/src/db/held.ts`). If it can't be held (20 held already, or no `pos.sale.hold`), the pop-up stays and says why; the void stands. The same goes for a marked return with nothing sold, which can't be held and which a reissue replaces today without a word | Neither bill can be lost halfway (rule 6) |
| **`Change` on a return:** the marked return comes off the bill and `ReturnDialog` opens with its marks; the new items stay | `addReturn` refuses a bill with lines, so the domain gets a `replaceReturn` with the same checks |
| **The walk-in's phone** keeps today's rule (`normalizePhone`: 7 to 15 digits). A wrong one says *Check the phone number*, and payment waits | The mockup's 10 to 12 digits was only a sketch |
| **The tile's letters** are the first letters of the shop name's first two words; **the line under the name** is an i18n text | Nothing is hard-coded and no new setting is needed. A second shop in another trade would need one |
| **Not drawn, so built in the same style with today's words:** offline and *Needs attention* in the top bar, *Has the cash been handed over?*, an approved price on a line (*Approved by …*), an item with no price, a bill to void instead of return, the credit pop-up's not-synced and offline lines, no approver, a locked PIN, the first catalog load. Each is shown in its part's pull request | No case that works today is lost |
| **Icons** from `lucide-react`, already used by `packages/ui` | No new library |

**Kept as it is, on purpose:** a bargained price that equals the new tier's list price counts as a normal price after `F7`, so going back to the first tier doesn't restore it (`changeTier`). The bill discount stays an amount: 5% is worked out when it is typed.

## The parts

| Part | What |
|---|---|
| **A. The frame** | Colours, top bar, search panel, bottom bar and *More*, messages, the printed-bill panel, the empty bill; the small buttons and *Change* customer (moved here from B while building: the old key bar was their only mouse path) |
| **B. The bill** | The customer strip and walk-in phone, the lines and their boxes, scroll and light, the totals, the payment block |
| **C. Pop-ups for selling** | The pop-up frame (one size, stacking); customer, bill discount, cash, bank and the other methods, split, on account, labour, price tier, clear |
| **D. Approval, hold and void** | The one-step approval; hold, recall; void, its questions, reissue |
| **E. Returns** | Find, lines, no receipt; the return on the bill, *Change*, exchange, refunds |
| **F. Find bill and Stock position** | Both full screens; then the whole run, the last pictures and the documents |

**How it reaches the shop** (questions 1 and 2): the parts collect on one branch, `w2-59-counter`, each with its own pull request, and `staging` is merged into it before each part. One line in `ci.yml` makes CI check those pull requests too. When all six are done, one pull request takes the branch to `staging`. Until then, a fix for the shop is released without any of this.

## Scope

- **In:** the six parts; their i18n texts (en); logical CSS (rule 10); POS spec §7, §9–§12, §15 and §17–§21, each in the part that changes it; D-169; the POS README; the POS rows of the ERP Test Suite sheet.
- **Out:**
  - New rules for prices, floors, discount limits, credit, tender, numbering, voids or returns.
  - The printed bill, the pick list, the slips.
  - The cash desk's own screen (question 4), and the setup, staff list and PIN screens. They take the new colours only.
  - Dark on the counters (D-121). A search or a higher limit in Recall (owner, 24 Dec).

## Tests written first

- **Golden** (`packages/domain/golden/`): `discountedPrice` with rupees, percents, an uneven split, 1.5 m, a discount over the line, no list price; `replaceReturn` on a bill with new items, with the same refusals as `addReturn`.
- **Components** (`apps/pos`), by part:
  - **A:** one *Stock* column, amber with the Godown's number; one click adds; `F1` opens *More* and each entry does what its key does; a red message stays until the next key, a green one goes after 4 seconds; the printed bill shows the cash to bring and the change until the next item.
  - **B:** price and discount follow each other; no list or floor on a line; fast typing over 1,300 gives what was typed; a scan with the cursor in a box adds the item and leaves the box; a wrong walk-in phone stops payment; Clear, Hold and paying empty it, Recall restores it.
  - **C:** `Enter` picks the best customer match, never Walk-in by accident; recent customers offline; a short amount is red only on `Enter`; banks by key, none preselected; the split's rest fills itself in and never overwrites a typed amount; the credit lines show only when they apply.
  - **D:** `Esc` on an approval returns to the pop-up with its content, for each kind; a wrong PIN still counts against that person; one `Enter` swaps on recall; reissue over an open bill holds it, and neither bill is lost when the hold is refused.
  - **E:** `Esc` steps back; too many is refused while typing; *Change* reopens the marks and asks for approvals again; refund, exchange and even exchange as today.
  - **F:** the new columns, vehicles for the selected item, the cost hidden again after 10 seconds, the payment reference still on the bill.
- **Database worker** (`held.test.ts`): hold and reissue in one transaction; all or nothing.
- **e2e:** the counter, till and sync flows, updated part by part. A new `e2e/pos-popups.spec.ts` measures each pop-up while searching, on an error and with more rows: **its size must not change**. At 1366 × 768 and 1366 × 690 (a window with its title bar and the Windows taskbar), total and payment are always on screen and the page never scrolls.
- **The POS look pictures** (`pos-look.spec.ts`) stay as the guard. Each part re-takes the ones it changes from its CI run and names them in its pull request. New ones: *More*, split, approval, recall, a return on the bill.

Tests of rules that don't change (prices, tender, credit, void, numbering, sync) keep their expected values. If one of those must change, the part stops and asks.

## Verify

1. For each part: `pnpm check` and `pnpm e2e` with their output, and pictures of every changed screen in the pull request.
2. `git diff` shows nothing changed in `packages/ui`, `apps/backoffice`, `apps/api` or `packages/db`.
3. **On staging, by the owner, before the last pull request is merged** (the `deploy:staging` label puts it there): a day's work on one counter with keyboard, mouse and scanner. A walk-in with a phone; a price and a 10% discount on a line; an approval left with `Esc` and opened again; cash, bank, split and on account over the limit; hold and recall over an open bill; a return, an exchange, a void and its reissue; then with the network unplugged.
4. **On one shop counter PC:** the page fits its screen, and typing in the search and in the boxes keeps up.
5. The salesmen see the new screen before the day it goes live.

## Found on the way

**Recalling a held bill over an open bill that has only Labour Charges loses the open one** (today, on every counter). The counter says it will be held, but `recallBill` counts only items, so it is replaced. Confirmed with a temporary test on 24 Dec. By the same count, a marked return with no new items is replaced without a word. This is a small fix of its own and shouldn't wait for the redesign.

## Questions for you

1. **When does it go live?** Go-live is in 8 days, with the final import on 31 Dec, and the staff have learned today's counter in the pilot. *Recommended: go live on 1 Jan with today's counter; release the new one after the first full week of January has closed cleanly. Building can start now.* The other way is to release before 1 Jan, with little time for you to try it.
2. **All at once, or part by part?** *Recommended: all at once, after your check on staging, so the staff learn one new screen, once.* Part by part shows you something sooner, but the shop would work with old and new pop-ups side by side, and an urgent January fix would carry half-finished parts with it.
3. **A discount that doesn't split into whole rupees:** Rs 100 off 3 pieces at Rs 500. *Recommended, as drawn: the price goes down to the next whole rupee (466), and the box then shows the real discount, 102.* The other way is to refuse it, as *Correct a bill* does in the back office; at the counter that stops a sale over Rs 2.
4. **The cash desk.** Its own screen wasn't drawn, but it shares the top bar, the approval and the pop-up frame. *Recommended: it takes those three, so both look alike, and its queue, session and counting screens stay as they are. Its selling screen is the counter's, so it changes too.*
5. **Recent customers** (`F4`, before typing): whose? *Recommended: the last 10 different customers billed on this counter, by anyone, newest first.* It works offline. A newly set up counter starts with an empty list.

## Risks

| Risk | Mitigation |
|---|---|
| Something that works today breaks on the busiest screen | Rules aren't touched; today's tests keep their expected values; released after go-live, whole, after the owner's check |
| The parts drift from `staging` while they wait | `staging` is merged into the branch before each part; the last pull request is only the sum of reviewed parts |
| A counter's window is lower than the drawing (title bar, taskbar) | Tested at 690 px high: the list shows fewer lines, nothing else moves; tried on a shop PC |
| A scan changes a price while the cursor is in a box | The box refuses it and the item is added; tested |
| Staff look for a key that left the bottom bar | Every key still works; *More* lists them; shown to the staff first |
| The pale table heads are hard to read (about 2.5 : 1) | The owner's choice; one colour in one place, easy to darken |
| An update reaches a counter in the middle of a bill | As today: it waits while a bill is open, and the open bill's format doesn't change (rule 9) |
