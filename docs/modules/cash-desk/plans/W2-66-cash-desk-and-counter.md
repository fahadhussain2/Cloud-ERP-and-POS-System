# W2-66 The cash desk's new design, and the last changes of the counter

| | |
|---|---|
| **Module** | cash-desk (its screen and pop-ups) and pos (the counter's colours, a returned item's bin, *Counter health*), with one new function in `packages/domain`. **Not** the back office, `packages/ui`, the API, the database, sync, posting or any printed slip |
| **Status** | **Accepted** (owner, in chat, 2026-12-26), with the three recommended answers. All five parts built (2026-12-26); waits for its pull requests and the owner's check on staging |
| **Refs** | CSH-01…CSH-07, POS-12, POS-17, PLT-09; D-174; amends D-097, D-098, D-111, D-149, D-159 and, for the colours, D-169; keeps D-024, D-053, D-121, D-130, D-131, D-165; cash desk spec §2, §3, §5, §6, §8–§10, §12a; POS spec §7, §11, §14, §16, §19, §21; CLAUDE.md rules 1, 2, 3, 6, 9, 10 |
| **Depends on** | W2-64 (the bottom bar and *Clear*) and W2-65 (counters update themselves, #386) in `staging` first: they change the same files. Accepting this plan doesn't merge them |
| **Size** | five parts: A medium, B large, C medium, D large, E medium. About 6 hours of Claude's working time: the six parts of W2-59 took about 7, test and CI runs included. The owner's check on staging sets the calendar |
| **Test-first** | Yes: each part's tests are committed before its code |
| **Mockup** | The private design canvas: page *Cash desk* (20 boards and a desk to try) and page *New counter*. Its people, prices and bills are made up. Where this plan and a board differ, the plan says so |

## The problem

- **The cash desk** still has the look from before the new counter, and the owner finds it too busy: a row of six figures, up to three panels above the queue, a table of six columns, and pop-ups with long lists of small round buttons.
- **The counter** shows what is selected in blue, which isn't the shop's colour. A returned item can't be taken off the bill, only changed. *Counter health* is a long list of technical lines.

## What the owner agreed (25 and 26 Dec, in chat)

One amount on the screen, not a table. **One list** of waiting bills, never split into *receive* and *pay out*. *Cash out* and *Receive payment* each on **one screen**. The complete bill can be seen at the desk. Fitters are paid from *Cash out*, with a number on its button. Orange for what is selected, on both screens. *Today's cash* without a list of bills. A bin on every returned item.

## What the cashier sees

### The screen

- **Left: the bills waiting**, a box per salesman with *To receive Rs 25,800* on it. In a box, the bills to receive come first, then refunds and voided bills, tagged and in orange with a minus. A bill waiting over 15 minutes shows its minutes in amber.
- **Right: the selected bill and one amount**, *To receive*, *To pay out* or *To give back*. Under it the cash received and the change, then one button. *View bill* `V` is at the top.
- **Bottom bar:** *Receive payment* `Alt+R`, *Cash out* `Alt+M` with the number of fitters who can be paid now, *Find bill* `Alt+P`, *Today's cash* `Alt+T`, and *Sell* `Alt+Q`. Messages show at its right, as on the counter.
- **Nothing waiting, no session, offline:** an icon and one line. *Open session* `Alt+O` is a button.

### What works differently

| Today | New |
|---|---|
| `E` opens a pop-up for the cash received | A box in its place on the screen. `Enter` receives, `Esc` puts the salesman's figure back |
| Only a scan finds a bill | Typing the last digits also filters the list. `Enter` **selects** the bill; a second `Enter` takes the cash, so a typed number never takes money by itself |
| A scanned bill that isn't in the queue asks in a pop-up | It shows on the right as *Not in the list yet* with its amount; `Enter` records it, `Esc` drops it |
| Voided bills with cash to give back have their own panel | They wait in the list, tagged *Voided*. `Enter` asks for a manager's PIN, as today |
| *Fitters to pay* is a panel | A list in *Cash out*: jobs, what waits for its bill, what was paid today, what can be paid now |
| The complete bill needs `Alt+Q`, then `Alt+P` | `V` on the selected bill, or `Alt+P` for any bill, with what the desk did with it: received when, on which number, the change, and the salesman's figure if it was changed |
| Six figures always on screen | *Today's cash* `Alt+T`: float, bills, customer payments, refunds, cash out and the drawer's total, then *Count and close*. `Alt+X` still goes straight to the count |
| A short or over drawer: everything on one long pop-up | First the reason and who confirms it (*Later* is one of the choices), then what stays in the drawer |

**Every key keeps its meaning.** `V`, `Alt+P` and `Alt+T` are new on this screen. *Lock* `Alt+L` is at the top, as on the counter.

### What the salesman sees on the counter

- **Orange instead of blue** for whatever is selected, and an orange strip at the left of the selected search item and bill line. In *On account*, the *This bill* part of the credit bar is dark grey: in orange it looks like the red part over the limit.
- **A bin on each returned item.** By key: `Tab` to the bill, the arrows, `Del`. When the last one goes, the return goes, and the new items stay as a normal sale. `Q` opens *Change* on that item.
- **Counter health** says first whether every bill has reached the server, then four checks (internet, last contact, this PC's clock, storage). The technical figures are small, under *For support*. *Try again* and *Send diagnostics* ask for the manager and the PIN in one step.

## How

| Choice | Why |
|---|---|
| **No rule of money changes.** `checkHandover`, `checkCollection`, `checkCashMovement`, `checkVoidCash`, `checkClose` and `expectedCash` stay as they are, and so do the documents, their contracts and the slips | The screen is new, the desk's books are not. Going back is one release, with the same data on the desk |
| **The colours** are two values, `--focus: #c24e1a` and `--select: #fef1e8`, in `apps/pos/src/styles.css`, over the shared theme | The back office uses the same theme and must not change. White on the orange is 4.8 : 1, and refunds on the selected row 4.5 : 1 |
| **`removeReturnLine(bill, line)`** in `packages/domain`, for an item or a refunded Labour Charge. The last one gives `removeReturn` | Rule 2: what a return may be lives in one place |
| **An approval stays when an item is deleted.** Only its *labour refund* part goes when no labour comes back any more. *Change* still asks again | Less comes back at the prices the manager saw. The server's check (`reviewReturn`) reads the prices from the final lines, so it finds nothing wrong |
| **The list is put together by one small function** in `apps/pos` (`desk/queue-list.ts`): `queueGroups`' answer, the voided bills, the order in a box, the digits, the minutes | `queueGroups` and its golden cases stay untouched. `VoidCashRow` gets the salesman and the bill's id, which the pulled queue already has |
| **The selected bill stays selected by its id** while the queue changes, and the scan box keeps the keys | As today; two tests guard it |
| **The bill view leaves `FindBillDialog`** as its own piece, and the printed copy leaves `CounterScreen`; the counter and the desk use both. On the desk there is no *Return* button | One bill sheet, one way of printing a copy. A return is made on the counter or the desk's selling screen |
| **What the desk did with a bill** is one more read in `db/desk.ts`, from its own handovers. A bill another desk took says only *Received* or *Paid out* | The desk pulls the status of the others, not their figures |
| **Fitters come from `deskState`**, which has jobs, waiting and paid today. One with nothing to pay now is grey and can't be picked | The same figures as today's panel |
| **A fitter who owes the shop** is a row in the same list: *Owes the shop Rs 300*. Picking it fills in what they owe, and the button says *Take in and print* | Not on a board. Today's *Pays back* must not get lost, and it needs no seventh choice |
| **`Cash out` and `Receive payment` keep one height** whatever is picked; the fitters' list scrolls | The boards change height from one choice to the next. The owner's rule of 24 Dec: a pop-up never changes size |
| **Not drawn, so built in the same style with today's words:** another cashier's open session; the tag of a bill corrected in the back office; a refund that waits for its bill; the offline line; no permission; nobody here who may approve; more payment methods than five; what the shop owes a supplier; a customer's last payment | No case that works today is lost |

## The parts

| Part | What |
|---|---|
| **A. The counter** | The two colours, the strip, the bin on returned items, *Counter health* |
| **B. The desk's screen** | List, amount, the cash box in place, digits, unknown and voided bills, the empty screens, the bottom bar |
| **C. Bills at the desk** | *View bill* and *Find bill*, with what the desk did |
| **D. Money in and out** | *Receive payment*, *Cash out* with the fitters, the opening float |
| **E. The day's end** | *Today's cash*, the count, the reason, what stays; the documents and the whole run |

*Today's cash* is built in part B, not E: the figures leave the screen there, and the cashier must still find them.

**How it reaches the shop:** part A has its own pull request into `staging`. Parts B to E collect on one branch, `w2-66-cash-desk`, each with its own pull request, because the desk isn't complete in between: the fitters leave the screen in B and come back in D. The line for `w2-59-counter` in `ci.yml` becomes this branch's. Then one pull request takes it to `staging`.

## Scope

- **In:** the five parts; their i18n texts (en); logical CSS (rule 10); both specs, each section in the part that changes it; D-174; the PRD's W9 and CSH-06, if the *Reference* box goes (question 3); both READMEs; the desk's and the counter's rows of the ERP Test Suite sheet.
- **Out:**
  - Taking all bills of a salesman at once, undoing a handover, a limit on the drawer (ideas 5 to 7: after go-live).
  - *Off* mode (CSH-09) and the back office's day reconciliation.
  - The slips, the setup screens and the staff list. They take the new colours only.

## Tests written first

- **Golden** (`packages/domain/golden/`): `removeReturnLine` on an item from a bill, one without a receipt, a refunded Labour Charge with and without its approval, the last line, and with new items on the bill.
- **Components** (`apps/pos`), by part:
  - **A:** `Del` and the bin take one item off and the refund follows; the last one leaves a normal sale that takes cash; a deleted item is unmarked when *Change* opens; no new PIN; *Counter health* in its three states; a wrong PIN still counts against that manager.
  - **B:** the order in a box; a salesman with only a voided bill has a box; digits then `Enter` never takes cash; a short amount is refused in the box; the picked bill stays when the queue changes; a scan while the cash box is open doesn't land in it; an unknown bill is recorded or dropped; another cashier's session.
  - **C:** the bill of this desk, of another counter, and offline; what the desk did with it; a copy is marked and logged.
  - **D:** each kind of cash out; the note where it is needed; more than the drawer asks once more; never more than a fitter can be paid; a pay back; a bank asked only when the method has several; paying ahead.
  - **E:** the five sums add up to the drawer; no total anywhere during the count; an exact count skips the reason; *Later*; the owner's own drawer (D-130); `Esc` goes back to the count with its numbers.
- **Database worker** (`desk.test.ts`): the salesman on a voided bill; what this desk did with a bill.
- **e2e:** `till.spec.ts` goes through the new screens with the same figures, and `pos-popups.spec.ts` measures the desk's pop-ups. At 1366 × 768 and 1366 × 690 nothing is cut and the page never scrolls. The desk gets its first look-pictures (`z-desk-look.spec.ts`: a flow of its own that runs last, so its new desk changes no other flow's device codes or figures); the counter's in `pos-look.spec.ts` are taken again.

Tests of rules that don't change (handover, collections, cash out, variance, posting, sync) keep their expected values. If one must change, the part stops and asks.

## Verify

1. For each part: `pnpm check` and `pnpm e2e` with their output, and pictures of every changed screen in the pull request.
2. `git diff` shows nothing changed in `packages/ui`, `apps/backoffice`, `apps/api`, `packages/db`, `packages/posting` or `packages/contracts`.
3. **On staging, by the owner, before the last pull request is merged:** one day at the desk. Open with a float; receive a bill, one with the cash changed, one by scan and one by its last digits; a refund; a voided bill; a customer's payment by cash and by bank; an expense, a supplier, a fitter, the safe; view a bill and print a copy; the same with the network unplugged; then count, once exact and once short. The slips and the day reconciliation match.
4. **On the shop's cash desk PC** (Windows 7, Chrome 109), with its scanner: the page fits and keeps up.
5. The cashier sees it before the day it goes live.

## Owner answers (2026-12-26): all three as recommended

1. **When does the cash desk go live?** Recommended: with the opening, if your check on staging is finished by **Tue 29 Dec**, so it is released by Wed 30 Dec after 20:00 (nothing is released on the 31st). Otherwise after the first full week of January has closed cleanly. All the shop's cash goes through this one screen, so it shouldn't open on it unchecked. Part A is small and can go out before the opening either way. The PRD's release plan allows only bug fixes from 19 Dec, so a yes here is an exception to it, as D-170 was for the counter; D-174 records it.
2. **What stays in the drawer at the close?** Today the box starts with everything that was counted; the board shows Rs 5,000. Recommended: it starts with **the float this session opened with**, and the cashier can change it.
3. **May two boxes go?** *Reference* in *Cash out* and *Note* in *Receive payment*. Both are optional today, and the boards leave them out. Recommended: yes; the slip's number goes in the note, which stays required for an expense, a supplier and a bank deposit.

## Risks

| Risk | Mitigation |
|---|---|
| Something that works at the desk today breaks on the one screen all cash goes through | No rule, document or posting changes; today's tests keep their figures; released whole, after the owner's check; one release brings today's desk back |
| The staff learn it days before the opening | Question 1 has a date. Every key keeps its meaning |
| The cashier misses a voided bill or a fitter without their panels | The voided bill waits in the list with a red tag; the number on *Cash out* shows the fitters |
| A typed number takes the wrong bill's cash | The first `Enter` only selects; the amount stands large on the right before the second |
| Orange already means a refund or a returned item | Refunds also have a tag and a minus; the selected row has the strip |
| `CounterScreen.tsx` changes in W2-64, W2-65 and here | Part A starts from `staging` after both |

## Different from the plan and the boards

- **Cash to and from the safe** doesn't say *and print* on its button (*Move to the safe*, *Take in*): it prints no slip today, and this plan changes no slip.
- **The reason of a short or over drawer** isn't chosen beforehand, as the board shows it: it stays something the cashier says. The *Note, if needed* box stays beside it, because *Other* needs one.
- **Counting again drops the manager's confirmation:** it was for the other count.
- **The count's rows** are a little lower than drawn, so that all ten fit the 690 px of a browser window.
- **The payment methods' buttons** are as wide as their words, not all the same: with six of them *Bank transfer* touched its edges.
- **The top bar** says *Cash desk* under the shop's name, as on the boards; the plan didn't mention it.
- **The desk's look-pictures** are a flow of their own (`z-desk-look.spec.ts`), not part of `pos-look.spec.ts`.

## Results (2026-12-26)

- Each part's tests were committed before its code and failed first.
- `pnpm check` on the finished desk: format, lint, types and build clean; 4,274 unit tests passed.
- `pnpm e2e` on the finished desk (local, Edge, in two groups side by side): counter and till 92 passed, 1 skipped (`pos-look.spec.ts`, whose pictures are CI's); back office 60 passed. The back-office group ran just before the last small change, the *Cash desk* line in the top bar.
- Part A by itself: counter and till 87 passed, 1 skipped; back office 60 passed.
- Every pop-up of the desk keeps its size and place at 1366 × 768 and 1366 × 690, whatever is chosen in it, and no words are cut. Compared with the boards, picture by picture.
- `git diff`: nothing changed in `packages/ui`, `apps/backoffice`, `apps/api`, `packages/db`, `packages/posting` or `packages/contracts`.

**Not done yet:** the owner's day at the desk on staging, the try on the shop's Windows 7 PC with its scanner, and showing it to the cashier. The look-pictures of the desk and the counter are taken from the pull requests' CI runs.

**Seen on the way, not changed:** in the counter's *Return* without a receipt, the line *lowest in 90 days Rs …* under an item is cut in its column.
