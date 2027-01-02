# Counter search: `F/R`, `L/H` and the like are one word

| | |
|---|---|
| **Issue** | none (branch `search-side-marks`) |
| **Module** | pos (`apps/pos/src/search/search-index.ts`) |
| **Status** | Accepted by the owner in chat (2 Jan 2027). Bug fix: one PR, the failing test first |
| **Refs** | POS-02, CAT-02; D-168 (rank 5, unchanged); POS spec §9; W1-03 |
| **Size** | small |

## The fault

The owner searched `door glass fx f/r agi` and got four items: front right, front left, rear right and rear left (2 Jan 2027).

The search splits text at every sign that isn't a letter or digit, so `F/R` becomes `F` and `R`, and each may start any word of the item. All four items match: `F` starts *FX*, and `R` starts *RIGHT* in the category's name, *DOOR GLASS FRONT RIGHT LEFT*. It has been so since W1-03. The back office's search takes `f/r` as it is typed and finds one item.

## The fix

- **One or two letters, a slash, one or two letters is one word** (`F/R`, `R/L`, `L/H`, `H/B`), in what is typed and in an item's name and size. It matches only an item with the same mark. Anything longer or with a digit (`4PK/855`, `10W/40`) is split as today.
- **The mark is also found without its slash:** `side mirror lh` finds *L/H*. An item that writes it joined (`FR`, about 40 names) is found by `f/r`.
- **No item with the mark: today's results,** so a part whose side is written in words still shows. The list is then exactly what it is now.
- **While the mark is half typed** (`f/`) the list is as today; it narrows with the last letter.
- **Ranks 1 to 3 and 5, the order and the limit of 50 don't change.** A scanned code or barcode is found as today.

It is one index, so Stock position (`Alt+I`), *Return* and Find bill's search by an item get the same fix.

## Tried on the catalogue (2 Jan, a scratch copy, 19,552 items)

| | Today | With the fix |
|---|---|---|
| `door glass fx f/r agi` | 4 | 1 (FDRL009) |
| `door glass fx f/r` | 8 | 2 |
| `side mirror l/h` | 103 | 77 |
| `side mirror lh` | 0 | 77 |
| Items with a side mark (3,664), each searched by its own name: also finds another side | 1,300 | 0 |
| The same: no longer finds itself | | 0 |
| 2,159 names without a mark: different results | | 0 |
| Time for one search | 2.5 ms | 1.8 ms |

The trial didn't have the fallback to today's results: `bumper h/b` found nothing, and will find what it finds now.

**On the finished code** the same comparison gives the same figures, and `bumper h/b` finds its 213 as before.

## Tests (first, then locked)

`side-marks.json` (golden, beside `cases.json`): the owner's search with its four items and their real category; each of the four sides; `l/h` and `lh`; a name that writes `FR`; the mark only in the size; a mark nobody has (today's results); `f/` half typed; `4PK/855` and a part number with slashes as before; the mark together with a year and with a code's letters (rank 5). The existing cases stay as they are; the new ones have a catalogue of their own, because the door glasses' category (*… FRONT RIGHT LEFT*) would have changed what they find.

One case each in Stock position's and Find bill's tests.

## Verify

`pnpm check` and the whole `pnpm e2e`, with their output shown. The comparison above runs again on the finished code. **The owner, on staging:** the same search at the counter, and two or three the shop uses every day.

## Scope

- **In:** the above; POS spec §9; the rows of the ERP Test Suite sheet.
- **Out:** words for sides (`front right` finding `F/R`); other separators (`F-R`); the back office's search.
