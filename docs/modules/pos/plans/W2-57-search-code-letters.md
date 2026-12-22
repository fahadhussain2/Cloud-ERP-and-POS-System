# W2-57 Search on the counter: find items by the letters of their code

| | |
|---|---|
| **From** | The owner in chat, 2026-12-22: `CLCD0` finds items, `CLCD` finds none |
| **Module** | pos (`apps/pos/src/search/search-index.ts`). **Not** the screens, `packages/domain`, the API or the back office |
| **Status** | Accepted (owner, 2026-12-23, in chat: "only that one change about search"), with the recommendation of question 1 |
| **Refs** | POS-02, CAT-02; POS spec §9; W1-03, W2-48 (D-157). New decision: D-168 |
| **Size** | Small: one PR, this plan in it. No migration, no sync change, no new text on screen |

## The problem

The counter takes the text as the start of a code only when it has **a digit and at least 4 characters** (spec §9, rank 3). Letters alone are looked for only in words: the name, variant, spec, brand, origin, category name and vehicles. `CLCD` starts none of those, so the counter says nothing was found, though 120 items have a code starting with it.

The rule was made for part numbers (W1-03). It overlooked the shop's own codes: all 20,252 are **4 letters, then digits**, and the letters are the category (268 groups in `dec14`). The back office's items list already finds them.

## Design

**A new last rank, 5: the letters of a code.**

| Rank | Match | Example |
|---|---|---|
| 1–4 | As today | |
| **5** | Text of **4 or more letters** that starts an item's code | `CLCD` finds CLCD001, CLCD002, … |

- **Below everything else.** The first four ranks give the same items in the same order as today; rank 5 only adds items after them. It matters for the 27 groups whose letters also start a word in some name (`HORN`, `PLUG`, `RING`, `SEAL`): name matches stay on top.
- **Order inside rank 5:** active items first, then **by code**, so the list reads CLCD001, CLCD002, … (The other ranks put shorter names first, which means nothing here.)
- **Only the item's own code,** not OEM or other numbers.
- **3 letters or fewer** find nothing by code, as today: `CLC` would mix several groups.
- **At most 50 results,** as today. 149 of the 268 groups fit; the other 119 are cut at 50 (`CLCD` has 120, the largest 550). The answer below is about those.

**Where it applies:** the counter's search box, the Stock position (`Alt+I`) and the item search of a no-receipt return, since all three use the same search. It works offline, and needs no new data on the counter.

**What changes for the person typing:** `CLCD` and `Enter` adds the first item of the list to the bill, as `belt` and `Enter` does today. Until now `CLCD` and `Enter` did nothing. A scanned label is a whole code (rank 1), so scanning doesn't change.

## Decided

1. **The letters may be combined with other words** (question 1, as recommended). `CLCD sony` would list only the items of that group with a word starting with *sony*, in any order, as words work today. Without it, a group of more than 50 can be narrowed only by adding digits.
   It is what makes the 119 larger groups usable, and it is the same small piece of code: each word may start a word of the item, or, with 4 or more letters, its code. An item that needed its code to match gets rank 5.

## Tests first

`apps/pos/src/search/cases.json` (golden), with a few items added whose names don't contain their code's letters:
- the letters of a code list the group, active items first, then by code; the same in small letters;
- 3 letters: nothing;
- letters that also start a word: the name matches first, in today's order, then the rest of the group;
- letters that start only an OEM number: nothing;
- letters and a word, in either order; letters and a word that isn't in the group: nothing.

`search-index.test.ts`:
- a group of 80 gives the first 50 by code;
- a renamed, deleted or new item pulled later is right in the group;
- the speed test on a Delux-sized catalog also runs `CLCD`-like text, within its present limit.

**All existing cases stay as they are and must pass unchanged:** that is the proof that ranks 1–4 didn't move.

**End to end** (`e2e/counter.spec.ts`, the existing search flow): the letters of a code list its group, on the counter and in the Stock position.

## Steps

1. Tests, seen failing.
2. `search-index.ts`: rank 5 and its order.
3. Docs: POS spec §9 (the table, the order), D-168.
4. A check on this PC with the real catalog (the rehearsal copy, 20,163 items): every one of the 267 groups is found by its letters (236 found nothing before); `CLCD` gives 50 of 120 in the order of the codes; for each group the items found before stay first and in the same order; 1,505 ordinary searches (words, codes and names of 301 items) give the same results in the same order; a median of 3 ms, 11 ms at most.
5. `pnpm check`, the integration tests and the full `pnpm e2e`, then the PR to `staging` when the owner asks.

## Risks

| Risk | What limits it |
|---|---|
| Letters and `Enter` add an item by mistake | The first result is highlighted before `Enter`, as for words today; the line shows on the bill and can be removed |
| A slower search | One more comparison per item, only for text with 4 or more letters; the speed test holds the limit |
| Someone takes 50 results for the whole group | As today for any wide search |

## Out of scope

- More than 50 results, or scrolling through a whole group.
- The back office's search, and the customer search.
- Long bank names in the payment windows, and the counter's refined look (mockup of 22 Dec): the owner discusses those later.
- Matching the letters of a code from the middle.
