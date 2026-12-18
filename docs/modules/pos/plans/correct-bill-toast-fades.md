# Red toasts go by themselves, on every back-office screen (D-161)

| | |
|---|---|
| **Issue** | none (branch `correct-bill-toast-fades`) |
| **Module** | back office: its toasts (`apps/backoffice/src/ui/notify.tsx`), every screen |
| **Status** | Asked for by the owner in chat (2026-12-18). First for Correct a bill ("The error toast on the correct a bill screen stays forever but it should go away automatically after few seconds"), then "All screens". Small fix: one PR, this plan its first commit |
| **Refs** | D-161 (new), amending D-127's owner answer 6 (green toasts fade, red ones stay until closed); W2-12; W2-52 |
| **Size** | about ½ hour |

## The problem

A red toast (a problem that isn't one field's: no connection, no permission, a refusal, Correct a bill's *Nothing is changed yet*) stays until it is closed (answer 6). Pressing again adds another, so they pile up.

## The change

- **Every red toast in the back office closes by itself after 6 seconds.** The × still closes it sooner.
- Green toasts are unchanged: they close after 4 s. A problem gets a little longer to be read.
- The counter (POS) has no such toasts and is unchanged.

The first commits of this PR did it for Correct a bill only, with a `fades` option. With "All screens" the option goes: `notify.problem` always fades.

## Tests

- `ui.test.tsx`: a result is gone after 4 s; a problem is still there after 4 s and gone after 6 s; either can be closed first.
- The screens' tests find their red toasts at once, so they are unchanged. The e2e flows are run to check none waits on an old red toast.
