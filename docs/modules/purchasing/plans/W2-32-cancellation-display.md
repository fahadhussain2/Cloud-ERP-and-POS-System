# W2-32 Goods receipts: a cancellation reads as one, not as an empty receipt

| | |
|---|---|
| **Issue** | #285 |
| **Module** | purchasing (`apps/backoffice/src/purchasing/ReceiptScreen.tsx`, `apps/api/src/purchasing/routes.ts`, `packages/contracts/src/purchasing.ts`). **Not** `apps/pos` or `packages/ui` |
| **Status** | Accepted by the owner in chat (2026-12-07): the display below; one PR, this plan its first commit. Built |
| **Refs** | W2-31 (#282, D-143); PUR-01 |
| **Size** | half a day |

## The problem

The owner, 2026-12-07, testing W2-31 on staging: cancelling a receipt "also creates a new goods receipt with empty lines in it and then cancels it".

Cancellation as its own version (GR000005-1, no lines) is as designed (D-143): the original never changes (rule 3), and the stock card and supplier ledger link the rows that undo it to the cancellation. The books are right. The screens are what mislead:

1. The list shows the original as *Replaced by GR000005-1*, in grey, as if it were amended.
2. GR000005-1 opens as an empty receipt: an empty bill head, no lines, a total of 0, and *Posted · Due …*.
3. The cancellation's list row says only *Cancellation*, not of which receipt.

## Design (display only; no change to the books)

### The receipts list

- **An original that was cancelled:** a red *Cancelled* chip in place of *Replaced by …*, and under the number, in small muted text, the reason.
- **The cancellation:** *Cancellation of GR000005* (neutral).
- An amended original keeps *Replaced by GR000002-1*.
- API: each `DocumentRow` of a receipt gains `replaces` (the number of the version it replaces), `replacedByCancellation` and `cancelReason`.

### A cancellation's page (GR000005-1)

- **The header:** the number, a red *Cancellation* chip and *by Maria, 07-Dec-2026, 2:35 pm* in place of *Posted · Due …*.
- The note stays: *Cancels GR000005: the stock went out and the bill was reversed. Reason: …*
- **No bill head, no lines, no foot.** Instead one panel, *Taken out of stock*: the bill reversed (supplier, bill number, amount) and a table of what went out, item by item (code, item, quantity, value), from the view's `changes` (each item's pieces taken away, at the old line's own value), with the total.
- API: the receipt view gains `createdBy`, the name of who made this version (for a cancellation, who cancelled it).

### The cancelled original's page (GR000005)

- The header shows a red *Cancelled* chip in place of the green *Posted · Due …*; a replaced (amended) original shows a grey *Replaced*. The note under it is unchanged (*Cancelled by GR000005-1. Reason: …*).

## Tests (first)

- **Component** (`purchasing.test.tsx`):
  - The list: a cancelled original shows *Cancelled* and its reason, not *Replaced by*; the cancellation shows *Cancellation of GR000005*; an amended one still shows *Replaced by*.
  - A cancellation's page: the chip and who/when; the *Taken out of stock* table with each item's quantity and value and the total; no lines table, no bill total box.
  - A cancelled original's header says *Cancelled*, not *Posted*.
- **Integration** (`receipt-amendment.int.test.ts`): the list rows carry `replaces`, `replacedByCancellation` and `cancelReason`; the view carries `createdBy`.
- **e2e** (`purchasing.spec.ts`, the W2-31 flow): the cancellation's page shows *Taken out of stock* with HOSE001 5; the list says *Cancelled* on GR000003 and *Cancellation of GR000003* on GR000003-1.

## Risks

- None for the books: no posting, no migration. The returns list shares `DocumentList`; its rows have none of the new fields, so nothing changes there.

## As built (2026-12-07)

- As planned. The list's cancelled row shows the reason on its own small line (cut with "…" past one line; the whole reason on hover and on the page).
- *Taken out of stock* totals the value only: quantities of different items aren't added up.
- The unit test finds a list row by its number's link: jsdom joins the chip's text to the number without the space a browser puts there (the e2e test reads the rows as a browser does).

- **Later (W2-33, #287):** the list part above is replaced. The list shows each receipt once, as it stands now, and the list fields added here are gone.
