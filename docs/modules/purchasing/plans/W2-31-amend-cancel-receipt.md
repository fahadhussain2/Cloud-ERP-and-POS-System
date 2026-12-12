# W2-31 Goods receipts: Amend and Cancel a posted receipt

| | |
|---|---|
| **Issue** | #282 |
| **Module** | purchasing (goods receipts), `packages/posting` (a new posting), `packages/domain` (the amendment's checks), `packages/db` (migration 0029), the purchasing API, the reports that read receipts, the back office's receipt screens. **Not** `apps/pos` or `packages/ui` |
| **Status** | Accepted (plan merged 2026-12-06, #283); built (see *As built*) |
| **Refs** | PUR-02, PUR-03; posting rules §1.5, §4.4, §5.1, §5.2; D-017 (average cost), D-057 (bill discount capitalized), D-105 (a posted mistake is corrected, never edited), D-108 (reversal), D-124 (stock sold before it arrived), W2-17 (*Reverse receipt* left for later), W2-18 (a supplier's bill is posted once); CLAUDE.md rules 1, 3, 4, 5; D-143 (proposed here) |
| **Depends on** | nothing |
| **Size** | about 2½–3 days |
| **Test-first** | Yes: golden postings (`packages/posting`), the amendment's checks (`packages/domain`), the API under RLS and the reports (integration), written and committed before the code |

## The problem

The owner, 2026-12-06: a receipt of 50 lines, posted with one wrong item and a wrong quantity. A posted receipt can't be edited (rule 3), and today the only fix is a purchase return of the wrong line plus a new receipt with a changed bill number (*INV-12-A*), because the same supplier's bill can be posted once (W2-18). A receipt posted by mistake (the same bill typed twice as *INV-12* and *INV12*, goods that never came) can't be undone at all: a return says the goods went back to the supplier, which they didn't.

Agreed in chat (2026-12-06): the standard **cancel and amend**, as accounting systems do it (ERPNext's *Cancel* and *Amend*, SAP's reversal of a receipt). The posted original never changes; a new version replaces it, and the books record only the difference.

## What the owner sees

### Amend receipt

1. On a posted receipt, **Amend** opens a copy as a draft: **GR000014-1**, with every line, the supplier, the bill number and date.
2. Change what was wrong (a line's item, quantity or cost, a line added or removed, the supplier, the bill number or date, the bill discount) and give a **reason**. The bill-total check applies as it does to any receipt. The draft can be saved and finished later; nothing has changed yet.
3. **Post** replaces GR000014 with GR000014-1 in one step:
   - stock and the books change **only by the difference** (below); the 49 correct lines don't move;
   - the supplier's account shows GR000014 reversed and GR000014-1 posted, each on its own due date;
   - GR000014 shows *Amended by GR000014-1* (a link), with who, when and the reason; GR000014-1 shows *Amends GR000014*.
4. **It can be amended again:** GR000014-1 → GR000014-2. Only the current version can be amended; a replaced one shows where it went.

Kept from the original, not changed by an amendment:

- **The date and the location.** To fix those: Cancel, then a new receipt (the bill number is free again). A location can also be fixed with a stock transfer.
- **A payment made with the receipt** (*Paid from* a bank, W1-16). The money really left the bank, so the payment stays as it was and now counts against the amended bill: if the bill went down, the supplier owes the difference back (an advance on the supplier's account); if it went up, the shop owes the difference.

### Cancel receipt

For a receipt that should never have been posted. **Cancel receipt**, with a reason and a confirmation, undoes it at once:

- the stock and the bill go as if the receipt never happened (a payment made with it stays, as above, and becomes an advance);
- the receipt shows *Cancelled*, with who, when and the reason;
- **its bill number is freed**, so the right receipt can be posted with it.

A purchase return is still the way to record goods that really went back to the supplier.

### Refused, with the reason at the button

- **The month is locked:** the receipt's date is on or before the lock date. Reopen the month (owner) first.
- **Returns were made from it** and an amendment would leave an item below what was returned; Cancel is refused when any return was made (amend it instead, keeping at least what was returned).
- **Not enough stock to take out** (owner answer 1): an amendment that takes pieces away, or a cancellation, when the receipt's location holds fewer of that item than are taken away. The message says how many are there (*only 6 left at Main; 9 can't be taken out*). In normal use this doesn't happen: pieces that never arrived can't be sold or moved, so the system still holds them. It happens when the stock was already corrected another way, most often by a stock count; then an adjustment adds them back first, and the amendment fixes the bill.
- **Already replaced:** someone amended or cancelled it a moment earlier, or a draft amendment is already open (it opens that draft instead; Cancel says to delete or post the draft first).

## Design

### Posting the difference (posting rules §5.1a, new; D-143)

Posting an amendment compares the new version with the one it replaces, item by item (the location is the receipt's own). The entry is dated the receipt's business date; the average moves in posting order, as for any document (D-017).

| What changed for an item | Stock | Books |
|---|---|---|
| Nothing (same pieces, same value) | nothing | nothing |
| **More pieces** | the extra pieces come in at the new line's cost, as a receipt (§5.1, with D-124 when stock is below 0) | Dr INVENTORY |
| **Fewer pieces** (or the item removed) | the pieces taken away go out at **the old line's own cost**, the average recomputed without them, as a void does in reverse (§4.4) | Cr INVENTORY |
| **A different cost** for the pieces that stay | a value-only movement (quantity 0): the pieces **still on hand** take the difference, so the average moves; the share for pieces **already sold** goes to cost of goods sold on the amendment's date (past sales never change, D-124's rule) | Dr/Cr INVENTORY, Dr/Cr COGS |
| The supplier, the bill total | — | the old bill reversed (`Dr AP_CONTROL`, the old supplier, its own due date), the new bill posted (`Cr AP_CONTROL`, the new supplier, its new due date) |
| A payment made with the receipt | — | untouched |

- A **cancellation** is a version with no lines: every item has fewer pieces (all of them), and the bill is reversed.
- **The 49 correct lines** match exactly, so they post nothing: their stock, value and average stay where they are.
- **Rounding:** values split half away from zero, and the parts always sum to the lines' values (rule 7). When a removal leaves none of an item, the average stays and any paisa left over goes to cost of goods sold, so the item's value is exactly 0.
- **Why the own cost, not the average** (as a purchase return does): the pieces never arrived at that cost, so taking them out at it leaves the books as they would have been had the receipt been right. A return is a real event at today's average; an amendment is not.
- **Last cost and supplier** (`item_costs`, owner answer 4): when the receipt is the item's latest, they follow the current version; an item removed goes back to its previous receipt's. The counter's floor follows the average as it does now (W1-14).
- **Balanced:** new bill − old bill = the change in Inventory + the change in COGS, in one entry. A rebuild replays it from the two versions and gets the same rows.

### Data (migration 0029)

- `goods_receipts` gains:
  - `replaces_id` (the version this one replaces; the same tenant, posted);
  - `version` (0 for the original, then 1, 2…);
  - `cancelled` (a cancellation: no lines, total 0);
  - `amend_reason`.
- **A receipt is replaced at most once:** a unique index on `(tenant_id, replaces_id)`, drafts included, so there is one draft amendment at a time and two people can't both post one. Post also takes the tenant-and-supplier lock receipts and returns already take (W2-18).
- The number is the original's with `-1`, `-2`… (`UNIQUE (tenant_id, number)` stays).
- A new posting source type, `receipt_amendment` (source = the new version); the stock movements and journal carry it.
- The posted-document guard (0017) is unchanged: a draft amendment is a draft, a posted one is never changed. Whether a receipt is replaced is read from the version that points to it, as *Reversed by* is for vouchers (D-108).
- `schema.ts` mirrors it; the pilot wipe and the rebuild know the new source.

### `packages/domain`

- **`receiptVersionChanges(old, new)`:** per item, the pieces and value before and after, and the kind of change (the table above). Pure, golden-tested; the posting and the screen's summary both use it.
- **`amendmentProblems`:** the version is current; the date isn't locked; each item keeps at least what was returned from any version; pieces taken away are on hand (answer 1); a reason is given (answer 3); and every check `checkReceipt` already makes. Empty lines are `use_cancel`.

### `packages/posting`

- **`postReceiptAmendment(previous, current, context, state)`** as in the table, with D-124 for incoming pieces; `load.ts`, `post.ts`, `rebuild.ts`, `wipe.ts` and the replay order learn the source.

### The API (`apps/api/src/purchasing/`)

- `POST /purchasing/receipts/:id/amend`: makes the draft copy (or returns the open one).
- The draft is saved and posted with the receipt's existing endpoints; Post computes the difference when `replaces_id` is set.
- `POST /purchasing/receipts/:id/cancel` `{ reason }`: makes and posts the cancellation.
- The receipt's view gains *replaces*, *replaced by* (number, cancelled or amended, who, when, reason) and the changes; the list gains the status.
- **The bill-number check** (W2-18) counts only current, not-cancelled versions, and a version never conflicts with its own chain.
- **A return from a receipt** offers the current version's lines; the limit per item is the current pieces less what was returned from every version.
- Permission `pur.receipt.amend` (answer 2), audited like every write.

### The reports and other readers

Reports built from the ledgers (stock movements, journal, party entries) are right by construction once they know the new source type; reports that list receipts as documents must count only the current version.

| Reader | Change |
|---|---|
| Stock and purchases (`statements.ts`), stock movement kinds (`stock-reports.ts`), cash flow | `receipt_amendment` counts as a purchase |
| Supplier ledger and statements (`reports/partners.ts`), stock card (`reports/stock.ts`, `inventory/routes.ts`) | the amendment's rows link to their version, named *GR000014-1 (amends GR000014)* |
| Purchases register (`reports/sales.ts`) | each version listed; a replaced or cancelled one marked and left out of the totals, so the register equals *Stock and purchases* |
| Item purchases (`reports/sales.ts`) | current versions only |
| Supplier payments by bank (`reports/partners.ts`) | unchanged: the payment stays with the original |
| Last received (`reports/stock.ts`) | the amendment's incoming pieces count |
| Receipts list and receipt page | the status (*Posted*, *Amended → GR000014-1*, *Cancelled*) and the links |
| Labels from a receipt | any version; the amended one prints all its lines |
| Lock date (`lock.ts`), activity log | the new version like any receipt |

### The screens (back office)

- **A posted receipt:** *Amend* and *Cancel receipt* in its actions (with the permission). A replaced one shows a banner with the link and the reason, and no actions.
- **The draft amendment:** the receipt screen as today, headed *Amending GR000014*, a required *Reason* field, and above Post a short summary of what changes (*2 lines change: AFLT001 5 → 0, AFLT002 0 → 3; supplier owes Rs 1,250 less*), from `receiptVersionChanges`.
- **Cancel receipt:** a dialog with the receipt's number, total and supplier, the reason, and what happens (*stock out, bill reversed; a payment made with it stays as an advance*).
- Words through i18n keys (rule 10), logical CSS.

## Owner answers (2026-12-06, in chat)

1. **Not enough stock to take out: refuse**, saying how many are at the location. Stock never shows a false negative. (Not chosen: allow it, with stock below 0 and flagged.)
2. **Who: the owner and the manager**, through a new permission `pur.receipt.amend` in their role templates (it rewrites a posted bill). The purchaser can post receipts but not amend or cancel them.
3. **A reason is required**, shown on the receipt and in the audit.
4. **The item's last cost and supplier follow the current version.**

## Tests (first)

- **Golden (`packages/posting`):** a 3-line receipt amended on one line (the other two post nothing); more pieces, fewer pieces (own cost, the average back where it was), a different cost with some pieces sold (the inventory and COGS shares); the supplier changed; a receipt paid by bank amended down (the payment untouched, an advance) and cancelled; a removal that leaves none (the paisa to COGS); incoming pieces while stock is below 0 (D-124); a second amendment against the first; every entry balanced (property test); the rebuild equals the live ledgers.
- **Golden (`packages/domain`):** `receiptVersionChanges` and `amendmentProblems` (replaced, locked, below returned, pieces gone, no reason, empty → `use_cancel`).
- **Integration (`apps/api`):** the draft copy, saved and posted; two Posts at once (one refused); the bill number free after a cancellation, and the chain never conflicting with itself; a return limited across versions; the register equal to *Stock and purchases* after an amendment and a cancellation; the supplier ledger; last cost; permissions; RLS.
- **Component:** the Amend and Cancel actions, the banner, the reason, the summary of changes.
- **e2e:** the owner amends a posted receipt's one wrong line and posts it; the stock of the other lines is unchanged; a receipt cancelled and its bill posted again.

## Verify

`pnpm check`, `pnpm test:integration`, `pnpm e2e`; `posting-check` (the rebuild) on a database with amendments and cancellations finds no difference. On staging: amend a receipt, cancel one, read the supplier ledger, the stock card and the purchases register.

## Risks

| Risk | Answer |
|---|---|
| A report counts a purchase twice | The table above; the register's totals are tested against *Stock and purchases* |
| The average jumps when pieces go out at their own cost while the item's other stock cost much less | The value left can't go below 0: such a removal goes at the average and the difference to purchase price variance, flagged |
| An amendment in an old open month moves today's average | As any late document does (posting order, D-017); the lock date protects closed months |
| A purchaser fixes a theft by amending a receipt | Owner and manager only (answer 2); the reason, the audit and both versions stay visible |

## Out of scope

- Amending a purchase return (a return is corrected by another return or a receipt).
- Changing a receipt's date or location in an amendment (Cancel and enter again; a transfer for the location).
- Printing labels only for the lines an amendment added.

## As built

- **Migration 0029:** `goods_receipts` gains `replaces_id` (unique per tenant: one version replaces another once), `version`, `cancelled` and `amend_reason`, with checks (an original is version 0; a cancellation is posted with a total of 0; a posted amendment has a reason). `postings.source_type` takes `receipt_amendment`. `pur.receipt.amend` is added to the roles made from the manager template; the owner has every permission.
- **`packages/domain`:** `receiptVersionChanges` (kept, removed, added and the cost change per item; old value − removed + cost change + added = new value, exactly) and `amendmentProblems` (in order: replaced, cancelled, date locked, reason required, use Cancel, has returns; then per item below returned and not on hand). Both are golden-tested (`receipt-version-changes.json`, `amendment-problems.json`).
- **`packages/posting`:** `postReceiptAmendment` (posting rules §5.1a), golden-tested with ten hand-worked cases (`post-receipt-amendment.json`), with property tests (balanced; the stock equals that of a receipt posted right the first time; the same version moves nothing). The rebuild replays it; `checkRebuild` finds no difference after an amendment, a second amendment and a cancellation.
- **API:** `POST /purchasing/receipts/:id/amend` (the draft copy, or the one already open), `POST /purchasing/receipts/:id/cancel` (`{ reason }`, posted at once, answering its number). A draft amendment is saved and posted through the usual `PUT` and `/post`; it keeps its date, location and no payment (`amend_keeps_date_and_location`). The receipt's view gives the version, *replaces*, *replaced by*, an open amendment and the changes; the list gives *replaced by* and *cancelled*. A replaced version has nothing left to return; the current one counts what was returned against every version. A replaced or cancelled receipt no longer holds its supplier's bill number.
- **Reports:** the purchase register lists every version with its state (current, replaced, cancellation, also in the CSV) and counts only the current ones, so its totals equal *Stock and purchases* (integration test). Stock reports count an amendment as purchases; the stock card, the stock ledger and the supplier ledger link it to the receipt.
- **Screens (back office only):** *Amend* and *Cancel receipt* on a posted, current receipt for the owner and managers; *Open the amendment* when one is open; a note on a replaced version (*Replaced by* / *Cancelled by*, with the reason) and on an amendment (*Amends*); on a draft amendment the heading *Amending GR…*, a required reason, the date, location and payment locked, and *What changes* (as last saved); the cancel dialog with the reason; the list and the register mark the versions no longer counted. No change to `apps/pos` or `packages/ui`.

**Differences from the plan, and what was corrected on the way:**

1. **A removal that leaves none of an item** is as planned: the item ends worth exactly 0 (its shortfall at the average when the item's stock is below 0, D-124), the average stays, and the difference from the pieces' own value goes to cost of goods sold. That difference is more than paisa when some of the item was sold at an average this receipt had raised: 10 at Rs 100 and this receipt's 10 at Rs 200 make Rs 150; 10 sold; cancelling takes Rs 1,500 out of Inventory and Rs 500 off cost of goods sold. The first golden file had the pieces go out at their own value (which would have left −Rs 500 on no stock); it was corrected, with a new case for this example, before the PR.
2. **The clamp** (a cost lowered by more than the stock is worth) puts the rest into purchase price variance, as planned, but raises no exception of its own: the difference is in the entry, and the receipt shows both versions.
3. **Both refusals for one item:** an amendment may be refused for an item both because it goes below what was returned and because the location no longer holds the pieces; both are listed, so the owner sees everything to fix at once.
4. **The payment stays on the original:** an amendment's `paid_from` is always empty; the bank payment made with the first version is never moved, so lowering the bill leaves an advance on the supplier's account.
5. **An item removed with no earlier receipt** keeps its last cost and supplier (there is nothing to go back to).
6. Two integration expectations, written before the code, were incomplete: cancelling (and amending down) after a stock count and a return also finds items the location no longer holds. The tests were corrected to the full list, which the golden cases already gave.

**Since W2-41 (D-151):** a posted version reads as a document, with *REPLACED* or *CANCELLED* stamped on a version no longer current, and a cancellation titled *CANCELLATION OF …* ([plan](W2-41-documents-and-staff-save.md)).
