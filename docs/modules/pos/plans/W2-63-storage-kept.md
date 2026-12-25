# W2-63 A counter never deletes its own database

| | |
|---|---|
| **Module** | pos (`apps/pos/src/db/pool.ts`, new; used by `worker.ts`). No look, key or text changes |
| **Status** | Asked for by the owner (2026-12-25, in chat: "Build the repair"); a small fix, its plan in its PR |
| **Refs** | Rule 9, POS-01, D-010, D-039, D-054, D-089; D-171 (new); POS spec §2, §3 |
| **Test-first** | a bug: the failing test committed and locked first |

## The fault

Some pilot counters asked for the shop code and a one-time code again after a few days. Their database was gone, and any bill not yet synced with it.

The storage library (`@sqlite.org/sqlite-wasm`, `opfs-sahpool`) lets one window at a time hold the database's files. When it can't open them, it **deletes them all** to start afresh. Current Chrome and Edge refuse that while another window holds the files. Chrome 109, the last one for Windows 7, does not. Two ways lead there:

- the counter is opened in a **second window**;
- the page **reloads while its old worker is still busy**, as it can after a release on a slow PC.

The window that was open goes on selling, so nobody notices until the counter is opened again.

## What was tested (Chromium 109.0.5414, 2026-12-25)

| | Chromium 109 | Edge 159 |
|---|---|---|
| A second window | setup lost 5 of 5 | 0 of 5 |
| Reload, storage quiet | 0 of 25 | 0 of 25 |
| Reload, storage busy for 1.5 s or 3 s | setup lost 12 of 12 | 0 of 12 |

The real counter did the same in Chromium 109: after a second window it showed *Set up this counter*.

Not proven: that every loss in the pilot had this cause. Clearing the browser's data looks the same, and this fix doesn't stop that.

## The fix

The counter's database worker **refuses every delete** in the browser's file storage, as current Chrome does. The one exception is the empty file the library makes and removes at every start to try the storage. The counter then shows the message it already has (*The counter's database cannot be opened … close other POS windows, and reload*), and *Check again* finds everything there.

Not a patch of the library: that needs a change in how releases are built, and it has to be made again for each new version.

## Tests

- `apps/pos/src/db/pool.test.ts`: the real library on a small file storage that deletes as Chrome 109 does. A second window can't open the files; none is gone; opened again, the counter is still set up. It also fails if a new version of the library deletes in another way.
- `e2e/storage.spec.ts`: the real counter in two windows.

## Not in this fix

- A counter that waits by itself for the old page instead of showing the message. The message has a button for it.
- Windows 7 itself: D-054 still asks for Windows 10 or newer.

## Results (2026-12-25)

- The failing test failed before the fix (commit ad86aa2: 6 files before the second window, none after) and passes after it, unchanged.
- **Chromium 109 with the fix:** setup lost 0 of 5 with a second window, 0 of 12 with a busy reload.
- **All screen flows with every counter window in Chromium 109:** 108 passed, 1 skipped (`pos-look.spec.ts`, the picture comparison, which runs on CI only). Before the fix, `storage.spec.ts` ended on *Set up this counter*.
- Chromium 109 ran on Windows 11, not on Windows 7 or a shop PC.
