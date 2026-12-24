# W2-60 Recalling a held bill never drops the open one

| | |
|---|---|
| **Module** | pos (`apps/pos/src/db/held.ts`, `Alt+C` in `CounterScreen.tsx`, one text), one error code in `packages/domain`. No look or key changes |
| **Status** | Accepted by the owner (2026-12-24, in chat); a small fix, its plan in its PR |
| **Refs** | POS-08, POS-12, W1-12 (hold and recall), W1-13 (returns), W2-39 (Labour Charges, D-149); POS spec §17 and §19; CLAUDE.md rule 6 |
| **Test-first** | a bug: the failing tests committed and locked first |

## The bugs

Found while planning the counter's new design (W2-59).

1. **A bill of Labour Charges only is lost.** With such a bill open, `Shift+F8` says it will hold it and recall the other. The recall counted only items, so it skipped the hold and put the recalled bill in its place. The Labour Charges were gone, without a message.
2. **A marked return with nothing sold is replaced** by a recall, without a word. Nothing was recorded yet, but the marking was lost.
3. **`Alt+C` does nothing on a marked return.** The spec says it clears the whole bill (§19); it has counted items (later Labour Charges too) and not returned lines. Recall was the only way out besides paying or adding an item, so it must work before recall can refuse.

## The fix

- **Recall counts what a hold counts** (`billLineCount`: items and Labour Charges). The open bill is held in the same local transaction, so neither can be lost halfway.
- **Over a marked return with nothing sold, recall is refused** and both bills stay: *Your open bill is a return. Finish the refund or clear it (Alt+C) first.* Such a bill still can't be held, as before.
- **`Alt+C` clears a marked return too**, after the same question.

An exchange (a return with new items) is held in the swap, as today.

## Tests

- `apps/pos/src/db/held.test.ts`, on real SQLite: the bill of Labour Charges is held in the swap, exactly as it was, and refused without the swap; the marked return refuses the recall and both bills stay.
- `apps/pos/src/App.test.tsx`: the swap over Labour Charges on the screen; the refused recall with its message, `Alt+C`, then the recall opens. Its fake counter had the same mistake and now keeps the worker's rule.

## Not in this fix

**Reissue** (after a void) also replaces a marked return, for the same reason. W2-59 changes what a reissue does with an open bill, and should cover this case.

## Results (2026-12-24)

- The three failing tests failed before the fix (commit 3d71f5a) and pass after it. The swap over Labour Charges on the screen already passed: the screen was right, the recall underneath wasn't.
- With only the recall fixed, the return test still failed at `Alt+C`, which showed bug 3 on its own.
- `pnpm check` passed (format, lint, typecheck, 3,921 tests, build).
- `pnpm e2e` (local, Edge): 107 passed, 1 skipped (`pos-look.spec.ts`, the picture comparison, which runs on CI only).
