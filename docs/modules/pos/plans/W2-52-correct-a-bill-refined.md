# W2-52 Correct a bill and the bill page, refined

| | |
|---|---|
| **Issue** | none: the owner's review in chat (2026-12-17), after W2-50 reached staging |
| **Module** | back office only: `apps/backoffice/src/reports/BillScreen.tsx`, `CorrectBillScreen.tsx` (and `correction.ts` if the counts need it), `locales/en.json`. **Not** `apps/pos`, `packages/ui`, the API or `packages/domain` |
| **Status** | Accepted by the owner in chat (2026-12-17). One PR, this plan its first commit |
| **Refs** | W2-50 (D-159, the correction itself, unchanged); W2-16/W2-17 (how Create goods receipt shows problems); W2-45 (D-156, the back office's tables) |
| **Mockup** | the canvas, row 3 "After the build (17 Dec)": boards R1 (bill page) and R2 (Correct a bill) |
| **Size** | about a day |

## The problem

The owner, looking at W2-50 on staging: both pages say too much. Help lines repeat what the page shows, the Labour Charges card and the payment's Status column take room for little, and the reason "Correct the bill" can't be pressed sits under the button instead of at the box that has the problem.

Nothing about what a correction does changes: the same rules, the same request, the same books.

## Design

### 1. Bill details (R1)

- **"Correct this bill", greyed:** the reason no longer sits beside the button. It shows on hover and on keyboard focus, as a tooltip: *Can't be corrected* and the reason, e.g. *Its cash hasn't reached the cash desk yet. Void it at the counter and make it again.* A disabled button gets no hover, so the tooltip hangs on a focusable wrapper around it (the shared tooltip the back office's icon buttons already use).
- **Removed:** *Sold at the counter · 17-Dec-2026, 6:44 pm* above the bill (the date is on the bill) and *Read only: a finalized bill is never changed…* under it.

### 2. Correct a bill (R2)

**Top.** No help line under the title.

**Lines card.**
- *4 lines · 2 changed* moves to the card's top right. It counts the Labour Charges rows too, now that they are lines of the card.
- **Changed and new lines get a dot**, beside the line number: blue for changed, green for new. Hover or keyboard focus on the dot shows what it was: *Changed: Item was FNBL001 Fan belt Cultus 4PK-855; Quantity was 1; Rate was Rs 1,300*, or *New: Added in this correction*. The *bargained rate kept* note (customer changed) moves into the same tooltip. Gone: the *CHANGED*/*NEW* word under the item and every *Was …* line under a box. The row keeps its light tint.
- **Labour Charges join the table**, after the items and numbered on (4, 5…): the fitter dropdown across the item columns, the amount in the Amount column, the remove button at the end. A changed or new charge gets the same dot (*Fitter was …*, *Amount was …*). The separate Labour Charges card, its heading and its note (*A charge taken off after the fitter was paid…*) go.
- Under the table, side by side: **Add a line** (the item search, as today) and an **Add Labour Charges** button (only when the shop has fitters). The note *Prices follow the usual rules…* goes.

**Payment card.**
- Removed: the line *As the old bill was paid… New total · covered*, the **Status** column (its *Was*, *at the desk since*, *Removed* and problem words), and the green **Collect / Give back at the cash desk** panel.
- A removed payment stays struck through with Undo. The bank question (*Has Meezan 1 received it?*) and the Give back box stay as they are.

**Both tables look like Create goods receipt's:** the back office's table components, so a light fill on the heading row and every row line running to the card's border.

**Bottom bar.** *Old total Rs 6,800 · New total Rs 8,350 · Collect Rs 1,550*: no *At the cash desk* label. It reads *Give back Rs …* or *Nothing to settle* in the other cases, as today.

### 3. Problems, as on Create goods receipt (owner, 2026-12-17)

- No message under **Correct the bill**, and the button is always clickable (except while saving).
- A problem shows in red **under its own box**, once that box is left or the button is pressed. Today they show while typing, before the box is left.
- **Pressed with a problem:** nothing is sent, every problem shows, and the cursor goes to the first box with one.
- Problems with a box: quantity, rate, a charge's fitter and amount, a payment's amount, bank and reference, *What was wrong*, the note, the reference of a transfer give-back. The bank question and the Give back choice show theirs in red inside their own box.
- **Problems of the whole bill**, with no box, are a red toast: *Nothing is changed yet*, *The payments must add up to the new total*, *A bill needs a line or a charge*, *Only the owner gives back by transfer*.
- The server's refusals stay toasts, as today.

## Tests (first)

- **Bill page** (`BillScreen.test.tsx`): a greyed Correct this bill shows no reason as text; focusing it shows the reason in a tooltip; no *Sold at the counter* and no *Read only* line.
- **Correct a bill** (`CorrectBillScreen.test.tsx`):
  - no help line; the count at the card's top right includes Labour Charges;
  - a changed line has a dot whose tooltip names the old item, quantity and rate; a new line a dot saying it is new; no *Was* text under any box;
  - Labour Charges are rows of the Lines table, numbered after the items; there is no Labour Charges region;
  - the Payment table has no Status column; no cash-desk panel; the bar reads *Collect Rs …* with no *At the cash desk*;
  - with a problem the button is enabled; pressing it sends nothing, shows the problem under its box and puts the focus there; *Nothing is changed yet* and *The payments must add up* come as toasts;
  - a problem doesn't show while a box is being typed in, only once it is left.
  - The existing tests that read a blocker under the button are rewritten to press it first.
- **e2e** `z-correct-a-bill.spec.ts`: the whole flow still passes (it reads the bar's *Collect Rs*, kept).
- **Visual, before done:** both pages in the browser against R1 and R2, light and dark.

## Risks

- **Details only on hover.** The count at the top still says how many lines changed, and the dot opens on keyboard focus too.
- **Same behaviour as goods receipt, same code:** the page uses goods receipt's own `useShownProblems` (`purchasing/lineFields.tsx`, already shared by goods receipts and purchase returns). Goods receipt itself doesn't change.

## As built (2026-12-17)

- **Bill details:** the tooltip hangs on a focusable wrapper around the greyed button (the shared tooltip), titled *Can't be corrected*. The As printed / With cost switch is the only thing over the bill.
- **Lines table:** the back office's table components (`TableBox`, tinted heading, lines to the edge). Item rows, then Labour Charges rows numbered on; the fitter dropdown spans Item to Rate. The dot is a small button (blue `chart-2` for changed, green for new) with the shared tooltip; changed rows keep a light tint (blue, or green for new). *Add a line* stays the item search; *Add Labour Charges* shows when the shop has fitters.
- **Not kept:** the *Bargained, kept* note (a bargained line that keeps its price is unchanged, so it has no dot), and a changed payment's old amount (the owner wanted no dot in Payment).
- **Problems:** `useShownProblems` from goods receipt. Boxes show theirs once left; dropdowns (fitter, bank, *What was wrong*) and the bank questions, which have no box to leave, once Correct the bill is pressed. An unanswered question gets a red border and the cursor. The whole bill's problem (`whole`: nothing changed, payments don't add up, no line, transfer by a manager) is a toast.
- **The bar** names no figure for the desk while the payments don't add up (it isn't known yet); before, it read *Nothing* then. Found in the visual check.
- **`correction.ts`:** `Worked` gains `asks` (each question's problem by payment), `why` (reason or note) and `whole`; `DraftLabour` keeps `wasFitterId` for *Fitter was …*. `blocker` and the request are unchanged, so the server sees the same.
- **Strings:** the help, prices, labour note, payment help, Status words and cash-desk panel texts are gone; new: the dots' words, *Add Labour Charges*, *Nothing to settle*.
