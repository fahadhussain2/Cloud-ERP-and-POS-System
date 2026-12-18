# Fix: a shortcut pressed just after the screen changes runs the old action

| | |
|---|---|
| **Issue** | none (seen as flaky POS tests; branch `fix-shortcuts-latest`) |
| **Module** | platform: the keyboard layer (POS-03, D-066) in `packages/ui/src/shortcuts.ts` |
| **Status** | Asked for by the owner in chat (2026-12-18, "Do this task here"). Small fix: one PR, this plan its first commit |
| **Refs** | POS-03, D-066; CLAUDE.md working rules (bug fix = failing test first) |
| **Size** | about ½ hour |
| **Test-first** | Yes: a hook test that fails today, committed and locked before the change |

## The problem

`useShortcuts` keeps the screen's actions in a ref, which a **passive** `useEffect` updates after each render. React runs passive effects later than the commit. Between the two, the screen already shows its new state, but a key still runs the action from the render before.

The cash desk's `Alt+M` is `open !== null && openCashOut()`. Pressed just after the session appears, it still sees `open === null` and does nothing. People are not this fast, but tests are, and a loaded machine widens the gap. Two POS tests fail this way now and then:
- *refuses a pay back above what the fitter owes* (Alt+M);
- *opens a session with its float (Alt+O) and counts it to close (Alt+X)*.

Run six at a time, about 1 run in 18 fails; under `pnpm check` with coverage, about 1 in 3.

## The fix

Update the ref in a **layout** effect, which runs in the same commit as the screen change. A key pressed once the new screen is on the page then runs the new action. The listener, `enabled` and `matchKey` are unchanged. No screen looks different, and no POS or back-office code changes.

## Tests

- `packages/ui/src/ui.test.tsx`: a key pressed in the same commit as a state change runs the action of that state. Failing today, committed and locked first.
- The POS cash-desk test file, run 10 times in a row and six at a time under load, all passing. `pnpm check` green.
