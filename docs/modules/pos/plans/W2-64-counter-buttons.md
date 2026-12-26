# W2-64 Find bill and Void leave More; Clear shows its key and its colour

| | |
|---|---|
| **Module** | pos (`apps/pos/src/counter/BottomBar.tsx`, `BillActions.tsx`, `CounterScreen.tsx`). No key, rule or data changes |
| **Status** | Asked for by the owner (2026-12-25, in chat, after trying the new counter); a small change, its plan in its PR |
| **Refs** | D-172; W2-59 (D-169, the bottom bar and More), D-053 (each action shows its key); POS spec §11 |
| **Test-first** | the two tests of the bar and of Clear, seen failing on the counter of 25 Dec |

## The change

1. **The bottom bar has six buttons:** *More* `F1`, *Return* `F3`, *Recall* `Shift+F8`, *Stock position* `Alt+I`, *Find bill* `Alt+P`, *Void* `Alt+V`. More keeps *Price tier* `F7`, *Counter health* `Alt+S` and the keys of the bill lines.
2. **Clear shows `Alt+C`**, like the buttons beside it, and is **red**: red words on white with a light red edge. It was grey, so it looked switched off beside the others, while it is the one button there that can't be undone. It isn't filled: *Hold*, beside it, is the one used all day.
3. **The messages have less room** beside six buttons: 378 px at 1366 wide with a Recall badge, against up to 660 before. The buttons are 6 px narrower, the message is in 13 px, and nine texts are shorter, so that every one is read whole in its two lines. A message still covers nothing and moves nothing.

| Text | Now |
|---|---|
| A quantity that isn't allowed | *That quantity isn’t allowed: up to 9,999, and whole unless sold by length or volume.* |
| More comes back than is left | *That's more than can still come back of that line. Start the return again.* |
| Labour above a new limit | *Labour is above the shop's new limit. Remove it and add it again for an approval.* |
| The bill can't be saved | *This bill can’t be saved here. Don’t lock or reload: finish it, and call the manager.* |
| No payment methods yet | *The payment methods aren't on this counter yet. Wait for the sync, then try again.* |
| No fitters yet | *No fitters here yet. Add them in the back office (Fitters), then wait for the sync.* |
| The money of a void has arrived | *The money for C01-S000412 has arrived: return what comes back, so the refund is recorded.* |
| A void of a corrected bill | *That bill was corrected in the back office. Use a return on its new version.* |
| A void of a bill not paid yet | *A payment hasn't reached the shop yet. Once the customer completes it, return the bill.* |

## Tests

- `App.test.tsx`: the bar's six buttons in order, each opening its pop-up by mouse and giving the keys back; More holds only *Price tier* and *Counter health*; Clear shows its key.
- End to end, at 1366 × 768 and 1366 × 690: the counter still fits, a message and More move nothing, and none of the twelve longest messages is cut.
- `pos-look.spec.ts`: the pictures with the bottom bar or Clear are taken again from CI.

## Not in this change

The counter health pop-up and the cash desk screen: mockups first, on the design canvas, then their own plan.

## Results (2026-12-25)

- The two tests of the bar and of Clear failed on the old counter and pass now.
- `pnpm check` passed: format, lint, types, 4,142 unit tests, build.
- `pnpm e2e` (local, Edge): 112 passed, 1 skipped (`pos-look.spec.ts`, the picture comparison, which runs on CI only). An earlier run on a busy PC failed: one page opened before the page closed just before it had let go of the database files, so the counter stopped with *The counter's database cannot be opened*. It is not from this change and is proposed as its own task.
- Seen in a real browser at 1366 × 768: the six buttons, Clear beside Hold, and a message beside the buttons.
