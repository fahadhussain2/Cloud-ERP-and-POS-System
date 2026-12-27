# W2-67 The counter's new lock screen

| | |
|---|---|
| **Module** | pos: `apps/pos` only, on sales counters and the cash desk. **Not** the back office, `packages/ui`, `packages/domain`, the API, the database, sync or any printed slip |
| **Status** | **Accepted** (owner, in chat, 2026-12-27), as one part on one branch |
| **Refs** | PLT-01, PLT-04, POS-14; D-053, D-089, D-130, D-169, D-173, D-174; POS spec §5, §6, §7, §8, §14; CLAUDE.md rules 6, 9, 10. D-175 (new) |
| **When** | Built now and merged to `staging` as soon as it is done and checked (owner, 2026-12-27; the proposal was from 11 January). A release takes everything in `staging`, so the next one carries it |
| **Size** | one part, one branch, one pull request. About 2 to 3 hours of Claude's working time (the six parts of W2-59 took about 7), test and CI runs included |
| **Test-first** | Yes: the tests are committed before the code |
| **Mockup** | The private design canvas, page *Lock screen*, last row: *Light C with square names*. Its people are made up. Where this plan and the board differ, the plan says so |

## The problem

The lock screen is what the staff see most often after the counter itself, and it still has the look from before the new counter (W2-59): a plain card with a list of names. After 5 wrong PINs a manager goes through three screens to unlock someone.

## What the owner chose (27 Dec, in chat)

A white background with the brake disc at the bottom, the big clock and date on top, and the names as **small square tiles with initials, five in a row**. Choosing a name blurs the background, and the counter opens out of the same blur, as on a MacBook. Profile pictures come later, as a feature of their own.

## What the staff see

| Step | On screen |
|---|---|
| **Locked** | The time and date, the names, the disc. Whoever used this counter last is already selected, so `Enter` goes straight to their PIN. After the page loads again, nobody is |
| **A name chosen** | The disc blurs, the tile glides to the middle, and the PIN box is under it: *Enter your PIN*, *Your open bill is waiting*, or *Enter the PIN your manager gave you*. *Number pad* opens a pad for the mouse |
| **Right PIN** | The blur clears and the counter comes forward, in under a second |
| **Wrong PIN** | Today's message with the tries left, under the box |
| **5 wrong PINs** | One card instead of three screens: *Faisal Khan is locked*, the managers who may unlock, and the manager's PIN. Choosing a locked person shows it at once, without typing a PIN first |
| **First PIN** | *Choose your own PIN*, with the rules ticked off while typing |
| **Lock** | The counter disappears at once, then the lock screen fades in |

**By key:** the arrows move over the tiles (up and down by a row), `Enter` picks, `Esc` goes back. Typing works anywhere: a short code picks its person at once, as today; the first letters of a name leave only the matching tiles bright.

**More than ten people:** with 11 to 15 the clock is smaller and higher, and there are three rows. Above that the names scroll under the clock, and typing finds them.

### What stays

- **Every rule of the PIN:** 4 to 6 digits, 5 tries, who may unlock, the temporary PIN online only, the audit events, auto-lock after 3 minutes and at closing time. `tryUnlock`, `managerUnlock`, `autoLockDue` and `pinProblem` aren't touched.
- **The open bill** waits for its person, as today.
- **New versions** still load only while the counter is locked, 30 seconds after the last key (D-173).

### Where it differs from the board

- **The top bar is the counter's own**, at its own height, so nothing jumps when the counter opens. On the lock screen it has no line under it and no *Locked* label. *Offline*, *N bills need attention*, the long-offline warnings and *Counter health* (`Alt+S`) stay there (POS spec §7); a cash desk still says *Cash desk*.
- **The counter can be used before the movement ends.** On the board the keys work after about a second. Here they go to the counter as soon as it is there.
- **Two lines of text go:** *Every bill is recorded under the person who unlocked the counter* and the *Or type your short code* box. The staff hear both in the training.

## How

| Choice | Why |
|---|---|
| **The blur is a second picture.** The disc and its blurred copy are two WebP files (23 KB and 4 KB), stacked; only opacity and position change | A live blur is slow on the shop's old PCs |
| **`webp` is added to `globPatterns`** in `apps/pos/vite.config.ts` | Without it the pictures aren't stored on the counter, and the lock screen is bare offline |
| **The counter is mounted only after a right PIN**, as today. The lock screen's last picture stays over it, without catching clicks or keys, and starts to clear once the counter has been drawn | The board loads the counter while the PIN is typed. In the app that would put a customer and a bill on the page before anybody has unlocked it. Waiting for the first drawing also avoids a stutter on a slow PC |
| **An animation that doesn't end never blocks:** the picture is removed after one second in any case | A movement must not stand between the salesman and a customer |
| **Windows' *no animations* setting** gives plain changes without movement | Accessibility, and a way out for a very slow PC |
| **A PIN of more than 6 digits is never tried**: it is cleared, *A PIN has 4 to 6 digits*. The box doesn't cut it off at 6 | Typing now works anywhere, so a barcode scanned at the lock screen could pick a person by the first digits and use up one of their 5 tries |
| **A person's colour** comes from their place in all the staff this counter knows, by id (ids grow with time), out of eight colours without orange | Nobody's colour changes when a person is added or leaves, and orange keeps meaning *selected* (D-174). The names are always there, so nothing depends on the colour |
| **The clock follows the shop's time zone and language** (`Intl`), and is drawn again only when the minute changes | Rule 10; no work while the counter is idle |
| **`object-position: bottom`** on the pictures | The counter's window is also used at 1366 × 690: the disc stays, the empty white is cut |
| **The rules' ticks** are read from `pinProblem`'s answer, which checks in a fixed order | The rules stay in one place |

