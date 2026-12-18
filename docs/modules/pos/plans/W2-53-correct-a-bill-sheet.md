# W2-53 Correct a bill as one sheet, with discounts

| | |
|---|---|
| **Issue** | none: the owner's review in chat (2026-12-18 and 19), after W2-52 reached staging |
| **Module** | back office: `apps/backoffice/src/reports/CorrectBillScreen.tsx`, `correction.ts`, `locales/en.json`; the correction route in `apps/api/src/sales/routes.ts` (four read-only facts, and the bill discount's checks) with its view in `packages/contracts/src/sale-correction.ts`. **Not** `apps/pos`, `packages/ui`, `packages/domain`, `packages/posting` or the database |
| **Status** | Accepted by the owner in chat (2026-12-19). One PR, this plan its first commit |
| **Refs** | W2-50 (D-159, the correction itself); W2-52 (the page as built); W2-16/W2-45 (Create goods receipt's lines and buttons); POS spec §10 (prices, discounts, approvals), D-056 (whole rupees); D-163 (new) |
| **Mockup** | the canvas, row 3: board **R3 A2** (chosen 2026-12-19). R3 A, A1 and B are the options not taken |
| **Size** | about 2 days |

## The problem

The owner, on the page as built: it reads as four cards (Customer, Lines, Payment, Why) and doesn't look like a professional document. Two more things:

- **Add a line** is a search box under the table, not a button, and the buttons under the tables are bigger than Create goods receipt's.
- **Discounts can't be changed.** A line's discount can only be made by lowering its rate, and nothing on the page calls it a discount. The bill discount isn't shown at all: the page sends the old one back unchanged.

What a correction does (D-159: a new version, the books, the stock and the cash desk taking only the difference) doesn't change.

## Design (R3 A2)

### 1. The page

- **White, not grey:** this page's content area is white. The side menu and the top bar don't change. Other pages stay grey.
- **One sheet, no cards:** the whole correction sits on one white sheet with a thin outline and a small corner, like the bill on the bill page. Inside it, from top to bottom: the fields, **LINES**, then **PAYMENT** beside the totals. A section is a small upper-case label with a table under it, not a card with a heading.
- **The tables keep the back office's look:** grey heading band (owner: keep it grey), row lines, the changed rows' light tint and the blue/green dots with their tooltips (W2-52). The boxes inside the tables have a faint fill. Their outline shows on hover and on focus, so the table reads as a sheet, not a stack of boxes.

### 2. The top

- **Heading:** *← Bill C02-S000412*, then *Correct C02-S000412* with the *Becomes C02-S000412-1* chip, as today.
- **The bill as sold, in one line under it**, each fact with a small grey icon and a thin divider between them:
  - when it was first sold (*16 Dec 2026, 5:12 pm*, the shop's date format, D-141);
  - the counter (*Counter C02*);
  - the price list (*Retail price*);
  - the salesman (*Asif Khan*).
  
  The icons are decoration. Each fact still says what it is to a screen reader (*Sold*, *Salesman*).
- **No old total at the top:** it stays in the bottom bar.
- **The fields in one row**, at the top of the sheet: **Customer**, **What was wrong**, **Note (optional)**. The *Customer* and *Why* cards go.

The view doesn't carry these facts yet. `SaleCorrectionView.bill` gains four read-only fields: `soldAt` (the first version's time on the device), `counter` (the device's code), `tierName` and `salesman` (the seller's name). They're read in the same query as the bill: no new table and no new route.

### 3. Lines

- **Columns:** #, Item, Quantity, Rate, **Disc**, Amount, remove. Labour Charges stay rows of the same table, after the items (W2-52). Their Quantity, Rate and Disc cells show *—*.
- **Disc** is the rupees the line is sold below its list price: `qty × list price − amount`. The list price is the one the line was sold against (as on the printed bill); a new line's is the item's price in the bill's price list now. It's empty at list price or above (never negative), and *—* for an item with no list price.
  - **Typing a discount sets the rate:** rate = list price − discount ÷ quantity. Typing a rate updates the discount. Changing the quantity keeps the rate, and the discount follows it.
  - **Whole rupees (D-056):** a discount must give a whole-rupee rate. Rs 150 on 3 pieces works; Rs 100 shows *Must split evenly over the quantity* under the box.
  - A discount can't be more than the line (*More than the line's amount*).
  - A line whose discount changed says so in its dot's tooltip: *Discount was Rs …* (as *Rate was Rs …* does).
- **The count** *5 lines · 3 changed* stays at the top right of LINES.

### 4. The buttons under the tables

- **Add a line**, **Add labour charges** and **Add a payment** are the small outlined buttons of Create goods receipt (`Button size="sm" variant="outline"`, 32 px, with the + icon). *Add labour charges* is in lower case, as the owner wrote it; today's page says *Add Labour Charges*.
- **Add a line** is a button, not a search box. It adds an empty line at the end of the items (before Labour Charges), marked as new, with the cursor in its item box (*Search by code or name*), as on goods receipt.
- **A line not filled in yet** (no item, nothing typed) isn't checked, counted, totalled or sent, as on goods receipt. Its bin removes it.
- No hint next to the buttons.

### 5. Payment and the totals

- **PAYMENT** on the left: the same table and rules as today (method, bank, reference, amount; the bank question and Give back box unchanged).
- **The totals** on the right, like the foot of a bill:
  - *Items* (the lines' amounts);
  - *Labour charges* (when there are any);
  - **Bill discount**: a box you can type in, whole rupees, prefilled with the bill's discount;
  - *Rounding* (only when it isn't zero, as on the counter);
  - **New total**, large;
  - *✓ Payments add up to the new total* in green when they do.
- **The bill discount is checked as a line's price is on this page** (W2-50: the counter's approvals become the signed-in person's own permissions):
  - never more than the lines (*More than the lines*), shown under its box;
  - a discount whose share takes a line below its floor (POS spec §10: the discount is split over the lines by largest remainder) needs `pos.price.below_floor`, as a price below the floor does. The bill's discount as it was isn't judged again, as an unchanged price isn't.
  - **No discount-limit check**, as for prices on this page today: W2-50 checks only the floor (owner and manager correct bills).
- **The bottom bar** is unchanged: Cancel · Old total · New total · Collect / Give back · Correct the bill.

### 6. What reaches the server

The request is the same shape as today (`lines[].unitPrice`, `billDiscount`). The Disc column only sets `unitPrice`, which the server already checks against the floor. The bill discount box sets `billDiscount` instead of copying the old one.

**What the server doesn't check yet**, and this plan adds to the correction route (no change to `packages/domain`: it uses the domain's own split of the discount, `billAmounts`):
- a bill discount above the lines is refused (`discount_too_large`); today only a negative total is;
- a changed bill discount whose share takes a line below its floor needs `pos.price.below_floor`.

Posting already takes the difference: a changed bill discount moves `SALES_DISCOUNT` (`packages/posting/src/sale-correction.ts`). No change to posting or the database.

## Tests (first)

- **`correction.test.ts`** (the page's sums, pure):
  - a line's discount from its rate and list price; empty at or above list; none without a list price;
  - a typed discount sets the rate; one that doesn't split into whole rupees, or is more than the line, is a problem;
  - changing the quantity keeps the rate;
  - an empty line is left out of the count, the totals and the request;
  - the bill discount is in the request and the new total; more than the lines is a problem.
- **`CorrectBillScreen.test.tsx`:**
  - no *Customer*, *Lines*, *Payment* or *Why* card; one sheet with the fields first;
  - the facts line shows the sale's date and time, counter, price list and salesman; no old total at the top;
  - **Add a line** is a button that adds an empty line and puts the cursor in its item box; the three add buttons are small;
  - typing a Disc changes the Rate and the Amount; the dot's tooltip says *Discount was …*;
  - typing a bill discount changes the New total and the bar; too large shows under its box when Correct the bill is pressed.
- **API** (`sale-correction.int.test.ts`):
  - the view carries `soldAt`, `counter`, `tierName` and `salesman`;
  - **a correction that changes the bill discount** is accepted and moves `SALES_DISCOUNT` by the difference (no test sends a non-zero one today);
  - a bill discount above the lines is refused (`discount_too_large`);
  - one whose share takes a line below its floor is refused for someone without `pos.price.below_floor`, and accepted for the owner;
  - the old bill discount sent back unchanged is never judged again.
- **e2e** `z-correct-a-bill.spec.ts`: the flow uses the new **Add a line** button (then the item box in the row) and still passes.
- **Visual, before done:** the page in the browser against R3 A2, light and dark, and at a narrow window (the facts line and the totals wrap).

## Risks

- **Boxes with no outline at rest.** The faint fill, the outline on hover and the orange ring on focus keep them findable. This is on this page only, so goods receipt doesn't change.
- **A discount that doesn't split evenly** is refused, not rounded, so the bill never charges a price that wasn't typed.
- **The bill discount and permissions:** the server decides, with the domain's split of the discount, and the page shows its refusal in a toast, as with a price below the floor today. The page also checks *More than the lines* itself, so that one shows under the box.
- **No discount limit on this page**, for prices or the bill discount, as W2-50 built it. If the owner wants a manager held to a limit here, that's a follow-up.

## Decision

D-163 (with this plan): Correct a bill shows and changes discounts. A Disc column per line (the rupees below the list price, which sets the rate) and the bill discount in the totals. The page is one sheet.

## As built

- **White page:** the back office already paints every page's content area white (the shell is `bg-surface`). The grey was only the mockup canvas's background, so no page changed colour, and other pages are untouched.
- **The sheet** is a `section` (region *Corrected bill*) with a thin outline, a 2 px corner and the panel shadow. Inside it: Customer, What was wrong and Note in one row (1 : 1 : 2), *LINES*, then *PAYMENT* beside the totals. The layout follows the sheet's own width (container queries), not the window's: the three fields share a row once the sheet is 36 rem wide, and the payment sits beside the totals from 60 rem (about a 1440 px screen), otherwise the totals go under it. The lines table fits a 1024 px laptop without scrolling sideways; narrower, it scrolls. The Customer box keeps a visible *Customer* label (the card's heading was its label before). *Make it walk-in* is now a small ghost button under the customer box, beside "was …".
- **The facts line** sits under the heading as a list (*The bill as sold*), each fact with a lucide icon (calendar-clock, monitor, tag, user). A bill from no counter leaves the counter out.
- **Lines:** the table has a Disc column. A labour row has a small *LABOUR* tag before its fitter in the Item column (as on R3 A2) and — in Quantity, Rate and Disc. Boxes in the sheet's tables have a faint fill and no outline at rest. The outline shows on hover and focus, and a box with a problem keeps its red one. An empty line from *Add a line* shows the green *new* dot but is not counted in "n lines · m changed".
- **Disc:** typing it sets the rate (list − disc ÷ qty). Typing the rate or the quantity goes back to the worked-out discount. A new customer's price list becomes each line's list price, so its discount is measured from the new list. Problems: *Enter the discount in rupees*, *Must split evenly over the quantity*, *More than the line's amount*, and *Pick an item, or remove the line* for a line with something typed but no item.
- **Bill discount:** whole rupees (an unchanged one is taken as it was), never more than the lines (*More than the lines*). The *Rounding* row isn't drawn: a correction's total has no rounding (lines − bill discount + Labour Charges), so it would always be 0.
- **The cursor order** follows the page: pressed with no reason, *What was wrong* (now above the lines) takes the cursor first. The B3 screen test now picks a reason before pressing, so it still checks the bank question's focus.
- **Server:** the view gains `soldAt` (the first version's counter time), `counter` (the device code), `tierName` and `salesman` from the bill's own query. The route refuses `discount_too_large` above the lines. A changed bill discount whose share takes a line below its floor needs `pos.price.below_floor` (the domain's `pendingApprovals`, bill target).
