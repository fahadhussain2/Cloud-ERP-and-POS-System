# W2-62 Two faults in today's Return (F3)

| | |
|---|---|
| **Module** | pos (`apps/pos/src/screens/ReturnDialog.tsx`, `apps/pos/src/bill/bill-state.ts`). No look, key, text or rule changes |
| **Status** | Asked for by the owner (2026-12-25, in chat); a small fix, its plan in its PR |
| **Refs** | POS-12, W1-13 (returns, D-100), W2-37 (the void's scan), W2-39 (Labour Charges, D-149); POS spec §19 |
| **Test-first** | bugs: the failing tests committed and locked first |

## The faults

Found while building the new counter's returns (W2-59 part E). Both are in production, and the shop opens on this counter on 1 January 2027.

1. **A scan can open the wrong bill.** A scanner types the number and `Enter` at once. `Enter` took the first row of the list on the screen, which could still be the answer for a part of the number: on the way to `C01-S000014`, `C01-S00001` finds bill 1. The same in *No receipt*: a scanned code could add another item.
2. **An exchange shows the returned item's internal ID.** Every edit of the bill kept only the names of the items sold on it. With the first new item, the returned item's name became its ID, and a refunded fitter *Unknown*. Only on the screen: the document and the print were right.

## The fix

- **`Enter` waits for the list of the whole text,** then takes its first row, as the void does since W2-37. Text typed after `Enter` takes the wait back; nothing found opens nothing. *Open bill* waits the same way.
- **The bill keeps the names of what is returned** and of the fitters refunded, as long as the return is on it.

## Tests

- `apps/pos/src/screens/return-scan.test.tsx`: the scanned bill opens, by `Enter` and by the button; nothing opens when it isn't found or the text changed; without a receipt the scanned item is added.
- `apps/pos/src/bill/bill-state.test.ts`: the names stay through a new item, and go with the return.

## Not in this fix

The new counter (W2-59) has its own `ReturnDialog`, which waits for the bill's list already; the same wait for its *No receipt* items goes into part E.

## Results (2026-12-25)

- The failing tests failed before the fixes (commits 5e1d948 and c99a0b2: a scan of bill 14 opened bill 1; the returned item had no name) and pass after them.
- `pnpm check` passed (format, lint, typecheck, 3,926 tests, build).
- `pnpm e2e` (local, Edge): 107 passed, 1 skipped (`pos-look.spec.ts`, the picture comparison, which runs on CI only).
- `packages/ui`, the API, the database and the back office aren't touched.
