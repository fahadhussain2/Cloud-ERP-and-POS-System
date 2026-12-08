# W2-37 Void a bill: a scan chooses the bill scanned

| | |
|---|---|
| **Module** | pos (`apps/pos/src/screens/VoidDialog.tsx`). A POS behaviour fix: no look or text changes |
| **Status** | Accepted by the owner (2026-12-08, in chat: "Yes, fix it"); a small fix, its plan in its PR |
| **Refs** | POS-11, W1-12 (Void a bill), W1-23 (the JazzCash question) |
| **Size** | about ½ hour |
| **Test-first** | a bug: the failing test committed and locked first |

## The bug

CI on `staging`, 2026-12-08 (the merge of #297): `till.spec.ts` "a bill paid by JazzCash…" voided another bill.

*Void a bill* lists this counter's bills of today, newest first, filtered by a query on the counter's database as the number is typed. Enter chose from the list **on screen**. A scan types the bill's number and Enter in one burst, so Enter can come before the filtered list is back. It then chose the first bill of the old, unfiltered list.

On CI the first bill was one an earlier test (`sync.spec.ts`, offline for 8 hours) sold with the clock 9 hours ahead: 00:34, still today before the 04:00 cutoff, so at the top. The test passes or fails by the time of day CI runs.

At the shop: a scanned paper bill could open the void of the counter's newest bill instead. The approval screen names the bill and a manager's PIN is needed, so it would likely be caught, but it must not happen.

## The fix

- The dialog remembers which text the list on screen was found for.
- **Enter** chooses the selected bill only when that list is for what is typed now. Otherwise it waits, and chooses the first bill of the right list as soon as it is back (the one Enter would have chosen).
- A click on a bill in the list still chooses that bill (what the person saw).
- Nothing else changes: no look, text or keys.

## Tests

- `apps/pos/src/screens/VoidDialog.test.tsx` (new, failing first): the number typed and Enter before the filtered list is back chooses the bill scanned, never the newest one.
- The end-to-end flows (`pnpm e2e`) pass, `till.spec.ts` included.

## Results

- The new test failed before the fix (it chose `C01-S000019`, the newest bill), commit 43a0b4d, and passes after it.
- `pnpm check` passed (format, lint, typecheck, tests with coverage, build).
- `pnpm e2e` (local, Edge), run at 15:50 Karachi, the window in which CI failed: 89 passed, 1 skipped (`pos-look.spec.ts`, the screenshot comparison, which runs on CI only). `till.spec.ts:547` passed.
