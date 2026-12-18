# Correct a bill: its red toasts go by themselves

| | |
|---|---|
| **Issue** | none (branch `correct-bill-toast-fades`) |
| **Module** | back office: Correct a bill (W2-50, W2-52) and its toasts (`apps/backoffice/src/ui/notify.tsx`) |
| **Status** | Asked for by the owner in chat (2026-12-18): "The error toast on the correct a bill screen stays forever but it should go away automatically after few seconds." Small fix: one PR, this plan its first commit |
| **Refs** | W2-12 owner answer 6 and D-127 (green toasts fade, red ones stay until closed); W2-52 (the whole bill's problems as a toast) |
| **Size** | about ½ hour |

## The problem

Pressing *Correct the bill* while something is wrong shows the whole bill's problem as a red toast (W2-52): *Nothing is changed yet*, *The payments must add up to the new total*. A refusal from the server shows the same way. Like every red toast in the back office (answer 6), it stays until closed, and pressing again adds another.

## The change

- `notify.problem(text, { fades: true })`: a red toast that goes by itself after **6 seconds**. Green toasts fade after 4 s; a problem gets a little longer to be read. It can still be closed first.
- Correct a bill's two red toasts use it: the whole bill's problem on a press, and a refusal from the server.
- Every other red toast in the back office stays until closed, as answer 6 says. Only this screen was asked for.

## Tests

- `ui.test.tsx`: a fading problem is still there after 3 s and gone after 7 s; a plain one stays (existing test).
- `CorrectBillScreen.test.tsx`: the press-time problem and the server's refusal are both sent as fading problems.
