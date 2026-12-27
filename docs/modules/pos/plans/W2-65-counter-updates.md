# W2-65 A counter gets a new version by itself

| | |
|---|---|
| **Module** | pos (`apps/pos/src/pwa/update.ts`, `main.tsx`, `App.tsx`, `db/pool.ts`). No look, key or text changes |
| **Status** | Accepted (owner, in chat, 2026-12-25: "Ok then build it") |
| **Refs** | POS-01, POS-17, rules 6 and 9, D-089, D-171; D-173 (new, changes when a new version may load); POS spec §3, §8; architecture §4.2 |
| **Test-first** | bugs: the failing tests committed and locked first |

## The faults

Seen on 25 Dec 2026: a staging counter still ran the version from before the storage repair (W2-63) after staging had the new one.

1. **An open counter stops looking for a new version** soon after its page has loaded. `F5` is blocked, so it keeps the old version until its window is closed and opened again.
2. **A counter that was just set up doesn't change over at all.** It downloads the new version, but the page never loads again.
3. **The page opened after a reload can stop** with *The counter's database cannot be opened*, because the old page is still letting go of the files. A counter that updates by itself would show this more often.
4. **Only an open bill holds a new version back.** A return, a customer payment, a drawer count or a bill being printed doesn't. That is rare today, but with regular looking it would happen in the middle of the day.

## What was tested (2026-12-25, today's build, nothing changed in the code)

| | Edge 159 | Chromium 109 |
|---|---|---|
| Looks for a new version after its page has loaded | at 2 s and 31 s, then no more | at 2 s, then no more |
| New version put up later, connection lost and back | stays on the old one | stays on the old one |
| Told to look | loads the new one | loads the new one |
| Told to look, on the first page since the setup | **stays on the old one** | **stays on the old one** |
| The same, when our own code loads the page again | loads the new one | loads the new one |
| Reload while the old page writes for 2.5 s | stops 4 of 4 | stops 4 of 4 |
| The same, waiting for the files | opens 4 of 4 | opens 4 of 4 |
| First window closed 1.5 s after a second one opened, waiting for the files | opens 4 of 4 | opens 4 of 4 |

*Looks* were timed for one minute. No setup was lost in any run.

## The fix

**Looking.** The counter asks for a new version every hour, when the connection comes back and when it locks (at most every 5 minutes). Offline or failed: nothing is shown, and it asks again next time.

**Loading it (D-173).** The new version loads only when **nobody is unlocked**: on the staff list, *This counter was removed* and the stop screens, with Counter health closed, and 30 seconds after the last key or click. Not during the setup, whose one-time code works once. A page nobody has touched yet doesn't wait, so in the morning the new version loads as the counter is opened.

- This covers returns, payments, the cash desk and printing without a list of pop-ups to keep up to date. A counter locks after 3 minutes without use and at closing time, so its turn comes every day.
- Today the rule is *no open bill*. The open bill is still kept for its person, as at every lock.
- A second window waits for its own turn; it is never reloaded in the middle of a bill by the first.
- The counter's log gets a line when it loads a new version (architecture §11.3).

**Opening the files.** When a file is still held by another page, the database worker tries that file again every 250 ms, for 10 seconds at most. The screen shows *Checking this counter…* meanwhile. A real second window still stops with today's message, after 10 seconds instead of at once. D-171 stays as it is: nothing is ever deleted.

The library has its own way of starting again (`forceReinitIfPreviouslyFailed`). It was tried and **failed 8 of 8 times**: after one failure it can't start a second time in the same worker.

## Tests

- `pwa/update.test.ts`: looks every hour, on reconnect and at lock; a failed look is silent; waits while someone is unlocked and for 30 seconds after a key; loads once; loads on a counter that was just set up; a second window waits for its turn.
- `App.test.tsx`: not while unlocked with an empty bill, in a return, on the cash desk or while choosing a PIN; allowed on the staff list; not while Counter health is open.
- `db/pool.test.ts`: files let go after a second are opened; files held for good stop it after 10 seconds, with every file still there. The W2-63 test stays as it is.
- `e2e/update.spec.ts` (new): the built counter with a second version put up while it is open.
- `e2e/storage.spec.ts`: a second window opens by itself once the first is closed; with the first still open it stops.
- By hand before the pull request: the table above again with the fix, in Chromium 109 and Edge.

## Documents

D-173, POS spec §3 and §8, architecture §4.2, the go-live run sheet (how a counter gets a version, and *close and open every window once* for this release) and the two runbooks that name a rollback.

## Good to know

- **The release that brings this must be picked up the old way**: close and open every POS window once more. After it, they do it themselves.
- **Going back to an older release:** if the newer one changed the counter's own database, the older one refuses to open it and the counter stops (*made by a newer version of the POS*). That is so today when a counter is reopened; after this it reaches every counter that is on within about an hour. The runbooks will say: when `apps/pos/src/db/migrate.ts` changed, repair with a new release instead of going back.

## Not in this plan

- The server telling counters about a release. An hour is soon enough, as releases go out after 20:00.
- A message or a button about new versions.
- Windows 7 itself: tested with Chromium 109 on Windows 11.

## Results (2026-12-25)

- The new tests failed before the fix (commit 5304231) and pass after it, unchanged. On the old counter the screen test ended with the page loading again under an unlocked salesman.
- `pnpm check` passed: format, lint, types, 4,155 unit tests, build.
- `pnpm e2e` (local, Edge): 114 passed, 1 skipped (`pos-look.spec.ts`, the picture comparison, which runs on CI only). After it came one small change (the staff list coming up at the start no longer counts as a lock); the 31 tests of the counter, its storage and its updates passed again with it.
- **The counter's windows in Chromium 109** (on Windows 11): 45 flows passed, among them the update, the two windows and the syncing.
- **A counter on its first page since the setup:** loads the new version 4 seconds after the connection comes back, once, in both browsers (tried on the stop screen, which needs no setup).

Different from the plan:

- **Not during the setup.** The plan named the setup screen among those where a new version may load; its one-time code works once, so it is left out.
- The W2-63 test says how long to wait (not at all); what it checks is the same.
- A test of the Return pop-up (`ReturnDialog.test.tsx`) failed once in a full run: it pressed `Enter` before the pop-up had put the cursor in the quantity. It now waits for the cursor. The pop-up is unchanged.

**After the merge (2026-12-26):** staging's own checks failed on *not while someone chooses their PIN*. The counter said that somebody was there a moment after the screen showed, so a version could have loaded in exactly that moment. It now says so as the screen is committed, and the test looks at that moment itself. Fixed in the pull request of W2-64.
