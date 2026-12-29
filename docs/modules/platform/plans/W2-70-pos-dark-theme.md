# W2-70 Light and dark on the POS, with a switch in the top bar

| | |
|---|---|
| **Module** | platform (PLT-13), in `apps/pos` only: `styles.css`, `App.tsx`, `counter/TopBar.tsx`, a new `theme.ts`, and the colour classes of the screens listed below. **Not** the back office, `packages/ui`, `packages/domain`, `packages/posting`, the API, the database, sync or anything printed |
| **Status** | **Accepted** (owner, in chat, 2026-12-29), without a shortcut key and built now; D-178 |
| **Refs** | PLT-13, POS-03, POS-14; D-178 (new; amends D-067, replaces D-121); keeps D-120, D-169, D-173, D-174, D-175; POS spec §7, §11; CLAUDE.md rules 6, 9, 10. Replaces the dropped plan [W2-08](W2-08-theme-per-counter.md) |
| **When** | Built now (owner, 2026-12-29; the proposal was the week of 4 January). The owner says when it is merged to `staging`: a release carries everything there |
| **Size** | one part, one branch, one pull request. About 1½ hours of Claude's working time, test and CI runs included (W2-69, of a similar size, took about 1¼ from accepted plan to the last pictures) |
| **Test-first** | Yes: the tests are committed before the code |
| **Mockup** | [POS counter in dark theme](https://claude.ai/artifact/9xmTYh8BFfSbYcsbTW9bhD) (private canvas; sample items, customer and prices) |

## The problem

The POS is always light (D-121, 23 November: no value in dark on the shop floor). On 29 December the owner asked for a light and dark switch on it.

The shared theme already has dark colours, but turning them on in the POS today would not work:

| What | Why it breaks in dark |
|---|---|
| **22 of the counter's colours are written as fixed values** (table heads, key labels, *Hold*, *Clear*, returns, boxes) | They would stay light on a dark page |
| **White words on solid colours**, 18 places in 12 files | White on the dark theme's orange is 2.9:1, on the green message 2.2:1. The letter in the user circle, 1.2:1, almost disappears, and so do the words of *Refund cash at desk* |
| **What is selected** | It would turn from the shop's orange (D-174) to the back office's blue |
| **The shared fields** (`dark:` styles in `packages/ui`) | They follow Windows, not our switch. A counter on a PC set to dark already gets slightly tinted fields today |

## What the owner agreed (29 December, in chat)

- The switch is in the **top bar**, as in the mockup.
- **Each counter remembers its own theme.** It starts in Light.
- It has no shortcut key.

## What the staff see

- **A small switch with a sun and a moon**, between the *pending* pill and the person's name. The lit one is the theme that is on. One press changes the whole screen at once.
- **On the counter and on the cash desk:** they share the top bar.
- **Any person may press it.** It changes only this counter, and stays after a lock, a restart or a new version, also offline.
- **The keys stay where they were:** a press never takes the cursor out of the search or off the bill, so the next scan arrives.
- **In Light, nothing else changes,** not by one pixel. The one exception is a PC whose Windows is set to dark: its slightly tinted fields become plain, as on the other counters.

| Stays light | Why |
|---|---|
| The lock screen, and the setup and stop screens | The lock screen's pictures are drawn on white (D-175). A dark one needs new pictures |
| Everything printed | As D-120: paper never depends on the screen |

There is **no *System* choice**: Windows 7, which some counters run, has no dark setting to follow.

## How

| Choice | Why |
|---|---|
| **`apps/pos/src/theme.ts`** keeps `light` or `dark` in this browser (`erp.pos.theme`). Missing, odd or blocked: Light | It is a choice about one screen, not business data: nothing to sync, no new column, no migration, and the local database isn't touched (rule 9) |
| **`App` sets `data-theme` on `<html>` only while someone is unlocked**, in a layout effect; every other phase is light | The lock screen stays right without a line changed in it, and pop-ups, which are drawn outside the app's root, follow too. The counter always opens locked, so nothing is needed in `index.html` before the first paint |
| **The 22 fixed colours become variables** in `apps/pos/src/styles.css`, with the same light values, and dark ones in one block under `@media screen` | `@theme inline` writes a fixed value straight into each class, so a theme can't change it. On screen only, so paper keeps the light values |
| **That block also sets the page, the lines, the focus and the selection** | Otherwise the shared dark values win, and what is selected turns blue |
| **White words get the ink that belongs to their colour:** `primary-foreground`, `bad-ink`, a new `ok-ink`, a new `warn-solid-ink`, or `surface` on the dark-grey ones | All are white in Light, so Light doesn't change. In dark they are dark |
| **`dark:` follows our switch:** one `@custom-variant dark` line in the POS's own `styles.css`, and a written-out fill for its fields | `packages/ui` stays untouched. Written out because Chrome 109 has no `color-mix()` |
| **The switch** is one button (`role="switch"`, *Dark theme*, on or off) in `TopBar`, with `keepKeys`; not on the lock screen | A screen reader hears one thing with two states |
| **No shortcut key** (owner) | The switch is pressed rarely, and with the mouse. It is the one exception to *a key for everything* (POS-03) |

**Files with white words to change:** `BillLines`, `BottomBar`, `CustomerStrip`, `PaymentPad`, `TopBar` (counter); `MainButton` (desk); `ManagerPin` (pop-ups); `CustomerDialog`, `HealthDialog`, `HoldDialogs`, `PaymentDialogs`, `ReturnDialog` (screens). The logo tile keeps its orange and its white letters in both themes.

### The dark colours

The shared dark values stay as they are: page `#0e141a`, panels `#161e26`, words `#e3e8ed`, grey words `#94a1ad`, orange `#f07440`, green, amber and red. The counter's own:

| Colour | Dark | Colour | Dark |
|---|---|---|---|
| Table head / its words | `#1a232c` / `#8d9ba8` | *Hold*: edge / words / key | `#6b5518` / `#f0cc6a` / `#4d3d10` |
| Row lines / panel lines | `#232e38` / `#2b3743` | *Clear*: edge | `#6b2b26` |
| Selected / marked in a return | `#2e2019` / `#231c18` | *Online*: edge | `#1f5a3c` |
| Focus and field with the keys | `#f07440` | Counter code: fill / edge / words | `#3a2116` / `#6b3a22` / `#f79a70` |
| Key label / the stronger one / its words | `#26323d` / `#283541` / `#a9b6c2` | Money back | `#f0a050` |
| Box edge / quiet fill / words while off | `#384754` / `#1c2630` / `#7f8d9a` | Returned rows / their head / its words / edge | `#2a1f12` / `#3a2915` / `#f5b877` / `#6b4a22` |
| Icons that only decorate | `#5d6b78` | This bill's part of the credit bar | `#8fa1b3` |
| The line just added | `#3f3210` | Orange button under the mouse | `#f58a5e` |

Calculated for the pairs in use: every word has at least 4.5:1 on what is behind it. The build checks it again on the real screens.

## Order

1. Failing tests, committed.
2. **The colours only, without the switch,** then a CI run: every look-picture of the counter and the cash desk must still match as it is. That proves Light didn't change.
3. The theme and the switch. Now the pictures with the top bar change, by the switch alone, and are taken again.
4. The walk through every screen in dark, and what it finds.
5. Docs: D-178, PRD PLT-13, POS spec §7 and §11, both READMEs, the rows of the ERP Test Suite sheet.

## Tests written first

- **Theme** (`theme.test.ts`): Light when nothing is kept, when it is odd and when storage is blocked; a choice is kept and read back.
- **The app** (`App.test.tsx`):
  - with Dark kept, the lock screen is light, unlocking turns dark, and locking turns light again, also by the auto-lock;
  - a press on the switch changes it at once and keeps it.
- **Top bar** (`TopBar.test.tsx`): the switch says its name and state, on a counter and a cash desk; it isn't there on the lock screen; a press leaves the keys in the search.
- **Colours** (`colours.test.ts`, as the back office has): no fixed white, black or hex in a class name, except the lock screen, paper and the logo tile. No colour in `@theme` is a fixed value, and every colour of the counter has a dark one.
- **e2e:**
  - `pos-look.spec` and `z-desk-look.spec`: at **every screen they already visit**, the theme is turned to dark for a moment and every word is measured against what is behind it: at least 4.5:1, or 3:1 for large figures. Words of buttons that are off are left out.
  - A new `z-pos-theme.spec`: a scan arrives in the search right after a press; the theme stays after a reload while offline; a bill printed from a dark counter uses the light colours; at 1366 × 768 and 1366 × 690 the top bar cuts no word with the longest state it can show (offline, bills that need attention, 1,234 pending).
  - New dark look-pictures: a bill, a return, the Cash pop-up, a manager's approval, Stock position, the cash desk and its count.

Tests of the money rules, posting and sync aren't touched; if one must change, the work stops and asks.

## Verify

1. `pnpm check` and the whole `pnpm e2e` with their output, and the dark pictures beside the mockup in the pull request.
2. `git diff` shows nothing changed outside `apps/pos`, `e2e` and `docs`.
3. **On staging, by the owner:** a sale, a return, a manager's approval, Stock position, Find bill, and a count at the cash desk, all in dark; lock and unlock; a bill printed from a dark counter.
4. **On a Windows 7 counter:** the switch, and the colours in Chrome 109.

## Risks

| Risk | Mitigation |
|---|---|
| Someone presses the switch by mistake | One press puts it back. No bill, price or setting is touched |
| The bright lock screen after a dark counter, and white clearing into dark on unlock | Known and accepted for now: the lock screen stays as the owner chose it. A dark one can follow as its own task |
| Dark is hard to read in strong daylight | Light is the start, and each counter goes its own way |
| Two people who share a counter prefer different themes | The counter's theme wins; one press changes it |
| Cleared browser data, or a new PC | Back to Light |
| A screen added later forgets dark | The colour test fails on a fixed colour, and on a colour without a dark value |

## Out of scope

A dark lock screen; a theme per person; a *System* choice; setting a counter's theme from the back office (W2-08); any change to the light look.

## The owner's answers (29 December)

1. **A key for the switch?** No (recommended was `Alt+N`).
2. **When?** Built now, not in the week of 4 January.

## Decision

**[D-178](../../../06-DECISION-LOG.md): the POS gets a light and dark switch in its top bar, kept per counter, Light by default.** Replaces D-121 (the POS stays Light) and amends D-067 (set by a manager): any person may press it, because it changes only how one screen looks. The lock screen and paper stay light.

## Results (29 December)

- **CI, on `0c232e6`:** format, lint, types and the build clean; 4,404 unit and 838 integration tests pass; the whole `pnpm e2e`: 126 passed.
- **Light didn't change.** Every old look-picture was compared with the new one, pixel by pixel. The lock screen, the setup, the eight pop-ups of the cash desk and the two pictures of the payment buttons are the same files. In the others the switch is the only change this work made.
- **Dark can be read.** Every word is at least 4.5:1 (3:1 when large) on the 23 screens the look tests visit, and they keep measuring it. Once, by hand, the same measurement ran inside the POS while 81 other flows used it in dark: 37 screens and pop-ups, nothing weaker.
- **Found by measuring, and fixed:** the grey *0* in an empty amount box was 3.1:1, and the number of waiting bills at the desk 4.35:1. The box edge is `#384754` for that, not the `#3b4b59` first planned.
- **Seven pictures in dark:** a bill, a return, *Cash*, a manager's approval, *Stock position*, the desk and its count. The switch in them still says light, because the look tests turn only the colours; `z-pos-theme.spec` presses the real one.
- **One picture lost its green message:** *Bill held* goes by itself after 4 seconds, so the picture of a return without a receipt depended on how fast the CI was. The test now waits until it is gone.
- **Nothing changed** outside `apps/pos`, `e2e` and `docs`; no migration, no change to the sync contract.
- **Test sheet:** POS-227 to POS-231.
- **Left:** the owner's check on staging (Verify 3) and a Windows 7 counter (Verify 4).
