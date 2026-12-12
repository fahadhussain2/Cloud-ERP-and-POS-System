# W2-34 Purchase returns: Amend and Cancel a posted return

| | |
|---|---|
| **Issue** | #289 |
| **Module** | purchasing (purchase returns), `packages/posting` (a new posting), `packages/domain` (the amendment's checks), `packages/db` (migration 0030), the purchasing API, the reports that read returns, the back office's return screens. **Not** `apps/pos` or `packages/ui` |
| **Status** | Accepted: plan PR #290 merged (2026-12-07) with the owner's answers. Built |
| **Refs** | PUR-03; posting rules §5.1, §5.1a, §5.2, §5.2a; D-017 (average cost), D-105 (a posted mistake is corrected, never edited), D-124 (stock sold before it arrived), D-143 (receipts amended or cancelled, W2-31, whose *Out of scope* this takes up), W2-33 (one list row per document); CLAUDE.md rules 1, 3, 4, 5; D-144 |
| **Depends on** | nothing (W2-31 to W2-33 are merged) |
| **Size** | about 2 days: most of it reuses what W2-31 built |
| **Test-first** | Yes: golden postings (`packages/posting`), the amendment's checks (`packages/domain`), the API under RLS and the reports (integration), written and committed before the code |

## The problem

The owner, 2026-12-07: a purchase return posted with a mistake (a wrong quantity, a wrong item, a wrong cost back) or posted by mistake can't be fixed. A posted return can't be edited (rule 3), and:

- **undoing a wrong return** takes a fake goods receipt to bring the pieces back: a made-up bill number, and a purchase on the supplier's statement that never happened;
- **a wrong return blocks fixing its receipt:** an amended receipt can't keep fewer pieces than were returned from it, and a receipt with any return can't be cancelled (W2-31).

Agreed in chat (2026-12-07): the same **cancel and amend** as goods receipts (D-143). The posted return never changes; a new version replaces it, and the books take only the difference.

## What the owner sees

### Amend return

1. On a posted return, **Amend** opens a copy as a draft: **PR000007-1**, with every line, the supplier, the receipt it came from, the reason and the note.
2. Change what was wrong (a line's item, quantity or cost back, a line added or removed, the reason or the note) and give a **reason for the amendment**. The draft can be saved and finished later; nothing has changed yet.
3. **Post** replaces PR000007 with PR000007-1 in one step:
   - stock and the books change **only by the difference** (below); the correct lines don't move;
   - the supplier's account shows PR000007's debit note reversed and PR000007-1's posted;
   - PR000007 shows *Replaced by PR000007-1*, with the reason; PR000007-1 shows *Amends PR000007*.
4. **It can be amended again:** PR000007-1 → PR000007-2. Only the current version can be amended.

Kept from the original, not changed by an amendment:

- **The date, the location and the receipt it came from.** To fix those: Cancel, then a new return.
- **The supplier** when the return came from a receipt (it is the receipt's supplier). A return made without a receipt can change its supplier.

### Cancel return

For a return that should never have been posted. **Cancel return**, with a reason and a confirmation, undoes it at once:

- the pieces come back into stock and the debit note is reversed, as if the return never happened;
- the return shows *Cancelled*, with who, when and the reason;
- the pieces count as returnable from the receipt again, so the receipt can be amended or cancelled.

### Refused, with the reason at the button

- **The month is locked:** the return's date is on or before the lock date.
- **Returning more than the receipt line has left:** the check every return already makes (`more_than_received`), counted across every version of the receipt and of the other returns, not this return's own versions.
- **Already replaced:** someone amended or cancelled it a moment earlier, or a draft amendment is already open (Amend opens that draft; Cancel says to delete or post it first).
- **No reason** for the amendment or the cancellation (answer 3).
- **Every line removed:** cancel the return instead.

## Design

### Posting the difference (posting rules §5.2a, new; D-144)

Posting an amendment compares the new version with the one it replaces, item by item, at the return's location. The entry is dated the return's business date; the average moves in posting order (D-017).

| What changed for an item | Stock | Books |
|---|---|---|
| Nothing (same pieces, same cost back) | nothing | nothing |
| **Fewer pieces returned** (or the item removed) | the pieces come **back in at the cost they went out at**: the old return's own movement cost for that item, as a receipt does (§5.1, with D-124 when stock is below 0) | Dr INVENTORY |
| **More pieces returned** | the extra pieces go out at the current average, as a return does (§5.2); the average doesn't change | Cr INVENTORY |
| **A different cost back** | — | the supplier's side only (below) |
| The debit note | — | the old one reversed (`Cr AP_CONTROL`, the old supplier), the new one posted (`Dr AP_CONTROL`, the new supplier) |
| What is left over | — | `PURCHASE_PRICE_VARIANCE`, as a return's difference already goes (§5.2) |

- **A cancellation** is a version with no lines: every piece comes back at the cost it went out at, the debit note is reversed and so is the variance. Its entry is the original's entry turned around, exactly.
- **Unchanged lines** post nothing, so their stock and average don't move.
- **Why back at the old cost, not today's average:** the pieces went out at that cost; bringing them back at it leaves the books as they would have been had the return been right. It is the rule W2-31 uses for pieces taken away from a receipt.
- **Rounding:** when only some of an item's pieces come back, their value is the old value split half away from zero, and the parts sum to the old value (rule 7). When none of the item's returned pieces are left on the return, all of the old value comes back.
- **Balanced:** the change in the debit note = the change in Inventory + the change in variance, in one entry. A rebuild replays it from the two versions and gets the same rows.

### What a return amendment touches beyond its own books

- **Receipts (W2-31):**
  - what was returned from a receipt counts only current returns, not replaced or cancelled versions;
  - *Cancel receipt* is refused only while a current return exists;
  - so a wrong return no longer blocks fixing its receipt: cancel or amend the return first.
- **A receipt amended after the return:** the draft copy of the return links to the receipt's **current** version. Each line moves to that version's line of the same item, so the limit is counted the way W2-31 counts it.

### Data (migration 0030)

- `purchase_returns` gains:
  - `replaces_id` (the version this one replaces; same tenant, posted);
  - `version` (0 for the original, then 1, 2…);
  - `cancelled` (a cancellation: no lines, total 0);
  - `amend_reason`.
- **Checks, as 0029 has them for receipts:**
  - a return is replaced at most once, by a unique index on `(tenant_id, replaces_id)`, drafts included;
  - an original is version 0;
  - a cancellation is posted with a total of 0;
  - a posted amendment has a reason.
- The number is the original's with `-1`, `-2`… (`UNIQUE (tenant_id, number)` stays).
- **Source type and permission:**
  - a new posting source type, `return_amendment` (source = the new version);
  - `pur.return.amend` (answer 1) is added to the roles made from the manager template, as 0029 does for `pur.receipt.amend`; the owner has every permission.
- **Unchanged:**
  - the posted-document guard (0017): a draft amendment is a draft, and a posted one is never changed;
  - `schema.ts` mirrors the new columns, and the pilot wipe and the rebuild know the new source.

### `packages/domain`

- **What changes, item by item:** `receiptVersionChanges` is reused, with the pieces and the amount owed per item before and after. The screen's summary and the API's checks use it.
- **`returnAmendmentProblems`:** in order:
  - replaced, cancelled, date locked, reason required, use Cancel;
  - then the checks `checkReturn` already makes, `more_than_received` among them.

Golden-tested.

### `packages/posting`

- **`postReturnAmendment(previous, current, context, state)`:**
  - follows the table above, reading the previous version's stock movements for the cost the pieces went out at;
  - applies D-124 to pieces that come back while stock is below 0.
- `load.ts`, `post.ts`, `rebuild.ts`, `wipe.ts` and the replay order learn the source.

### The API (`apps/api/src/purchasing/`)

- `POST /purchasing/returns/:id/amend` makes the draft copy, or returns the one already open.
- `POST /purchasing/returns/:id/cancel` `{ reason }` makes and posts the cancellation, and answers its number.
- A draft amendment is saved and posted through the return's usual `PUT` and `/post`. Post computes the difference when `replaces_id` is set, under the lock returns already take.
- **The return's view** gains the version, *replaces*, *replaced by* (number, cancelled or amended, who, when, reason), an open amendment, *created by* and the changes.
- **The returns list** shows each return once, as it stands now (W2-33): the latest version, a cancelled one marked *Cancelled*, and no cancellations or replaced versions.
- **`returnable` and `returnedOf`** (what a receipt line has left) count only current, not-cancelled return versions.
- **Permission:** `pur.return.amend` for amend and cancel; every write is audited.

### The reports and other readers

| Reader | Change |
|---|---|
| Stock and purchases (`statements.ts`), stock movement kinds (`stock-reports.ts`), the partner report's buckets (`partner-reports.ts`) | `return_amendment` counts as a purchase return |
| Supplier ledger (`purchasing/routes.ts`, `reports/partners.ts`) | the amendment's rows link to their version; the old debit note's reversal before the new one, as for receipts |
| Stock card and stock ledger (`reports/stock.ts`, `inventory/routes.ts`) | the amendment's rows link to their version |
| Purchases register (`reports/sales.ts`) | each return version listed with its state, also in the CSV; only current ones in the totals |
| Item purchases (`reports/sales.ts`) | current return versions only |
| Lock date (`lock.ts`), drafts before the lock date, activity log | the new version like any return |

### The screens (back office)

- **A posted, current return:** *Amend* and *Cancel return* in its actions (with `pur.return.amend`), or *Open the amendment* when one is open.
- **A replaced or cancelled return:** a note with the link and the reason, and a *Replaced* or *Cancelled* chip in place of *Posted*.
- **A cancellation:** reads as one (as W2-32 does for receipts): who and when, and a *Brought back into stock* panel listing what came back and the debit note reversed, in place of an empty return.
- **The draft amendment:** the return screen headed *Amending PR000007*, with:
  - a required *Reason* field;
  - the date, location and receipt locked;
  - *What changes* (as last saved).
- **Cancel return:** a dialog with the return's number, total and supplier, the reason, and what happens (*the pieces come back into stock; the debit note is reversed*).
- Words through i18n keys (rule 10), logical CSS.

## Owner answers (2026-12-07, in chat)

1. **Who: the owner and the manager**, through a new permission `pur.return.amend` in their role templates. Whoever posts returns today can't amend or cancel one unless they have it. (Not chosen: anyone who can post returns.)
2. **A debit note the supplier already settled: allow** the amendment or cancellation. The supplier's account then shows the shop owing the difference again, which is the truth. The system can't tell a settled debit note from an open one anyway, since payments aren't matched to bills. (Not chosen: refuse.)
3. **A reason is required**, shown on the return and in the audit.
4. **Returning more pieces than the location holds: as a normal return.** It posts, flagged as stock below 0. A return of goods that really went back is a real event; a receipt's removal of stock that isn't there (W2-31, answer 1) is not. (Not chosen: refuse.)
   **Reversed 2026-12-07 (D-145):** the owner tested it (15 in stock, 15 returned, amended to 20: -5) and chose to refuse, for new returns and amendments alike.

## Tests (first)

- **Golden (`packages/posting`):**
  - a 3-line return amended on one line (the other two post nothing);
  - fewer pieces (back in at the old cost, with the average where it would have been);
  - more pieces (out at the current average);
  - a different cost back (supplier and variance only);
  - the supplier changed on a return without a receipt;
  - a cancellation (the original's entry turned around);
  - pieces coming back while stock is below 0 (D-124);
  - a second amendment against the first;
  - every entry balanced (property test), and the rebuild equal to the live ledgers.
- **Golden (`packages/domain`):** `returnAmendmentProblems`: replaced, locked, no reason, empty → `use_cancel`, more than the receipt line has left across versions.
- **Integration (`apps/api`):**
  - the draft copy, saved and posted, and two Posts at once (one refused);
  - a receipt whose only return is cancelled can then be cancelled;
  - a receipt amended after its return, then the return amended (the lines follow the current version);
  - what a receipt line has left after a return is amended down;
  - the register's totals, the supplier ledger, permissions, RLS;
  - the rebuild after an amendment and a cancellation.
- **Component:** the Amend and Cancel actions, the notes, the reason, the summary of changes, the cancellation's page, the list.
- **e2e:** the owner amends one wrong line of a posted return (the other line's stock unchanged); cancels a return, then cancels its receipt.

## Verify

`pnpm check`, `pnpm test:integration`, `pnpm e2e`; `posting-check` (the rebuild) on a database with return amendments and cancellations finds no difference. On staging: amend a return, cancel one, read the supplier ledger, the stock card and the purchases register.

## Risks

| Risk | Answer |
|---|---|
| A report counts a return twice | The table above; the register's totals are tested |
| Bringing pieces back at the old cost moves today's average | As any late document does (posting order, D-017); the lock date protects closed months |
| A wrong return used to hide a theft (amended down later) | Owner and manager only (answer 1); the reason, the audit and both versions stay visible |

## As built (2026-12-07)

- **Migration 0030:** `purchase_returns` gains `replaces_id` (unique per tenant), `version`, `cancelled` and `amend_reason`, with 0029's checks. `postings.source_type` takes `return_amendment`. `pur.return.amend` is added to the roles made from the manager template (a migration test checks it, under RLS).
- **`packages/domain`:** `returnAmendmentProblems` (replaced, cancelled, date locked, reason required, use Cancel; golden `return-amendment-problems.json`). Stock reports and *Stock and purchases* count `return_amendment` as purchase returns, value-only movements included.
- **`packages/posting`:** `postReturnAmendment` (§5.2a, new in posting rules) with nine hand-worked golden cases (`post-return-amendment.json`) and property tests (balanced; the stock ends as if only the amended version had been returned; a cancellation brings back exactly what went out and restores the supplier's balance; the same version moves nothing). `returnOut` sums what a return's versions took out; the live posting reads it from the stored movements, the rebuild from the replayed ones. `checkRebuild` finds no difference after amendments, a second amendment, a supplier change and a cancellation.
- **API:** `POST /purchasing/returns/:id/amend` and `/cancel` (`pur.return.amend`). A draft amendment keeps its date, location, receipt and, when from a receipt, its supplier (`amend_keeps_date_and_location`); without a receipt the supplier may change. A receipt line's limit leaves out the return's own versions. `returnable` and `returnedOf` count only current returns, so a cancelled return frees its receipt. The returns list shows each return once (W2-33's rule), with `cancelled`.
- **Reports:** the purchases register gives each return version its state and totals only current ones; the stock card, stock ledger and supplier ledgers link the amendment (the old debit note's reversal named after the version before it, listed first); the lock date covers it.
- **Screens (back office only):** *Amend* and *Cancel return* on a posted, current return; *Open the amendment*; the version notes and *Replaced* / *Cancelled* chips; a draft amendment headed *Amending PR…* with its reason, date and location locked and *What changes*; a cancellation's *Brought back into stock* panel. No change to `apps/pos` or `packages/ui`.

**Differences from the plan:**

1. **The reason's label** on a return is *Reason for the change*, not *Reason*: a return already has a *Reason* (why the goods went back), and two fields of one name confused the screen (found by the component test). The tests were changed to the new label.
2. **The receipt amended after the return:** the copy's lines move to the receipt's current version's first line of the same item; a line whose item the receipt no longer has is kept unlinked.
3. **More than the location holds is refused (D-145),** reversing answer 4 after the owner's test. `checkReturn` gains `not_on_hand`: the lines of one item together against what the location can give (held now, plus what the replaced version sent back). The draft view carries `onHand`; the screen shows *In stock: N* and marks more; Post is refused. Two existing integration tests that returned 11 of 10 now expect `not_on_hand` beside `more_than_received`.

## Out of scope

- Changing a return's date, location or receipt in an amendment (Cancel and enter again).
- Amending supplier payments (a journal voucher corrects them, W1-19).

**Since W2-41 (D-151):** a posted return reads as a document, stamped when no longer current ([plan](W2-41-documents-and-staff-save.md)).
