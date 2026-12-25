# W2-61 Enter does what a pop-up's main button says

| | |
|---|---|
| **Module** | pos (`FormDialog` in `apps/pos/src/screens/BillDialogs.tsx`). No look, text or key changes |
| **Status** | Asked for by the owner (2026-12-25, in chat); a small fix, its plan in its PR |
| **Refs** | D-053 (Cancel `Esc`, a main button that does what `Enter` does), W1-23 (D-111, the payment question); POS spec §11, §12, §18 |
| **Test-first** | a bug: the failing tests committed and locked first |

## The bug

Found while planning the counter's new pop-ups (W2-59 part C). A pop-up with no field to type in gave the keys to its **first** button, not to its main one, although the main one shows the `Enter` hint. So `Enter` did the opposite of what the screen says:

| Pop-up | What Enter did |
|---|---|
| The payment question before a void or a return (*Has the shop's account received …?*) | Answered **No**, and went on to the approval of the void. The risk: a bill whose money has reached the shop is voided instead of returned |
| *Clear this bill?*, *Reissue now*, an even exchange, and the desk's *bill not here yet* | Cancelled |
| On account; a refund in cash or to the account | Cancelled: nothing was finalized |

Seen in the browser on 25 Dec 2026: on a bill paid by Raast, `Alt+V`, Enter on the bill and Enter on the question led to *Approval needed* for the void.

## The fix

When a pop-up opens and has no field, its main button gets the focus. Unchanged: a pop-up with a field starts on it; the recall list takes the keys itself; a main button that can't be pressed yet (an approval before a name is picked) leaves things as they were.

## Tests

- `apps/pos/src/screens/first-focus.test.tsx`: where each of these pop-ups starts, and three that must not move.
- End to end, with the real key: the JazzCash question opens the return, not the void; a refund and a sale on account are finalized; a bill is cleared.

## Not in this fix

The new frame of W2-59 part C replaces `FormDialog` and keeps this rule; this test then covers it.

## Results (2026-12-25)

- Five tests failed before the fix (commit dc580aa) and pass after it; the three that guard today's behaviour passed both times. The test's types were named afterwards, with no change to what it checks, and it was run against the old code again: the same five failed.
- Format, lint, typecheck and build passed; 3,929 unit tests passed.
- `pnpm e2e` (local, Edge): 107 passed, 1 skipped (`pos-look.spec.ts`, the picture comparison, which runs on CI only).
