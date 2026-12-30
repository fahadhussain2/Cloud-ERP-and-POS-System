# W2-72 A barcode on the pick list opens the held bill

| | |
|---|---|
| **Module** | pos (`print/PickListPrint.tsx`, `db/held.ts`, `screens/CounterScreen.tsx`, `HoldDialogs.tsx`, `CashDeskScreen.tsx`, `sync/`), one read in `apps/api/src/sync/held.ts` and its answer in `packages/contracts`, one small function in `packages/domain`. **Not** `packages/posting`, `packages/db`, `packages/ui`, the back office, or what the counters push and pull |
| **Status** | **Accepted** (owner, in chat, 2026-12-30). Built; in review |
| **Refs** | POS-08, POS-09; D-181 (new; amends D-140: *no barcode* on the pick list); keeps D-180 (who may open a held bill, one counter at a time) and D-146 (how our barcodes print); POS spec §13, §17; cash desk spec §3; sync spec §6.2; CLAUDE.md rules 2, 5, 6, 10 |
| **Mockup** | [canvas, page *Held bills*](https://claude.ai/artifact/4TCNKN5Cu5JpYfDp6B5p5k#page-heldBills), the three boards at the bottom (30 Dec) |
| **Depends on** | W2-71, in production since 30 December. **No migration and no change to the counters' local database** |
| **Size** | one part, one branch, one pull request; small. About 2 hours of Claude's working time, test and CI runs included |
| **Test-first** | Yes: the tests are committed before the code |

## The problem

When a customer comes back with his pick list, the salesman presses `Shift+F8`, looks for the bill in the list and presses Enter. On a busy day there are many bills, and some have only *Walk-in* as a name. The paper is already in his hand, so it should open its own bill.

## What the owner agreed (30 Dec, in chat)

- A barcode on the printed pick list. **Scanned in the normal search box, the held bill opens at once.**
- **No prices and no total** on the pick list, as today: it goes through many hands, and it must not look like a bill.

## What changes

### On paper

- The barcode at the top right, its number under it, and *Scan at any counter to open this bill*. Nothing else moves. A long name takes two lines, because the barcode now stands beside it.
- **The number is that print's own** (`C03-P000128`). A list printed again has a new number, and **every paper of a held bill opens it**, the old one too.
- A list printed before this version has no barcode. `Alt+K` in the recall list prints one that has.

### At the counter

A scan works in the search box, and in the *Recall* pop-up's box if that is open. **It follows the rules of *Recall*; it only saves the looking.**

| The scanned bill is | What happens |
|---|---|
| held | It opens **as it is now**, also when it was changed after printing: *Held bill opened: White Corolla, bay 2* |
| held, and another bill is on the screen | That one is held first: *Your bill is held. Shift+F8 brings it back.* |
| on this screen already | It stays: *This bill is on your screen.* |
| open on another counter | *This bill is open on C01 (Kamran). It can be recalled once it is held again.* |
| billed | *This bill has been billed already: C01-S000412.* |
| deleted | *An owner has deleted this bill.* |
| printed on another counter, and there is no internet | *Without the internet this pick list can only be looked up on C03, which printed it.* |
| not known to the server (its counter is offline, or it is another shop's paper) | *No held bill has this number. If it was just printed, scan it again in a moment.* |

- Where *Recall* asks something first (take it over, a counter with no contact, an owner's PIN, prices that changed), the scan asks the same thing: the pop-up opens on that bill.
- With a return on the screen the scan is refused, as *Recall* is.
- **Until the bill is open, Enter waits,** so a part scanned right after it goes on the opened bill and not on the one before.

### At the cash desk

*This is a held bill, not a finished one. It has to be billed at a counter first.* Today it says that the code isn't a bill's.

## How

| Choice | Why |
|---|---|
| **The barcode is the number of the step that printed the list:** the hold itself, or the `pick_list` step of `Alt+K` | Every step already has a number, unique in the shop (D-180). So nothing new is stored, on the server or on a counter |
| **`Alt+K` keeps its step first and prints after it** (today the other way round) | The number must exist before the paper does (rule 6). A bill that is over by then is said so and not printed |
| **Its own numbers a counter finds itself** (`local_documents`, kept 30 days); **any other it asks the server:** `GET /api/sync/held/by-number/:number`, with the device's token, for its own branch only | A counter may open another counter's bill only with the internet anyway. And it works before that bill has reached this counter |
| The answer is the held bill's row as counters pull it, and the sale's number if it is billed. No answer in 5 seconds counts as no internet | The same as *Recall*. The row is stored like a pulled one, then the bill opens through today's `openHeld`: one way to open a held bill |
| **`heldNumber(text)` in `packages/domain`** says whether a text is a held bill's number: the whole text, capital or small letters | One rule for the search box, the pop-up and the desk. Nothing else changes for a scanned part |
| Code 128 with the bill's own settings (`BILL_BARS`) | 34 mm wide, with the same bars as the bill, which the shop's scanner reads. Its limit is about 78 mm |

## Scope

- **In:** the above; i18n texts (en); POS spec §13 and §17; cash desk spec §3; sync spec §6.2; D-181; the POS README; the rows of the ERP Test Suite sheet.
- **Out:** prices on the pick list (owner); an *Estimate* print with prices (its own task if customers ask for it); the number in the back office or in the recall list's search; *Return*, *Find bill* and *Void*, which don't find this number, as today.

## Tests written first

- **`packages/domain`** (golden): `heldNumber` takes `C03-P000128`, small letters and a seventh digit; refuses a bill's number, a bill code with its amount, a part's code, and a number with other text around it.
- **API (integration):** the hold's number and a reprint's number give the same bill; billed gives the sale's number; deleted; an unknown number, another branch's and another shop's are not found (RLS); a revoked device is refused.
- **Counter database:** its own number is found without the internet; one it doesn't have is not; `Alt+K` writes its step before the list prints, and not for a bill that is over.
- **The print:** the barcode holds exactly the number under it; no price, total or phone; one copy; a 40-letter name doesn't touch the barcode, on A5 and A4.
- **Counter:** each row of the table above; a scan that lands in a price box or in the pop-up; a part scanned while the bill is opening; an ordinary part still adds as before; the desk's message.
- **e2e:** hold and print on one counter, scan that number on a second, pay there; scan the same paper again and read the bill's number.

## Verify

1. `pnpm check`, `pnpm test:integration` and the whole `pnpm e2e`, with their output shown.
2. No part's code or barcode in the shop's catalog has the form of a held bill's number (checked on the copy, `erp_dev`).
3. **By the owner, on staging, from a shop PC:** print a pick list on the shop's printer and scan it with the shop's scanner, on the same counter and on another; scan it with a bill on the screen; scan it again after it is paid; scan it at the cash desk.

## Release

**Not before Monday 4 January, after 20:00,** and only after step 3 above. The search box takes every scan of the day, so it doesn't change in the opening days. If anything is wrong, the version before can come back: no database changes.

## Risks

| Risk | Mitigation |
|---|---|
| A part's scan is taken for a held bill, or gets slower | Only a text that is exactly a held bill's number goes the new way; nothing is asked for any other. Tested, and checked against the catalog |
| Someone takes the paper for a bill | *Not a bill · no payment taken* stays, no prices, and the cash desk refuses it |
| The internet is down and the paper is another counter's | The rule since W2-71: without the internet a counter opens only what it held itself |

## As built

- **What is scanned while the bill opens waits for it** (the plan said that Enter waits): each part is added in its turn, and one that can't be is named, *Not added to this bill: … Scan again.* When the bill doesn't open, none is added.
- **A bill this counter saw billed elsewhere** is asked for at the server once more, only to say the bill's number. Without an answer the message has no number.
- **The server's row is kept only when the counter has none.** A pull may have brought a newer one while the answer was on its way.
- **Open on this same counter, on somebody else's screen:** the list opens on that bill with *Take it over from …?*, as *Recall* asks.

## Decision

**[D-181](../../../06-DECISION-LOG.md): the pick list has a barcode that opens its held bill.** It holds the number of the step that printed it, so every paper of a bill works and nothing new is stored. Still no prices. Amends D-140.
