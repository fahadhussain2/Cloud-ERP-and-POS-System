# W2-35 The bill's barcode: Code 128, short enough for the scanner

| | |
|---|---|
| **Issue** | #293 |
| **Module** | pos (printing: `apps/pos/src/print/`), and `packages/print` (a new Code 128 drawer). **The counter's screens don't change**; `packages/ui`, `packages/domain`, sync and the server don't change |
| **Status** | Built (2026-12-07); accepted by the owner (2026-12-07, option 1 in chat, plan PR #294) |
| **Refs** | POS spec §13 (printing); POS-09, POS-16; D-048 (print profiles), D-055 (A5 landscape, Code 39), W2-19 (the bars' size); D-127 (the POS keeps its look); D-146 (proposed here) |
| **Depends on** | nothing |
| **Size** | about half a day, plus a print test at the shop |
| **Test-first** | A bug: failing tests committed and locked first |

## The problem

After W2-19 the cash-desk scanner still didn't read the printed bill. On 2026-12-03 the owner got a **test sheet**: the same bill code (`C02-S000001 18750`) drawn ten ways, A to J. They printed it at 100% and scanned every row (2026-12-07):

| Row | Barcode | Narrowest bar | Width | Read? |
|---|---|---|---|---|
| A | Code 39, `C02` only | 13.3 mil (0.339 mm) | 31 mm | yes |
| **B** | **Code 39, the bill as it prints today (W2-19)** | 13.3 mil | **100 mm** | **no** |
| C | Code 39 | 11.4 mil (0.290 mm) | 85 mm | **no** |
| D | Code 39 | 10.0 mil (0.254 mm) | 75 mm | yes |
| E | Code 39 | 8.7 mil (0.220 mm) | 65 mm | yes |
| F | Code 39, about the width before W2-19 | 7.5 mil (0.190 mm) | 56 mm | **no** |
| G | Code 39, the bill number only | 13.3 mil | 70 mm | yes |
| H | Code 128 | 13.3 mil | 78 mm | yes |
| I | Code 128 | 10.0 mil | 59 mm | yes |
| J | Code 128 | 8.7 mil | 51 mm | yes |

That shows two limits:

1. **Longer than about 80 mm doesn't read.** B (100 mm) and C (85 mm) fail; everything up to 78 mm reads. The scanner sees a strip about 80 mm wide. W2-19 made the bars thick enough, but that also made the code 95–110 mm long, outside that strip.
2. **Bars under about 8 mil don't print cleanly.** F fails at 56 mm. That was the fault before W2-19.

A bill's barcode has to stay **under about 75 mm with its narrowest bar at about 10 mil**, for every cash due the shop can have.

## Options

The width of the bill code at 10 mil (`C02-S000001` and the cash due):

| Cash due | Code 39 | Code 128 |
|---|---|---|
| Rs 3,000 | 71 mm | 53 mm |
| Rs 18,750 | 75 mm | 56 mm |
| Rs 1,25,000 | 79 mm | 56 mm |
| Rs 12,50,000 | **82 mm** | 59 mm |
| Rs 12,50,000, sequence past 999,999 | **86 mm** | 62 mm |

1. **Code 128 at 10 mil (chosen).** About 53–62 mm, about 15–20 mm under the limit for any bill. Every scanner reads Code 128 out of the box; this one read it at all three sizes.
2. **Code 39 at 10 mil.** A one-number change, but it already sits at 75 mm for an ordinary bill, and a 6-digit cash due puts it back in the range that failed.

## Design

### 1. `packages/print`: a Code 128 drawer

- **`code128.ts`**, beside `code39.ts` and shaped like it:
  - `encodeCode128(text)` gives the symbol values, check value included;
  - `code128Svg(text, options)` draws the bars as SVG;
  - `code128Width(text, options)` gives the drawing's width;
  - `Code128Error` is thrown for an empty text or a character outside printable ASCII (space to `~`).
- **The shortest encoding for our codes:** code set B for letters, `-` and space; code set C (two digits per symbol) for runs of 4 or more digits. An odd run puts its first digit in set B, so the run ends in set C. No `FNC1`, so it is plain Code 128, not GS1-128.
- **Options as Code 39's:** `module` (the narrowest bar), `height`, `quiet` (in modules, at least 10), `mm`. With `mm: true` the drawing carries its real size, as W2-19 does for Code 39.
- **A golden file**, `golden/code128.json`: the values and the check for a few codes, worked out by hand from the standard's table. Among them the bill codes above, a refund (`C03-R000012 -500`) and a bill paid without cash (`C03-S000413 0`).
- **Code 39 stays** for the item labels (D-055, D-106). Nothing about labels changes.

### 2. The bill

- **`page-style.ts`:** `BILL_BARS` becomes Code 128 options: module **10 mil (0.254 mm)**, 11 mm tall, a quiet zone of 10 modules (2.54 mm) on each side. 0.254 mm is 3 dots at 300 dpi and 6 at 600 dpi, so every bar prints at the same width. Code 128's bars are 1–4 modules, so 0.254 to 1.016 mm.
- **`BillPrint.tsx`** draws the bill code with `code128Svg` instead of `code39Svg`. The width follows the code, as now.
- **The code's text doesn't change:** `billCode` still gives `<bill number> <cash due in whole rupees>`. The scanner types the same characters, so everything that reads it (`parseBillCode`: the cash desk, a return, a void) reads it exactly as before. The text printed under the bars is the same too.
- **The print profile:** `code_type: barcode` now means Code 128, for every tenant. D-048 already assumed Code 128; D-055 made it Code 39 only to match the legacy bill. No profile option is added.

### What doesn't change

- **The counter's screens:** only the printed bill's bars change. `e2e/pos-look.spec.ts` passes unchanged, with no new screenshots.
- The bill's layout, words, margins, white page, page sizes and silent printing (W2-19, W2-27).
- The cash desk's slips: they print no barcode.
- The item labels and their Code 39 (back office).
- The bill code's content, `billCode`, `parseBillCode`.

## Tests

**Written first, failing, then locked** (`node .claude/hooks/bugfix-lock.mjs lock …`)

- `packages/print/src/code128.test.ts`:
  - each golden code gives its values and check (`golden/code128.json`);
  - digit runs: 4 or more use set C; an odd run's first digit is in set B; 2–3 digits stay in set B;
  - every symbol is 11 modules with 3 bars, and the stop is 13 modules;
  - with `mm: true` the `<svg>` carries its width and height in mm, and its width is `code128Width`;
  - an empty text and a character outside printable ASCII throw `Code128Error`.
- `apps/pos/src/print/BillPrint.test.tsx` (replaces W2-19's test of the Code 39 sizes):
  - `C03-S000412 3000` is drawn as Code 128, **53.086 mm** wide (209 modules × 0.254 mm), 11 mm tall, its narrowest bar 0.254 mm and its widest 1.016 mm;
  - a 7-digit cash due stays **under 62 mm**, with the same narrowest bar;
  - a refund code (with `-`) is drawn too;
  - the text under the bars is unchanged.

**Kept green:** `code39.test.ts` and the labels' tests and e2e; `sale-document.test.ts` (`billCode`, `parseBillCode`); the counter, cash desk and return flows; `pos-look` with its current pictures.

## Verify

- `pnpm check`;
- `pnpm e2e` (all flows; `pos-look` in CI, unchanged);
- `git diff --name-only origin/staging...HEAD -- packages/ui` shown **empty**; the diff under `apps/pos` listed in the PR, all print-only;
- a printed PDF of a bill with a small cash due and one with a 7-digit cash due attached to the PR (made-up names and numbers);
- **after merge, at the shop (W1-01, go-live checklist):** print bills from a staging counter on the **HP LaserJet P1005**, one with a small cash due and one with a 6-digit cash due. Scan each **into the cash desk**: it should open the bill and its cash due, not just beep. Tick the checklist item, or note what failed.

## Order

1. Failing tests → lock.
2. `packages/print`: `code128.ts`, its golden file, the exports.
3. The bill: `BILL_BARS` and `BillPrint.tsx`.
4. Unlock. Docs:
   - D-146 as built; a line under D-055 pointing to it;
   - POS spec §13 (the print profile's `code_type`, *Bill code*);
   - architecture §4.5 (the bill code), PRD POS-16 and Q7, the glossary's *Print profile*, the POS README's file table;
   - "as built" notes here.

One branch off `staging`, one PR.

## Risks

- **The scanner's other settings:** some scanners add a prefix or turn Code 128 off. This one read rows H–J, so not here. The shop test scans into the cash desk, which checks the typed text and not just the beep.
- **The printer's own scaling:** if the P1005's driver shrinks the page ("fit to page"), the bars get thinner. At 10 mil there is room down to about 8.7 mil (rows E and J read). The shop test prints from the counter as it is set up.
- **Bills already printed with Code 39:** only on staging, before go-live (1 Jan 2027). A reprint gives the new barcode, and the code printed under the bars can still be typed at the cash desk.

## Out of scope

- The item labels (they scan; D-106).
- The signed QR and the thermal templates (D-048).
- The bill code's content.
- The counter's screens and `packages/ui`.

## Decision

[D-146](../../../06-DECISION-LOG.md).

## As built (2026-12-07)

- **Bugs first:** the tests and the golden file were committed failing (a stub `code128.ts` threw) and locked, then the drawer and the bill were built.
- **A slip in the tests, fixed in its own commit:** two tests placed Start B's third bar at module 5, 2 wide. Start B is `2 1 1 2 1 4`, so it is at module 6 (after the quiet zone), 1 wide. The drawer was right; the golden values, worked out by hand, all matched the first time.
- **`packages/print/src/code128.ts`:** `encodeCode128`, `code128Width`, `code128Svg`, `Code128Error`, shaped like `code39.ts`. The bar table is the one that printed the owner's test sheet (rows H–J read).
- **The bill:** `BILL_BARS` (`page-style.ts`) is Code 128 options, module 0.254 mm; `BillPrint.tsx` draws with `code128Svg`. `C03-S000412 3000` is 53.086 mm; a 7-digit cash due stays under 62 mm.
- **Docs:** D-146 accepted and built, a line under D-055; POS spec §13; architecture §4.5; PRD POS-16; the glossary; the POS README.
- **Still to do after merge:** the shop test on the HP LaserJet P1005, scanning into the cash desk (W1-01, go-live checklist).
