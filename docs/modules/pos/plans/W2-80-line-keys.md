# W2-80 `Q`, `P` and `D` go straight to a line's boxes; a scan keeps its first letter

| | |
|---|---|
| **Module** | pos (`counter/box-keys.ts`, `counter/use-line-box.ts`, `counter/BillLines.tsx`, `counter/BillActions.tsx`, `counter/BottomBar.tsx`, `screens/CounterScreen.tsx`). **Not** `packages/domain`, `packages/ui`, the server, the cash desk or the back office |
| **Status** | Accepted by the owner in chat, 2 Jan 2027 |
| **Refs** | POS-02, POS-03, POS-04; D-189 (amends D-092 and D-169); keeps D-053 and D-172; POS spec §10, §11; W2-59, W2-75 |
| **Size** | small: one branch, one pull request |
| **Test-first** | Yes. The scan fault is a bug fix: its failing test is committed and locked first |

## The problem

**Going from box to box is awkward.** In a line's box every letter counts as the start of a scan. So `Q` pressed in the price box goes to the search and types a *q* there. `Esc` first works, but throws away what was typed. The discount box has no key at all; `Tab` from the price reaches it, and nothing says so.

**A scan can lose its first letter.** While the bill lines have the keys (after `Tab`, or after `Enter` in a box), `Q`, `P` and `D` do their work even when a scanner sends them. Tried with simulated keys on 2 Jan:

| Scanned | What came of it |
|---|---|
| `PLUG001` | `LUG001` in the search |
| `QTRG001` | `TRG001` in the search |
| `DOOR001` | The bill discount pop-up, with `OOR001` in its field |
| `HOSE001` | Right |

2,180 of the 19,552 item codes start with one of the three letters. After typing a price and `Enter`, the next scan is at risk.

## What changes

| Key | On the bill lines | In a line's box |
|---|---|---|
| `Q` | Quantity (as today) | **Quantity** of the same line |
| `P` | Price (as today) | **Price** of the same line |
| `D` | **The line's discount** (today: the bill's) | **The line's discount** |
| `Shift+D` | **The bill's discount** | The bill's discount |
| `↑` `↓` | The line above or below (as today) | **The same box** on the line above or below |
| `Tab` `Shift+Tab` | To the search (as today) | The next or previous box (as today) |
| `Enter` / `Esc` | | Keep / leave as it was, back to the lines (as today) |

- **Moving on keeps what was typed,** as `Tab` does. Example: `Tab`, `P`, 1700, `D`, 100, `Enter`.
- **A value that breaks a rule** stays in its box with the reason in the bottom bar, and the cursor stays too.
- **An approval** is still asked on `Enter` only. Moving on leaves *Needs approval* on the line, and no payment starts without it.
- **`↑` `↓`** pass over rows without boxes (Labour Charges, what comes back). On the first and last line the cursor stays.
- **Any other letter** in a box still goes to the search.
- **On a row without boxes** `D` says why there is nothing to discount, as `P` does today. So it does on an item without a list price.
- **Adding an item leaves the cursor in the search,** as today: mostly the next thing is another item. `2*` before the text still sets the quantity.

**What shows it:** the first letter of *Qty*, *Price* and *Discount* in the column headings is underlined, since each is its key. A key beside the word doesn't fit over the discount (95 px). The *% Discount* button says `Shift+D`, and *More* (`F1`) lists all four.

## A scan is told by its speed

A scanner sends its keys less than 50 ms apart; nobody types that fast. The boxes and the note already use this (`SCAN_MS`, W2-59, W2-75).

- **`Q`, `P` and `D` act at once,** with no wait, and are remembered as the first key of a run. If the next key comes within 50 ms, it was a scan: the cursor goes to the search with **every** key of it, and the boxes stay as they were.
- **`Shift+D` waits those 50 ms** before it opens its pop-up, because a scanner sends a capital `D` in the same way.
- The time is the key's own, not the moment the screen got to it, so a busy counter doesn't change the answer.

## Tests written first

- **The fault, locked:** the four codes above scanned on the bill lines, in capitals (with `Shift`, as a scanner sends them) and small letters: the whole code is in the search, the item is added, no pop-up opens and no box changes.
- **`box-keys.test.ts`:** the three letters by hand and as the first key of a scan; the same with the next key at 49 and 50 ms; a code whose second character is a digit; any other letter as today.
- **Counter:** from each box to each other one with what was typed kept; a value that can't be kept; `↑` `↓` at both ends and over a Labour Charge and a returned item; `Shift+D` from the lines and from a box; Caps Lock on (`D` alone is still the line's); a line without a list price; an approval waiting after moving on; `F9` right after moving.
- **The existing tests and the e2e flow that press `D` for the bill** change to `Shift+D`, as the owner decided.
- **e2e:** the example above with real keys, then a scan of a code that starts with `P`.

## Verify

1. `pnpm check` and the whole `pnpm e2e`, with their output shown. The counter's recorded pictures (light and dark) are made again for the headings and the button, and each is looked at; nothing else on them may move.
2. At 1366 × 768, 1366 × 690 and 1280 × 720: the small buttons still fit on one row.
3. **By the owner, at the shop:** with the real scanner, press `Tab`, then scan an item whose code starts with `P`, one with `Q` and one with `D`. Each must go on the bill.

## Scope

- **In:** the above; i18n texts (en); D-189; POS spec §10 and §11; the README; the rows of the ERP Test Suite sheet.
- **Out:** what the price and discount boxes do to each other (W2-79); the cursor in a new line's quantity after adding it; keys on the cash desk and in the back office.

## Order

Before W2-79, which changes the same boxes: the scan fault is there today.

## Risks

| Risk | Mitigation |
|---|---|
| The shop's scanner is slower than 50 ms a key, so its first letter moves the cursor | Step 3 above, before the release. The limit is one constant. The rest of the code still goes to the search, so it is no worse than today |
| Staff press `D` for the whole bill out of habit, and give a line discount | The button shows the new key, and the cursor is seen in the line's box. They are told before the release |

## Decision

**D-189: on a bill line `D` is the item's discount and `Shift+D` the bill's.** Recorded in the [decision log](../../../06-DECISION-LOG.md).
