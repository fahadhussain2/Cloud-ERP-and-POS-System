# W2-76 Find bill: periods, sorting, and nothing closes by itself

| | |
|---|---|
| **Module** | pos (`screens/FindBillDialog.tsx`, `popup/FullPopup.tsx`, `db/find-bill.ts`, `screens/CounterScreen.tsx`, `screens/ReturnDialog.tsx`, `styles.css`) and one small repair in `packages/ui` (`option-list.tsx`). The cash desk's Find bill is the same screen and gets the same list. **No change** to the server, to what the counters push and pull, or to their local database; `packages/posting` and the back office aren't touched |
| **Status** | **Accepted** (owner, in chat, 2027-01-01), with a corrected bill shown only on the day it was sold |
| **Refs** | POS-10, POS-12, POS-03; D-185 (new); keeps D-158 (Find bill, no PIN), D-159 (corrected bills), D-169 (the counter's look), D-174 (the cash desk); follows D-179 (sorting by the headings); CLAUDE.md rules 3, 6, 9, 10; POS spec §11, §13, §19, §21 |
| **Mockup** | [canvas, page *Find bill periods*](https://claude.ai/artifact/MJbgyGjNYUYBhWhdRuUkTA#page-findbill), boards 1 to 16 (1 Jan) |
| **Depends on** | W2-75, on staging and in production |
| **Size** | two parts, two pull requests, in this order: **A** Return and Print, **B** the list. About three hours of Claude's working time, test and CI runs included |
| **Test-first** | Yes: the tests are committed before the code. The two faults of part A are locked as bug fixes |

## The problem

1. **Find bill can only search.** It opens on today's bills. To see yesterday's you type its date, and a week or a month can't be seen at all.
2. **It stops at 200 bills without saying so.** A busy day can have more (278 on the busiest in the legacy data), and the count then says 200.
3. **It can't be sorted.**
4. **The rows are tall:** 10 bills on a 1366 × 768 screen.
5. **The bill number column is crowded** with *This* and *current version of C02-S000412*.
6. **Return closes Find bill.** After *Cancel* the cashier is back at the counter and has to find the bill again. With a bill open at the counter, Find bill closes only to say *Hold this bill first*.
7. **Print makes the screen flash:** the pop-up seems to close and open again.

## Part A: nothing closes by itself

### Return opens over Find bill

Find bill stays behind it, with its period, order, chosen bill and place in the list.

| What the cashier does | What happens |
|---|---|
| `Esc` or *Back to list* | Return closes. Find bill is as it was, and the same bill is chosen |
| The same, when Return was started from an opened bill | Back to that bill (*Back to bill*) |
| The same, when `F3` was pressed in the search box | The keys are back in the box with its text selected, so the next scan takes its place (as built, 1 Jan) |
| *Add to bill* | Both close: the return is on the bill at the counter, for the refund or an exchange |
| A manager's approval is needed | It opens over Return, as today. `Esc` goes back to the marks |
| A bill is already open at the counter | Return doesn't open. Find bill stays and its bar says *A return starts on an empty bill. Hold the open bill or finish it first.* |
| The bill is from today and its cash isn't at the desk yet | Today's question (*Void … instead?*) opens over Find bill. *Cancel* goes back to the list. *Void and reissue* closes Find bill and goes on as today |

`F3` from the counter itself doesn't change.

### Print: the screen doesn't move

**Cause, measured on 1 Jan in Edge with the counter's own styles:** while it prints, the counter hides everything but the bill with `display: none`. When the screen comes back, the browser sees the pop-up as new and plays its opening animation again. It happens after every print with a pop-up open, at the cash desk too.

**Repair:** hide the screen with `visibility: hidden` and take it out of the page with `position: fixed`. Measured the same way: no animation, and the same number of pages and the same file size as today for bills of 1, 7, 25 and 120 lines.

**As built (1 Jan):** with `content-visibility: hidden` as well. Without it a scrolled list went back to its top at each print (measured); with it the list keeps its place, and the pages are still the same.

Find bill then stays still, and its bar says *Copy of C02-S000412 printed*, as it already does.

**Chrome's own print window** isn't part of this. It shows only on a PC whose browser wasn't started with `--kiosk-printing` (spec §13).

## Part B: the list

### Periods

Six buttons beside a shorter search box: **Today · Yesterday · This week · This month · Last month · 90 days**. At the end of the row stand the number of bills and the dates they cover.

| Rule | Detail |
|---|---|
| **It opens on** | Today, newest first, every time |
| **The dates** | The back office's own (`periodOf` in `packages/domain`): a week starts on Monday, and a day ends at the shop's cut-off hour |
| **Keys** | `Alt+1` to `Alt+6` in the row above the letters, from the search box and from the list. Each button's tooltip shows its dates and key |
| **A name, code or phone** | Is looked for in the chosen period; with none chosen, in all 90 days, as today |
| **A bill number, a scanned bill or a date** | Is always looked for in all 90 days, whatever is chosen, and *90 days* lights up. **A scan never misses a bill because of a button** |
| **Choosing a period after that** | Takes the number or date out of the box. A name or phone stays |
| **All of it is listed** | The 200-bill limit goes. The count is the real one, and more rows load as the list is scrolled |

### Sorting, as Stock position does it (D-179)

- **A press on a heading** sorts, the next reverses, the third goes back to newest first. `← →` and `S` do the same in the list.
- **First order:** Date and time newest, Items and Total highest, Bill no., Customer and Paid by from A. Walk-ins come after the names, both ways. Equal bills stay newest first.
- **The whole period is sorted,** not only the rows on the screen.
- **The order stays** when the period or the search text changes. Stock position drops it there, because its `Enter` adds the first row to the bill; here it only opens a bill.
- A scanned number still opens its own bill, as since 30 Dec.

### The rows

- **One line a bill, 36 px high** instead of 52, with the same text size. The customer's code and phone stand beside the name; a long name is cut with …, never the code. 15 bills show at 1366 × 768 (10 today) and 13 at 1280 × 720 (9 today).
- **Bill no. holds only the number.** A green dot in front marks this counter's own bills, with *Made at this counter* in its tooltip and for screen readers.
- **A corrected bill** has a grey *Corrected* tag at the end of its row, where *Voided* and *Returned* stand, with *Replaces C02-S000412* in its tooltip. One tag a row, the first that is true: *Voided*, *Waiting* (cash desk only), *Returned* or *Part returned*, *Corrected*. The old number still finds it.
- **No heading over the tags,** and no key hints in the bar.

### When there is nothing to show

A grey icon, one bold line and one line of help, like the empty bill. No button, and `Enter` does nothing.

| When | It says | Help |
|---|---|---|
| No bills in the period | *No bills yet today* (or *No bills yesterday* …) | Pick another period above, or press F2 to search |
| The search finds nothing in the period | *No bill for "rehman" yesterday* | Pick a longer period above, or press F2 to search again |
| Nothing in 90 days | *No bill found for "C03-S009999"* | It may be older than 90 days, or made on a counter that's offline. Press F2 to search again |

The bar says only *Synced 4:20 pm*; its sentence about offline counters moves to that time's tooltip.

## How

| Choice | Why |
|---|---|
| **Return keeps Find bill mounted.** The counter's `return` state remembers that it came from Find bill, and Find bill is drawn while either is open. `onReturn` answers with why it can't start, or nothing | The list keeps its state by itself. Nothing is saved and put back |
| **One CSS rule is changed for Print,** in `apps/pos/src/styles.css` | The pop-ups, the bill, the desk slips and the pick list stay as they are |
| **The worker answers with the ids of the whole period in order, and the first 100 bills in full.** More are asked for by id, 100 at a time, as the list is scrolled or stepped through | The count is right, and a bill that arrives while someone scrolls doesn't move the others |
| **One question to the database for the period,** in place of a few for each bill | Measured on 12,721 made-up bills on this PC: a month of 4,371 bills takes **0.06 s**, and 0.6 s with today's way. The shop's older PCs are slower |
| **A corrected bill takes its day and time from the first version,** found through `replaces_id`. When that version is no longer on the counter, it keeps its own | The counter has both versions of the last 90 days already |
| **Sorting in the worker, with Stock position's comparison** (`search/sort.ts`) | One rule for text with numbers in it |
| **The shared list scrolls to the chosen row only when another row is chosen.** Today it also does when rows are added (`packages/ui/src/option-list.tsx`) | Loading more would throw the list back to the chosen bill. The back office's screen search uses it too, so its tests run as well |
| **Find bill gets a row height of its own** | `rowClass` is shared with Stock position, which keeps 52 px and its two lines |

**As built (1 Jan).** The rows cost more than the list: each asked whether anything had come back from its bill, which looked through every bill on the counter. That is asked once for the 100 now. Measured on 12,700 bills on this PC: all of them listed and sorted in about 0.1 s, and 100 rows in 0.03 s in place of 0.12 s. The heading that sorts is one component for Find bill and Stock position (`popup/SortHeading.tsx`), which looks and works as before. In the counter's narrowest window all six buttons are whole.

**Offline** everything works, from what the counter already has.

**Who may see it** doesn't change: anyone unlocked, without a PIN. They can already open any day of the 90 by typing its date. The screen adds up no sums.

## Tests written first

**Part A**
- **The two faults, each failing before the repair:** Return from Find bill and `Esc` leaves Find bill open on the same bill; after a print with a pop-up open no animation starts.
- **Counter:** every row of the Return table above, from the list and from an opened bill; one `Esc` closes one pop-up; the focus goes back to the list; typed marks survive an approval that is cancelled.
- **Print (e2e, real PDFs):** the bill, a desk slip and the pick list have the same pages and text as before, at 1, 7 and 25 lines. Only the bill is on the paper.

**Part B**
- **`db/find-bill.test.ts`, on real SQLite:** each period's first and last day, with the cut-off hour, a week over a month's end and January's *Last month*; each column both ways, walk-ins last, equal bills; 300 bills in a day all counted; rows asked for by id; a number, a scan and a date past the chosen period, a name inside it; this counter's unsynced bills in every period; a corrected bill once, on the right day; 12,700 bills within a time limit.
- **`FindBillDialog.test.tsx`:** the buttons, `Alt+1` to `Alt+6` from the box and the list, the headings and their keys, the order kept, the empty screens with `Enter`, more rows on scroll, `← →` on an opened bill past the 100th, the dot, each tag and which one wins. The fast-scan tests of 30 Dec stay as they are.
- **Cash desk:** the same list without *Return*, and *Waiting* before *Corrected*.
- **`option-list.test.tsx`:** added rows don't move the list; another chosen row does.
- **e2e:** yesterday, sort by total, return, `Esc`, print, on the real counter. No text is cut at 1366 × 768, 1366 × 690 and 1280 × 720.

## Verify

1. `pnpm check` and the whole `pnpm e2e`, with their output shown. The recorded pictures of Find bill, light and dark, are made again and each is looked at.
2. **Print on Chromium 109,** the version the Windows 7 counters run: no animation, and the same pages as in Edge. This needs a download, so I ask first.
3. **By the owner, on staging, from a shop PC:** the periods, one sort, a return with `Esc` and one added to the bill, and a print. On the slowest counter *Last month* should show within a second.

## Release

A goes to staging first, then B. They can go to production together, after step 3 and after 20:00. The shop goes live on 1 January, so neither is rushed: nothing here stops a sale, and today's Find bill keeps working until then.

## Scope

- **In:** the above; i18n texts (en); D-185; POS spec §11, §13, §19 and §21; the README of pos; the rows of the ERP Test Suite sheet.
- **Out:** choosing dates from a calendar (a day can be typed); filters by counter, salesman or payment; totals of a period (that is the back office's sales reports); bills older than 90 days; remembering the period or order for next time; Stock position's row height; the labels the back office prints, which hide the screen in the same way and weren't checked for the same flash.

## Risks

| Risk | Mitigation |
|---|---|
| A bill isn't found because the wrong period is on | Numbers, scans and dates ignore the period, and the empty screen names the period it looked in |
| The list is slow on an old PC | One question for the period and 100 rows at a time, a time limit in the tests, and the owner's check on the slowest counter |
| Another browser version prints more pages or an empty one | Real PDFs are compared before and after, and on Chromium 109. Going back is one CSS rule |
| A return is started twice, or on the wrong bill | Return reads the bill by its id, as today, and covers the list while it is open. The worker still checks every returned line when the bill is paid (spec §19) |
| A key reaches the screen behind | The same guard as the approvals use (`isCovered`), with a test for each key |

## The owner's answer

**On which day does a corrected bill show?** Example: sold yesterday, corrected by the owner today. The new version carries today's date, because the books take the difference today. **Answer (1 Jan): only on the day it was sold,** with the time of the sale. The books, the reports and the back office don't change.

## Decision

**D-185: Find bill has periods and sorting, and stays open behind a return.** Goes in the [decision log](../../../06-DECISION-LOG.md) with the first commit of the build.