### Files

- **New:** `apps/pos/src/lock/`: `LockScreen.tsx` (background, clock, steps), `StaffTiles.tsx`, `PinStep.tsx`, `LockedStep.tsx`, `Opening.tsx` (the picture over the counter), `find-staff.ts` (typing, arrows), `person-colour.ts`, the two pictures.
- **Changed:** `App.tsx` (the last person, `openBill` for the *waiting* line, the opening), `TopBar.tsx` (its quiet look), `ChoosePinScreen.tsx`, `styles.css`, `locales/en.json`, `vite.config.ts`.
- **Reused:** `useManagerPin` and `ManagerPin` (W2-59 part D) for *is locked*, with today's `findUnlockers`.
- **Gone:** `UnlockScreen.tsx`, `StaffPicker.tsx` and the two list components of `ApproverPicker.tsx`. `useApprovers` stays.

## Tests

- **Unit:** finding by code, first letters and any word of a name; the arrows at every edge with 1, 8 and 13 people; a colour that stays when someone is added or leaves; the clock in Karachi's time while the PC is in another zone.
- **`App.test.tsx`:** the last person is selected, nobody after a reload; a 13-digit scan uses up no try; a locked person is shown as locked at once; the manager's unlock and both audit events; nobody who may unlock; a temporary PIN offline; nothing of the counter is on the page before the right PIN; a key typed during the opening reaches the search; the opening is gone after a second even when its animation never ends; `Alt+S` over the lock screen takes the keys. **Today's tests of the PIN rules stay as they are**; only how they find a name or a box may change.
- **End to end**, at 1366 × 768, 1366 × 690, 1280 × 720 and 1920 × 1080: nothing overlaps or is cut, with 8, 10 and 13 people and with the long-offline warning. Offline after a reload, both pictures are there.
- **`pos-look.spec.ts`:** `unlock` is taken again from CI, and the PIN, *is locked* and first PIN are new. The clock is hidden in the pictures. **Every other picture must stay the same.**
- **By hand:** Chromium 109, then **a real Windows 7 counter in the shop**, before the release: choosing a name and opening the counter, ten times each.
- `pnpm check` and `pnpm e2e` locally before each push.

## Risks

| Risk | Answer |
|---|---|
| The movement stutters on Windows 7 | Tried there before the release. The movement is in one file and `styles.css`, so it can be made simpler or taken out without touching the screen |
| The staff have just learned today's screen | The steps are the same: name, PIN, `Enter` |
| A wrong picture of who is selected: `Enter` opens the last person's PIN for somebody else | It still needs that person's PIN, and the name is large above the box |
| Something is wrong after the release | The counter's database doesn't change, so going back is one release (D-173) |

## Documents

With the code: POS spec §5 (the steps, the keys, the scan), §6 (how it locks), §7 (the quiet top bar) and §11 (the keys), the module's README, and D-175 in the decision log.

## Not in this plan

- **Profile pictures**, set by the admin in the back office. They need storage, a small copy on each counter for offline use, and each person's consent. The tile has room for one, and the initials stay for whoever has none.
- A background each shop chooses for itself.
- Zorbix's name on the lock screen.
- The setup, stop and *This counter was removed* screens.

## Results (2026-12-27)

| Check | Result |
|---|---|
| Format, lint, typecheck, build | clean |
| Unit tests | 4,306 passed. Then `Esc` while a PIN is checked was added, with its test: the 159 tests of `App.test.tsx` passed again |
| End-to-end, all of it, locally in Edge | 121 passed; the 2 picture comparisons run only on CI's Linux |
| Screens | nothing covered or cut at 1366 × 768, 1366 × 690, 1280 × 720 and 1920 × 1080, with 8, 13 and 20 people (with 20 the names scroll), and offline for 2 days with its warning |
| Chromium 109 | the lock screen's flows passed in it on Windows 11. Playwright turns on experimental features there, so CSS too new for the shop is caught by `old-chrome.test.ts`, not by this run |

Different from the plan:

- **A scan is also known by its speed.** The length alone lets a short barcode through: with a short code of two digits, one of 8 leaves six for the PIN. Keys as fast as a scanner's are never tried.
- **The counter grows from a little smaller** (96 %), not from larger as on the board. A counter larger than its window could be scrolled by the field that takes the keys; a test found it.
- **What was typed is forgotten after 10 seconds**, or the next person's short code would be added to it.
- **`Esc` waits while a PIN is checked**, or a right one would open the counter over the names.
- The blurred picture was made again without the fine blocks it had on the board.
- **The other end-to-end flows run with animations off:** they measure where things stand to a part of a pixel. The movement has its own test, `e2e/z-lock-screen.spec.ts`.
- `pos-look.spec.ts` has the names, the PIN and *is locked*. The first PIN is checked for its size and place instead: it would need one more person with a temporary PIN there.

**Still to do by hand:** a real Windows 7 counter, before this goes to production.
