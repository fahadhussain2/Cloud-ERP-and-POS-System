# W2-71 Held bills on every counter and in the back office; only an owner deletes one

| | |
|---|---|
| **Module** | pos (hold and recall), with sync (a new document family and a pull dataset), the API, `packages/domain`, `packages/contracts`, `packages/db`, the back office (a new list under Sales), reports (who a sale counts for) and the cash desk (one warning at the close) |
| **Status** | **Accepted by the owner (2026-12-29, in chat), the three questions as recommended.** The rules under *What the owner agreed* were settled in chat on 2026-12-29 |
| **Refs** | POS-08 (hold), SYN-01…SYN-05, PLT-06 and PLT-07 (permissions, PIN approvals), PLT-12 (audit), CSH-07 (the close); D-180 (proposed here), which amends D-099 and D-140; POS spec §17; architecture §4.1, §4.7 and §5; CLAUDE.md rules 1–10 |
| **Depends on** | nothing. Production already has everything that is on `staging` (released 2026-12-29) |
| **Size** | four parts, each its own PR: **A** the server, **B** the counter, **C** the back office, **D** sales credit and the close |
| **Test-first** | Yes: each part's tests are committed before its code |
| **Mockup** | The back-office canvas, page *Held bills*: the list, one held bill, delete, *Billed* and *Deleted*. The counter's screens are not drawn; they are described below |

## The problem

A held bill lives only on the counter that made it. Only the person who held it sees it, it is deleted at 04:00, and nobody else ever knows it existed. Since held bills print pick lists (D-140), parts can leave the shelf for a bill that then disappears: by itself at 04:00, with `Del` in the recall list, or by recalling it and pressing Clear (`Alt+C`). None of the three asks for a PIN or leaves a record in the back office.

## What the owner agreed (29 Dec, in chat)

1. Held bills **sync to every counter and to the back office**. Nothing is deleted by itself any more.
2. **Only an owner deletes one**, with or without a pick list: in the back office, or at a counter with an owner's PIN.
3. A salesman **may take parts off** a recalled bill. Each removal is recorded and shown to the owner, also after the bill is paid.
4. With internet, any counter can open a held bill, one counter at a time. **Without internet, a counter opens only the ones it held itself.**
5. The back-office list **doesn't refresh by itself**: it has a *Refresh* button and says when it was loaded.
6. **No Held bills tab at the cash desk.**
7. It is released **as soon as it has passed on staging**, not after the opening week.

Told to the owner as part of the plan, with no objection so far: everyone who sees Bills sees this list; a price that changed is the salesman's choice at recall; a sale counts for whoever held the bill; a warning at the close of the day; the limit of 20 per counter goes; the server checks a bill's state before a delete.

## What the staff see

### At the counter

- **Hold (`F8`)** is as today. There is no limit of 20.
- **Recall (`Shift+F8`)** lists every held bill of the branch, newest first. Each row has its name, the customer, when it was held, **by whom and on which counter**, its lines, its total and the pick-list tag. Typing filters by name, customer, phone or counter. Opening the list asks the server for the latest first; the list shows at once and updates when the answer comes.
- **Enter opens a bill** after the server has agreed. What can stand in the way:

| The bill is | What happens |
|---|---|
| Held, with internet | It opens. Every other counter shows *Open on C02* |
| Open on another counter | It doesn't open: *Open on C02 by Kamran* |
| Open on **this** counter, by someone else | *Take it over from Kamran?* It opens with what Kamran had changed |
| Open on a counter with no contact for over 3 minutes | It opens **with an owner's PIN** (question 1) |
| Held on a counter with no contact for over 3 minutes | A warning, *C03 is offline and may have opened this bill. Check there first*, then it opens |
| Another counter's, and this counter is offline | *Needs the internet: held on C03* |
| Its own, and this counter is offline | It opens |

- **A price that changed:** *Price changed since: BPAD-CIV16 4,850 → 5,100*, with *Keep the held prices* and *Use today's prices*. A price typed by hand is never changed (`changeTier` works that way already).
- **Hold again (`F8`)** puts the bill back with its changes. **Clear (`Alt+C`)** on a recalled bill reads *Put back* and returns it **as it was when it was recalled** (question 2). On any other bill, Clear is as today.
- **The last line can't be taken off** a recalled bill: *Put it back, or ask an owner to delete it*.
- **Delete (`Del`)** asks for a reason and an owner's PIN. The dialog offers only people who may, by the same rule as the PIN check (D-130). The reasons are *Customer didn't come back*, *Parts didn't fit*, *Held by mistake* and *Other* with a note.

### In the back office

As drawn on the mockup: Sales → *Held bills* with the statuses *Held now*, *Billed* and *Deleted*, the filters, *Refresh*, one held bill as a sheet with its history, and Delete for an owner only. The history shows what came off **between a recall and the next hold or payment**, with who and when.

