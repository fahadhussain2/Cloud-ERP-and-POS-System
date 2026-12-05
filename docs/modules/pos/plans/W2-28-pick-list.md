# W2-28 A pick list printed from a held bill

| | |
|---|---|
| **Issue** | #271 |
| **Module** | pos only: the hold and recall dialogs (`apps/pos/src/screens/HoldDialogs.tsx`), the held bills store (`apps/pos/src/db/held.ts`, local schema 16), a new print (`apps/pos/src/print/PickListPrint.tsx`), the keys in `screens/CounterScreen.tsx`. **No change** to `packages/domain`, `packages/posting`, sync, the server or the back office |
| **Status** | Accepted by the owner (2026-12-05, PR #272): the scope answers below, the tick box unticked, the paper as recommended; D-140 |
| **Refs** | POS-08 (hold and resume); POS spec §11 (keys), §13 (printing), §17 (hold and recall); architecture §4.7 (held bills stay on the counter); W1-12 (hold and recall); D-140 (proposed here) |
| **Depends on** | nothing |
| **Size** | about 1 to 1½ days, plus a print check at the shop |
| **Test-first** | Tests before the code |
| **Mockups** | [Install first, pay later: pick list](https://claude.ai/artifact/4i6rbG5yhyLSZLJfNF6UFY): the hold dialog, the printed pick list, the recall list |

## The problem

The owner, 2026-12-05: a customer often buys parts and has them **fitted in his car on the spot**, and pays only once everything is fitted. Once the customer says what he wants, the salesman needs a **printed list for the shopkeeper**, who brings the parts from the shelves.

Today:

- **Hold** (`F8`) already keeps the bill aside until the fitting is done. Nothing is sold and no stock moves until it is recalled and paid, so a part that doesn't fit is just removed from the bill (no void, no return).
- **But a held bill can't be printed.** The only print is the bill itself, which exists only after payment.
- **Finalizing first and collecting at the cash desk later** prints a bill, but sells the parts before they are fitted. A part that doesn't fit then needs a void with a manager's PIN, or a return.

## What the counter already has

- **Held bills** (`held_bills`, local schema 10): the person's open bill set aside with its lines, customer and an optional label, recalled by the same person on the same counter, deleted when its business day ends (04:00). Never pushed.
- **The items' rack:** every item has a `bin_location`, already pulled to the counter and in the search index (`bin`).
- **Silent printing:** the bill and the desk slips render into the print-only container and print with `window.print()` on the counter's default printer, on the print profile's paper (`page-style.ts`).

So nothing new needs to sync, and the server doesn't change.

## Owner's answers (2026-12-05, on the mockups)

1. **Who recalls:** only the person who held the bill, on the same counter, **as today**. No recall from another counter or the cash desk.
2. **Expiry:** **as today**: a held bill is deleted when its business day ends (04:00). No overnight jobs.
3. **Prices:** **none** on the pick list.

The owner asked to keep it simple and add no complexity.

## Design

### 1. The hold dialog: *Print a pick list*

- A tick box **Print a pick list** under the label, with no help text under it (owner, 2026-12-05).
- When ticked, the main button reads **Hold & print pick list (Enter)**, otherwise **Hold bill (Enter)** as today.
- `Tab` reaches the tick box and `Space` ticks it, as in every counter dialog.
- **The list prints after the hold is saved**, as a bill prints after it's committed: a failed or cancelled print changes nothing, and the list can be printed again from the recall list.
- **It starts unticked on every hold** (owner, 2026-12-05, question 1). Nothing is remembered between holds, so an ordinary hold never prints by mistake.
- The hold itself is unchanged: the label (at most 40 characters), the 20-bill cap, the permission and the toast. With a list printed, the toast reads *Bill held: White Corolla, bay 2 · pick list printed · Shift+F8 to recall*.

### 2. The pick list (the print)

**What it shows:**
- the shop's name;
- **PICK LIST**, and under it *Not a bill · no payment taken*;
- **the label** in large print; without a label, the customer's name, else *Walk-in*;
- when it was held (date and time in the tenant's format), the counter's code and the salesman;
- one row per part: a **box to tick**, the **rack**, the **code**, the **name** with its size and spec (e.g. *Brake pad set · FRONT*), and the **quantity with its unit** (*2 PCS*, *1 SET*);
- the number of lines;
- *Collected by ________* and *Fitted by ________*;
- *After fitting, bring this list to the counter.*

**What it never shows:** prices, amounts, totals, a bill number or a barcode (owner answer 3). Nor the customer's phone or balance, as on the bill.

**The order: by rack**, so the shopkeeper walks the shop once:
- racks are compared as text, with numbers in number order (*9* before *12*);
- **lines with no rack come last**, in the bill's order, with *no rack* in the Rack column;
- the rack is read **when the list prints**, from the counter's item index, so a reprint shows the rack as it is now;
- a returned line (an exchange held halfway) isn't printed: nothing is fetched for it.

**The paper:** the same printer and paper as the bill (the counter's print profile: A5 landscape for Delux, or A4), **always one copy**, whatever the profile's number of copies. It uses the bill's page style: 8 mm margins and black on white in both themes.

**Racks today:** only 2,377 of the 19,552 active items in the imported catalog have a rack. The values are mixed (*GODOWN 479*, *PARTS*, *12*). The list still works: parts with no rack print last and say so. The rack can be set on the item page (W2-24), and each one set makes the list more useful. Not a blocker.

### 3. The recall list (`Shift+F8`)

- A held bill whose pick list was printed shows a chip **Pick list printed 14:35** under its label.
- **`Alt+K` prints the selected bill's pick list again**, or prints one for a bill held without one; the chip then shows the new time. The key bar shows *Alt+K Pick list*.
- Everything else is as today: only your own held bills on this counter, newest first; Enter recalls, Del clears.

### 4. Local schema 16

- `held_bills` gains **`pick_list_printed_at TEXT`** (nullable; null for a bill held before this change, or held without a list).
- An added column: no table is rebuilt and the outbox isn't touched (rule 9).
- `held.ts`: `holdBill` records the time when the list is printed with the hold. A new `markPickListPrinted(id, userId, at)` is used by `Alt+K`. `heldBills` returns `pickListPrintedAt`.
- Still never pushed, and still deleted at the end of its business day.

### 5. The keys

- `Alt+K` is free on the counter (POS spec §11) and not taken by Chrome. It's used only inside the recall list.
- In the hold dialog the tick box takes `Tab` and `Space`, so no new key there.

## What doesn't change

- How a bill is held, recalled, cleared and paid; the 20-bill cap; who may hold (`pos.sale.hold`); expiry at 04:00; own bills only (owner answers 1 and 2).
- Documents, numbering, stock, the ledgers, sync and the server. A pick list is paper only: no document, no number, nothing in the outbox.
- The bill, the reprint (`Alt+P`) and the desk slips.
- The other counter screens. `e2e/pos-look.spec.ts` must pass unchanged.

## Tests

**`apps/pos/src/print/PickListPrint.test.tsx`**, written first:
- shows PICK LIST, *Not a bill*, the label (else the customer, else *Walk-in*), the time, the counter and the salesman;
- no price, amount, total, bill number or barcode anywhere; never the walk-in phone;
- one row per sold line with the rack, the code, the name with size and spec, and the quantity with its unit;
- sorted by rack, numbers in number order (*9* before *12*); lines with no rack last, in bill order, marked *no rack*;
- a returned line isn't printed;
- every text through i18n keys (`pickList.*`).

**`apps/pos/src/db/held.test.ts`:**
- a hold with a printed list keeps its time; one without keeps null;
- `markPickListPrinted` sets it only on the person's own bill;
- `heldBills` returns it; a bill held before schema 16 reads as null.

**`apps/pos/src/db/migrate.test.ts`:** 15 → 16 keeps every held bill and the outbox.

**Counter tests (`App.test.tsx`):**
- the tick box starts unticked on every hold, even after a hold that printed, and ticking it changes the button's words;
- holding with it ticked prints the pick list once, after the hold;
- the recall list shows the chip, and `Alt+K` prints again.

**e2e (`counter.spec.ts`, its print recorder):** add two items with racks and one without; `F8` with *Print a pick list* ticked. The recorder sees PICK LIST, the racks in order, the no-rack line last, and no *Rs*. Then `Shift+F8` shows the chip, `Alt+K` prints again, and the recalled bill is paid as usual.

## Verify

- `pnpm check`;
- `pnpm e2e`, with `pos-look` unchanged (in CI);
- **at the shop:** on a staging counter, print a pick list on the HP LaserJet P1005 with a long name and a part with no rack. Check that it fits and reads well from arm's length.

## Order

1. Tests.
2. Local schema 16 and `held.ts`.
3. `PickListPrint` and its print call.
4. The hold dialog's tick box, the recall list's chip and `Alt+K`.
5. Docs: POS spec §17 (hold and recall), §11 (keys) and §13 (what prints); D-140 as built; "as built" here.

## Questions for the owner

1. **The tick box's starting state.** **Answered (owner, 2026-12-05): unticked on every hold.** The salesman ticks it for a fitting job.
2. **The paper.** **Accepted as recommended (2026-12-05): the bill's printer and paper, one copy.** The counter has only the one printer.

## Out of scope

- Recall from another counter or the cash desk, and held bills kept overnight (owner answers 1 and 2).
- Prices on the pick list (owner answer 3).
- A pick list for a bill that isn't held: hold it first.
- Quotations and sale-on-approval challans (PRD §9).
- Setting racks in bulk; the item page already sets one rack at a time.

## As built

- **Local schema 16:** `held_bills.pick_list_printed_at` (`migrate.ts`); `holdBill` sets it when the list prints with the hold, `markPickListPrinted` on `Alt+K`, only on the person's own bill. A swap's held bill starts without one.
- **The print:** `apps/pos/src/print/PickListPrint.tsx` (`pickListRows`, `PickListPrint`, `printPickList`), its styles under `.pick-*` in `styles.css`, the text under `pickList.*`. The racks are read when it prints, through `billItem`, which now carries the item's `bin_location` as `bin` (the bill never keeps it).
- **The counter:** `CounterScreen` prints the list after the hold is kept and logs a failed print (`bill.pick_list_failed`); the notice says *pick list printed*. `App` passes the counter's code.
- **One change from the design:** the *Alt+K* hint is in the recall dialog, not in the counter's key bar, because the key works only in the recall list and the counter's look stays as it is (`pos-look` unchanged).
- **Made to match the mockup afterwards (owner, 2026-12-05):** the first build showed *Pick list printed 14:35* as small grey text and the list's keys in a sentence at the top. Now the time is a **tag** with a round border (the POS's blue, `--focus`), and the keys are **key chips at the start of the dialog's bar** (*↑ ↓ select · Del clear · Alt+K print pick list again*), before *Cancel (Esc)* and *Recall (Enter)*; the sentence keeps only *Your bills held on this counter today, newest first.* The recall dialog is wider (`max-w-3xl`) so the bar keeps to one line. `DialogActions` (`packages/ui`) takes optional `hints`; dialogs without them don't change.
- **Still to do:** the print check at the shop on the HP LaserJet P1005, after the merge.

## Decision

[D-140](../../../06-DECISION-LOG.md).
