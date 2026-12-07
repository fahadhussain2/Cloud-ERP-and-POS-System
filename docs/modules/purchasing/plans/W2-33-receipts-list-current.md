# W2-33 Goods receipts list: one row per receipt, as it stands now

| | |
|---|---|
| **Issue** | #287 |
| **Module** | purchasing (`apps/api/src/purchasing/routes.ts`, `apps/backoffice/src/purchasing/ReceiptScreen.tsx`, `packages/contracts/src/purchasing.ts`). **Not** `apps/pos` or `packages/ui` |
| **Status** | Accepted by the owner in chat (2026-12-07): the list below; one PR, this plan its first commit. Built |
| **Refs** | W2-31 (#282, D-143); W2-32 (#285), whose list part this replaces; PUR-01 |
| **Size** | a couple of hours |

## The problem

The owner, 2026-12-07, on staging after W2-32: the receipts list shows every version, so one receipt amended and then cancelled takes three rows:

- GR000006, *Replaced by GR000006-1*;
- GR000006-1, *Cancelled*, with its reason;
- GR000006-2, *Cancellation of GR000006-1*.

It is cluttered and confusing, and the reason has no purpose in the Number column.

## Design: one row per receipt, as it stands now

| A receipt that was | The list shows |
|---|---|
| never changed | it, as today |
| amended | only its latest version (GR000006-1), with that version's amount |
| cancelled | its last real version, a red *Cancelled* chip and that version's amount; the cancellation (GR000006-2) isn't listed |

- **No reason in the list.** It stays on the receipt page, in the note at the top.
- A cancelled receipt stays listed, marked, so a search for its bill doesn't find nothing.
- A draft amendment is listed as a draft, as today.
- **Replaced versions and cancellations stay reachable:**
  - from the receipt page: its note links each version to the one before and after;
  - in the purchases register, which lists every version with its state;
  - in the stock card and the supplier ledger.
- **API:** `GET /purchasing/receipts` leaves out a version replaced by a posted amendment, and every cancellation. On a receipt row, `cancelled` now means *this receipt was cancelled*. The W2-32 fields `replacedBy`, `replaces`, `replacedByCancellation` and `cancelReason` are removed.
- No change to the books, the receipt page or the reports.

## Tests (first)

- **Component** (`purchasing.test.tsx`): a cancelled receipt shows *Cancelled* and no reason; a current receipt shows no chip.
- **Integration** (`receipt-amendment.int.test.ts`):
  - the list leaves out a replaced version and a cancellation;
  - it lists the latest version of an amended receipt;
  - it lists the cancelled receipt with `cancelled: true`.
- **e2e** (`purchasing.spec.ts`, the W2-31 flow):
  - GR000002 isn't listed, and GR000002-1 is;
  - GR000003 is listed as *Cancelled*, and GR000003-1 isn't listed.

## Risks

- A replaced version can't be opened from the list any more; it is one click from the current version's note. The purchases register still lists every version.

## As built (2026-12-07)

- As planned. The list query joins each receipt to the version posted to replace it, if any. It keeps a row when the row isn't itself a cancellation and either nothing replaced it or a cancellation did; `cancelled` comes from that cancellation.
- The list's *Replaced by* and *Cancellation of* texts are removed from `en.json`. The W2-32 plan notes that its list part was replaced.