### At the cash desk

When the day is closed: *3 held bills with a pick list are not billed, Rs 31,000*. It doesn't stop the close.

## How

| Choice | Why |
|---|---|
| **A held bill is sent as steps, never as a row that changes:** `HeldStepV1`, a signed document of a new family **`P`** (`C03-P000012`), of kind `held`, `recalled`, `put_back`, `pick_list`, `billed` or `deleted`. It goes through the outbox like every document | The same idempotency, order, gaps, signature, quarantine and re-push after a restore as a bill (rules 6 and 7). *Nothing waiting* on a counter then covers held bills too |
| **The sale document doesn't change.** The `billed` step names the sale and is written in the same local transaction as the bill | The checkout rules, the golden sales, the postings and the printed bill stay as they are, days before the opening |
| **The state comes from one pure function**, `heldAfter(state, step)` in `packages/domain`. It accepts steps in any order: *billed* wins over *deleted*, and *deleted* over *open* or *held* | The server and the counter agree, whatever arrives first |
| **Two tables**, migration `0040`: `held_bill_steps` (append-only) and `held_bills` (the current state, what counters pull). Both with forced RLS (rule 5). `held_bills` has `enable_sync`, `enable_audit` and `enable_sync_notify`, so a change wakes every counter. The three `family` checks and the exceptions' check take the new values | Rebuildable from the steps |
| **Opening is agreed by the server:** `POST /api/sync/held/:id/open` with the device's token, under the row's lock. The same counter asking again gets the same answer. The answer has the latest content. After 5 seconds without one, the counter acts as if offline | One counter gets it. A counter that stops between the answer and its own save simply asks again |
| **Each opening has its own id**, named by the steps that end it | A `put_back` from a counter whose bill was taken over is kept in the history and changes nothing |
| **Contact** is `device_status.last_seen_at`: every open counter pushes once a minute, even with nothing to send | Already there |
| **A new dataset `held_bills`** for every counter and desk. Rows that are over are sent with their status and no content | A counter that was away still learns that a bill is gone |
| **Local schema 21**, in place (rule 9): `held_bills` gains its state, its counter and who has it open; `open_bills` gains the held bill's id and its content when recalled. Bills held by the version before become `held` steps at the first start | Nothing held is lost in the update |
| **The recalled bill's seller is the person who opens it**, as for any bill they make | The discount limits, the cash desk's box and the second Enter all follow the person with the cash |
| **A sale counts for whoever held the bill** in the reports, found by joining `held_bills` on the bill's number without its version (`C02-S000412-1` counts as `C02-S000412`). Nothing is stored on the sale | Rule 3, and corrected versions (D-159) follow by themselves |
| **A new permission `pos.held.delete`**, in no template: owners have it through `*`, as with `inv.adjust.approve` | Only owners. A role can be given it later without code |
| **The server checks the deleter.** A `deleted` step whose approver may not is stored and flagged `held_delete_not_permitted`, and **the bill stays held** | A changed counter can't delete. This isn't a finished sale, so rule 7's *accept* covers the record, not its effect |
| **Two sales for one held bill** are both kept, and the second is flagged `held_billed_twice` (high) | Rule 7 |
| Both new kinds are **recorded only** (`RECORDED_ONLY_KINDS`), and an older counter doesn't ask for the new dataset | A counter still on the version before goes on working |

## Scope

- **Part A, the server.** `packages/domain` (`heldAfter`, `takenOff`, who may open and delete, `pricesSince`; `heldExpired` and `MAX_HELD_BILLS` go with part B); `packages/contracts` (`HeldStepV1`, family `P`, the dataset, the open answer); migration `0040` and `schema.ts`; push, pull and the open route; the pilot wipe and *delete shop* cover both tables.
- **Part B, the counter.** Local schema 21; `db/held.ts`, `db/checkout.ts` (the `billed` step), the recall list, the open, take over and price dialogs, *Put back*, the last line, delete with a PIN; i18n keys.
- **Part C, the back office.** The list, the sheet, delete, *Refresh*; `GET /api/reports/held-bills` and `/:id` (`reports.view`, as Bills); `POST /api/held-bills/:id/delete` (`pos.held.delete`), refused with the reason when the bill is open or over; the permission's name on the Roles screen; the exceptions' texts.
- **Part D.** Sales by salesman, the dashboard and the AI connector count the holder. The bill's page says *Held by Bilal · billed by Usman*. The warning in *Close the day*.
- **Docs, with the part that changes them:** D-180; POS spec §17 and §11; sync spec §3, §6 and §8; data model §10 and §12; architecture §4.1, §4.4 (family `P`) and §4.7; PRD POS-08; cash desk spec §10 (the close); the go-live run sheet (held bills before the wipe); the POS README; the ERP Test Suite sheet.
- **Out:** a tab at the cash desk (answer 6); a list that refreshes by itself (answer 5); ticking several bills to delete at once (added if the list needs it); reserving stock for a held bill; other branches; any change to the printed bill or the pick list.

**Each part is safe on `staging` alone:** A shows nothing; until B is there nothing is sent; C's list is then empty.

## Tests written first

- **`packages/domain`** (golden, 100%): `heldAfter` for every pair of steps in both orders; two counters billing one bill; a put-back after a take-over; a delete while open; `takenOff` for a smaller quantity, a removed line, a replaced part, a line split in two and Labour Charges; `pricesSince` with a typed price, an approved price and an item that no longer has a price; the last line.
- **Integration** (`apps/api/src/held.int.test.ts`): duplicate push; steps out of order; a gap; a bad signature; a revoked device; another shop's and another branch's held bill (RLS, 404); **two counters opening at the same moment: one gets it**; the same counter asking twice; a delete by a manager's PIN leaves the bill held and flagged; both sales kept and flagged; a pull with concurrent changes skips nothing; the wipe empties both tables; a push from the version before is still accepted.
- **`apps/pos`:** hold, recall, put back, bill and delete each write their step in the same transaction as the change, and a failure rolls both back; offline opens its own only; Clear restores the bill as it was; the last line stays; nothing expires at 04:00; the update from schema 20 keeps the held bills and an open bill; no name, phone or line in the diagnostic log.
- **Back office:** the three statuses, the filters kept over *Refresh*, no Delete for a manager, a delete refused because a counter opened the bill.
- **e2e:** a bill held on one counter appears on a second within 5 seconds, is opened there, loses a part and is paid; the first counter can't open it meanwhile; the back office shows it under *Billed* with what came off; an owner deletes another one. The flows for `F8` and `Shift+F8` in `counter.spec.ts`, `pos-look.spec.ts` and `pos-popups.spec.ts` follow the new texts.

## Verify

1. `pnpm check`, `pnpm test:integration` and the whole `pnpm e2e`, with their output shown, for each part.
2. **On staging, by the owner, with two counters:** hold on C01 with a pick list and see it on C02; open it on C02 and try it on C01; press Clear; take a part off and pay; look at *Billed* in the back office; try Delete with a salesman's PIN, a manager's and yours; unplug C02 and open its own bill and another's; close the day with a held bill waiting.
3. On a shop PC (Windows 7, Chrome 109): the recall list opens and scrolls without lag.

## Release

- **The evening your staging check is finished, after 20:00.** That can be **30 December**.
- **Not on 31 December:** the go-live run sheet allows a release that day only for a repair. If the check isn't finished by the evening of the 30th, the next evening is **1 January**.
- All four parts go together. Until part D is on staging, nothing of this is released.
- Before it, every counter shows *Nothing waiting*. After it, each counter shows the new version (`Alt+S`), and its held bills are still there.

## Risks

| Risk | Mitigation |
|---|---|
| **Hold and recall change one or two days before the opening** | The sale document, the postings, the drawer and the print don't change. Owner's check on two counters first. The staff are shown *Put back* and the new list before the 1st |
| **The wipe on the night of 31 December removes held bills too**, and by then the staff expect them to stay | The run sheet gets a step before the wipe: bill what can be billed, print the list of the rest from the back office, and hold those again on 1 January |
| **There is no way back once a counter has updated:** the older version refuses a newer local database | Only a repair forward. The update of the local database is tested from the version now in production, with held and open bills in it |
| Two counters bill one held bill (one was offline) | The warning, the owner's PIN for an open one, and the flag. Both sales are kept |
| A counter breaks with a bill open on it | Another counter opens it with an owner's PIN after 3 minutes |
| The list fills up with forgotten bills | Amber after a day, the warning at the close, filters in the back office. Only an owner can tidy up: that is the rule |
| A held bill that never reached the server is lost with its counter | As for any unsynced document; *Nothing waiting* now covers it |
| A salesman never holds: adds parts, hands them over, presses Clear | Not covered. The shop's rule is: no part leaves the shelf without a pick list or a bill |

## Questions for you (answered 2026-12-29: all three as recommended)

1. **A bill that is open on a counter with no contact** (switched off, or its internet is down): may another counter take it with an owner's PIN? *Recommended: yes.* That counter may still be finishing the sale offline, so it shouldn't be free for anyone; without any way, a broken PC would lock the bill for good.
2. **Clear puts a recalled bill back as it was when it was recalled**, and undoes what was changed since? *Recommended: yes.* `F8` keeps the changes. The other way, Clear would keep them too, and a slip of the hand would stay.
3. **The printed bill and the cash desk name the person who finished the bill**, and only the sales reports count it for whoever held it? *Recommended: yes*, because the person who finishes it carries the cash.
