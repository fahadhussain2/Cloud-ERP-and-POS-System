# POS counter (`POS`)

| | |
|---|---|
| **Status** | In progress: W1-02 (POS shell), W1-03 (catalog and search), W1-05 (bill building) and W1-06 (finalize and print) and W1-09 (customers and credit) merged; W1-12 (hold, void and reissue, D-099) and W1-13 (return and exchange, D-100) done and verified on staging, with W1-23's payment checks before a void (D-111); W1-22 (customers in the back office) done and verified on staging (D-109); the Stock position screen (`Alt+I`, spec §20) with the cost price behind `C` with W2-48 (D-157, [plan](plans/W2-48-stock-position.md)): part A merged, part B in review; Find bill (`Alt+P`: any counter's bill of the branch's last 90 days as an invoice, a marked copy) with W2-49 (D-158, [plan](plans/W2-49-find-bill.md)): done: parts A and B merged (#337, #338, #339); the owner's staging check left; Find bill's periods and sorting, a return that leaves it open and a print that moves nothing with W2-76 (D-185, [plan](plans/W2-76-find-bill-periods.md)): done, in production since 2 Jan 2027; finding every bill with an item on it, and a manager's PIN for a return from one, with W2-77 (D-186, [plan](plans/W2-77-find-bill-by-item.md)): parts A and B built, in review; the counter's new design with W2-59 (D-169, [plan](plans/W2-59-counter-redesign.md)): plan accepted 25 Dec, parts A (the frame) and B (the bill) merged into the branch `w2-59-counter`, part C (the pop-ups for selling) in review; released after the first full week of January; one row of payment buttons, and methods shown or hidden in the back office, with W2-69 (D-177, [plan](plans/W2-69-payment-methods-shown.md)): in review; light and dark, with a switch in the top bar, with W2-70 (D-178, [plan](../platform/plans/W2-70-pos-dark-theme.md)): in review; a barcode on the pick list that opens its held bill, with W2-72 (D-181, [plan](plans/W2-72-pick-list-barcode.md)): in review, released on or after 4 Jan 2027; the printed bill shared with the back office, with W2-74 (D-183, [plan](../reports/plans/W2-74-bill-print-and-on-hand.md)): in review, released with it |
| **Requirements** | 17 (POS-01…POS-17) |
| **Feature spec needed** | Yes: checkout screen and keyboard map; local DB and storage guardrails |

## Scope

The offline PWA on counter PCs: search, bill, tiers and overrides, customers, payment pad and tender, credit control, hold, printing and bill code, void, return/exchange, numbering, status, rounding, print profiles.

## Requirements

Full wording is in [the PRD](../../01-PRD.md). Wave 1 = critical path for go-live, Wave 2 = rest of the MVP.

| ID | Summary | Wave |
|---|---|---|
| POS-01 | Installable PWA on Chromium (Chrome/Edge). | 1 |
| POS-02 | Omni-search: one input that matches code, barcode scan, OEM/alternate numbers (normalized), name words in any order, and vehicle tags. | 1 |
| POS-03 | Fully keyboard-driven: function-key map, no mouse needed, visible shortcut hints. | 1 |
| POS-04 | Bill lines: quantity, unit price (from tier). | 1 |
| POS-05 | Customer selection: walk-in by default, fast search by name, phone or code. | 1 |
| POS-06 | Tender: cash (optional cash received, Enter = exact amount → change), bank/Raast, JazzCash, Easypaisa, card. | 1 |
| POS-07 | Credit control: limit check (synced balance + local unsynced) and offline daily cap per customer. | 1 |
| POS-08 | Hold / park bills and resume them on any counter; only an owner deletes one (D-180, W2-71). | 1 |
| POS-09 | Finalize → print the bill silently to the device's default printer (local or shared network printer) using its print profile (POS-16). | 1 |
| POS-10 | Reprint (marked REPRINT, logged). | 1 |
| POS-11 | Void with permission, PIN and reason within the void window; optional linked reissue. | 1 |
| POS-12 | Return / exchange screen per W6, including bill lookup (90 days; no legacy bills, D-100), reason and condition, no-receipt flow with PIN, return window and non-returnable… | 1 |
| POS-13 | Per-device document numbering, gapless and never reused (e.g. | 1 |
| POS-14 | Status bar: online/offline, last sync, unsynced count, warnings when offline longer than a threshold. | 1 |
| POS-15 | Cash rounding per tenant rule (e.g. | 1 |
| POS-16 | Print profiles: a tenant default, overridable per device. | 1 |
| POS-17 | Payment pad under the bill total. | 1 |

## Related

PRD W1–W7, W15; architecture §4 (offline design), §8 (printing); D-001–D-013, D-047–D-053; prototype: Tijara POS

## Domain core (`packages/domain`, W0-08, D-079)

The exact building blocks every checkout rule uses. They are pure functions; golden cases are in `packages/domain/golden/`.

| Function | What it does |
|---|---|
| `money(v)`, `add`, `sub`, `negate`, `sum` | `Money` = whole minor units (paisa). Accepts the database's bigint text. Refuses fractions and unsafe values. |
| `qty(v)`, `parseQty(text)` | `Qty` = thousandths of a unit (1.5 m = 1500) |
| `mulQty(qty, unitPrice)` | Line amount, rounded half away from zero |
| `mulBp(amount, bp)` | Amount × rate in basis points (1% = 100 bp) |
| `roundCash(amount, increment)` | Cash rounding to the tenant increment → `{ rounded, adjustment }` (POS-15) |
| `allocate(total, weights)` | Largest-remainder split that always sums exactly (bill discounts, refunds) |
| `parseMoney(text, minorUnits)` | Typed text → exact minor units; extra decimals are an error |
| `businessDate(instantMs, timeZone, cutoffHour)` | Business date with the 04:00 cutoff (D-056); the time is always passed in |
| `DomainError.code` | A stable error code for i18n messages and API exceptions |

## Counter shell (W1-02, D-089)

What every later counter task builds on ([spec](spec.md), [plan](plans/W1-02-pos-shell.md)):

| Part | Where (`apps/pos/src`) |
|---|---|
| Local database: SQLite WASM in a worker on OPFS, numbered migrations, outbox guard | `db/worker.ts`, `db/migrate.ts`, `db/repo.ts`; the UI calls it through `db/client.ts` |
| Storage checks that stop the counter (spec §3) | `storage/checks.ts`, `screens/StopScreen.tsx` |
| Setup: the key pair in IndexedDB, enrollment, device token | `device/keys.ts`, `device/session.ts`, `screens/SetupScreen.tsx` |
| Pull loop (startup, after unlock, every 60 s, when back online) | `sync/pull.ts` |
| Unlock from the staff list, 5-try lock, auto-lock | `unlock/unlock.ts`, `App.tsx`; the lock screen in `lock/` (W2-67, D-175) |
| How the counter opens out of the lock screen (W2-67) | `lock/Opening.tsx`, `counter/Frame.tsx`, `styles.css` |
| Choose your own PIN after a temporary one (online only) | `sync/pin.ts`, `lock/ChoosePinStep.tsx` |
| Status bar at the top (POS-14) | `screens/StatusBar.tsx` |
| Offline app shell; updates wait until no bill is open | `vite-plugin-pwa` in `vite.config.ts`, `pwa/update.ts` |

The screens talk only to the `Counter` interface (`counter.ts`), so they are tested with a fake; `counter-browser.ts` is the real one. End-to-end flows: `e2e/counter.spec.ts` (`pnpm e2e`). Setting up a shop PC: [infra/counter-setup.md](../../../infra/counter-setup.md).

## Catalog and search (W1-03)

[Plan](plans/W1-03-catalog-search.md), [spec §9](spec.md), [sync spec §3](../sync/spec.md).

| Part | Where |
|---|---|
| The catalog datasets and their column lists (shared by API and counter) | `CATALOG_COLUMNS` in `packages/contracts/src/sync.ts` |
| Local catalog tables (schema 2), applying pages, loading the catalog | `apps/pos/src/db/migrate.ts`, `db/repo.ts` (`applyPull`, `loadCatalog`) |
| The search index: four match ranks, patched per page, warmed after loads | `apps/pos/src/search/search-index.ts`, golden cases in `search/cases.json` |
| The Stock position's table: the same search, sorted by a column over everything found (D-179) | `apps/pos/src/db/stock-position.ts`; what a column compares, `position()` in `search/search-index.ts`, `search/sort.ts` |
| One part-number normalizer for importer and counter | `normalizeIdentifier` in `packages/domain` |
| The counter screen: what each key does, and its pop-ups | `apps/pos/src/screens/CounterScreen.tsx` |
| The counter's frame (W2-59 part A): top bar, search with its results, bottom bar with *More*, messages, small buttons, the empty and the printed bill | `apps/pos/src/counter/` |
| The bill on the counter (W2-59 part B): the customer strip with the walk-in's phone, the lines and what is typed in their boxes, a scan that lands in one, the totals and the payment pad | `apps/pos/src/counter/` (`CustomerStrip.tsx`, `BillLines.tsx`, `use-line-box.ts`, `box-keys.ts`, `BillTotals.tsx`, `PaymentPad.tsx`, `method-name.ts`), `apps/pos/src/bill/line-box.ts`; the discount rule `discountedPrice` in `packages/domain/src/bill.ts` |
| The keys on the lines (W2-80, D-189): where `Q`, `P`, `D` and `Shift+D` go, from box to box, and what tells a scan from a person | `lineKey`, `readBoxKey` in `apps/pos/src/counter/box-keys.ts`; `go`, `began`, `goesOn` in `use-line-box.ts` |
| The counter's pop-ups (W2-59 part C): the frame, tiles, amount boxes and numbered lists | `apps/pos/src/popup/` (`Popup.tsx`, `parts.tsx`, `amount-text.ts`, `split.ts`) |
| The frame of the two pop-ups that take the whole window, Find bill and Stock position (W2-59 part F) | `apps/pos/src/popup/FullPopup.tsx` |
| Find bill by an item on it (W2-77, D-186): what may be an item, the items sold and their bills, and the screen's part of it | `asksForItems` in `apps/pos/src/search/bill-query.ts`, `itemsSold` and `findBillList` in `apps/pos/src/db/find-bill.ts`, `apps/pos/src/screens/FindBillItems.tsx` |
| A manager's approval, one for whatever asks (W2-59 part D) | `apps/pos/src/screens/ApprovalDialog.tsx`; who may approve and their PIN in `apps/pos/src/unlock/approve.ts` |
| Return and exchange (W1-13; one step back at a time and *Change*, W2-59 part E) | `apps/pos/src/screens/ReturnDialog.tsx`, what is typed in `apps/pos/src/popup/return-marks.ts`; the rule `replaceReturn` in `packages/domain/src/return.ts` |
| What pays a bill: cash, a method, split, on account, a refund | `apps/pos/src/screens/PaymentDialogs.tsx`, `SplitDialog.tsx`, `paying.ts` |
| The counter's own colours, light and dark, over the shared theme (the back office keeps its own) | `apps/pos/src/styles.css`; which theme is on, `apps/pos/src/theme.ts` (W2-70) |

**Look and feel:** every screen is built from `packages/ui` ([README](../../../packages/ui/README.md)): shadcn/ui on Radix and Tailwind with the Tijara POS tokens (D-066).

## Bill building (W1-05)

[Plan](plans/W1-05-bill-building.md), [the note (W2-75)](plans/W2-75-bill-note.md), [spec §10–§11](spec.md).

| Part | Where |
|---|---|
| The bill rules: amounts, the bill discount split, what a price needs, who may approve, approval validity, every edit, typed prices and discounts (golden cases in `golden/bill-*.json`) | `packages/domain/src/bill.ts` |
| What a line takes from the catalog (tier price with the default tier as fallback, floor, fractional units), the tiers | `billItem`, `tierPrices`, `tiers` in `apps/pos/src/search/search-index.ts` |
| The open bill per person (local schema 4), saved after every change | `apps/pos/src/bill/` (`open-bill.ts`, `bill-state.ts`, `use-open-bill.ts`), `open_bills` in `db/repo.ts` |
| An approver's PIN, checked offline | `apps/pos/src/unlock/approve.ts` |
| The bill panel, the dialogs (a price for an item without one, bill discount, tier, clear), the key map | `apps/pos/src/screens/BillPanel.tsx`, `BillDialogs.tsx`, `CounterScreen.tsx` |
| The note on the bill (W2-75, D-184): tidied, its box beside the totals, a scan in it told by its speed | `billNote` in `packages/domain/src/bill-note.ts` (`golden/bill-note.json`); `apps/pos/src/counter/NoteBox.tsx`, `box-keys.ts` |
| New versions: looked for by the counter, loaded only when nobody is unlocked (W2-65, D-173) | `apps/pos/src/pwa/` (`update.ts`, `unattended.ts`), `main.tsx`, `App.tsx` |

## Finalize and print (W1-06)

[Plan](plans/W1-06-finalize-and-print.md), [spec §12–§13](spec.md), [sync spec §6.1](../sync/spec.md).

| Part | Where |
|---|---|
| The tender rules, quick cash, the rounded total, document numbers, the bill code and the sale document (golden cases in `golden/tender*.json`, `sale-*.json`, `quick-cash.json`, `document-number.json`, `bill-code.json`) | `packages/domain/src/tender.ts`, `sale-document.ts` |
| The sale document's wire schema | `SaleDocumentV1` in `packages/contracts/src/documents.ts` |
| The bill code's Code 128 bars as SVG (D-146; golden `golden/code128.json`); Code 39 for the item labels | `packages/print/src/code128.ts`, `code39.ts` |
| The checkout datasets (payment methods, print profiles, the device's own row) | `CHECKOUT_COLUMNS` in `packages/contracts/src/sync.ts`, `datasetSource` in `apps/api/src/sync/routes.ts` |
| Local schema 5, the finalize transaction, recent bills, reprints | `apps/pos/src/db/checkout.ts`; signing after the commit in `counter-browser.ts` |
| The payment pad and the Cash, method and Split popups | `apps/pos/src/counter/PaymentPad.tsx`, `apps/pos/src/screens/PaymentDialogs.tsx` |
| The printed bill, one for the counter and the back office (W2-74, D-183): the page, its page size, its words and its styles; its Unit column and the Disc column on a bill with a discount on a line (W2-27, D-139; W2-79, D-188); a copy made from the server's bill | `packages/print/src/bill/` (`BillPrint.tsx`, `page-style.ts`, `en.json`, `bill.css`, `from-bill-view.ts`), imported as `@erp/print/bill` |
| Printing it on the counter, the desk's slips and the pick list | `apps/pos/src/print/` (`print-bill.tsx`, `DeskSlipPrint.tsx`, `PickListPrint.tsx`); their styles in `styles.css`; the counter's words with the bill's, `apps/pos/src/words.ts` |
| Reprint (`Alt+P`) | `apps/pos/src/screens/ReprintDialog.tsx` |

## Hold and recall (W1-12)

[Plan](plans/W1-12-hold-void-reissue.md), [every counter (W2-71)](plans/W2-71-held-bills-everywhere.md), [the pick list's barcode (W2-72)](plans/W2-72-pick-list-barcode.md), [the pick list with prices (W2-73)](plans/W2-73-pick-list-prices.md), [spec §17](spec.md).

| Part | Where |
|---|---|
| The hold check and the label (golden cases in `golden/hold.json`); what a held bill's steps say, what came off, the last line, the prices since (`golden/held-*.json`) | `packages/domain/src/hold.ts`, `held.ts` |
| Holding, the list, the recall and its swap, putting back, deleting, the old held bills taken over (local schema 21) | `apps/pos/src/db/held.ts` |
| The steps (`P`): written with their outbox row, laid over the pulled rows until the server has them | `apps/pos/src/db/held-steps.ts` |
| Asking the server for a held bill | `apps/pos/src/sync/open-held.ts` |
| The pick list's barcode (W2-72): what is a held bill's number, whose it is, and the scan on the counter | `heldNumber` in `packages/domain/src/held.ts` (`golden/held-number.json`); `heldAtNumber` in `apps/pos/src/db/held.ts`, `apps/pos/src/sync/held-number.ts`; `openScanned` in `CounterScreen.tsx` |
| What a sold line shows as its rate and its discount (W2-79, D-188), one rule for the counter, the paper, the pick list, Find bill, *Bill details*, *Correct a bill* and the reports | `shownLine` in `packages/domain/src/shown-line.ts` (`golden/shown-line.json`); `rate` on the bill's line and the document |
| The figures of a bill before it is paid (W2-73): the pick list with prices, the back office's held bill, and when prices may print | `billFigures`, `pricesApproved` in `packages/domain/src/bill-figures.ts` (`golden/bill-figures.json`, `golden/bill-prices-approved.json`); `pricesFor` in `CounterScreen.tsx`; `figuresOf` in `apps/api/src/reports/held.ts` |
| Finding in the list, and when a bill was held | `apps/pos/src/bill/held-list.ts` |
| Who may delete one or take one over | `heldOwners`, `checkHeldApprover` in `apps/pos/src/unlock/approve.ts` |
| The back office's list, a held bill's page and the owner's delete | `apps/api/src/reports/held.ts`; `HeldBillsScreen.tsx`, `HeldBillScreen.tsx`, `HeldDeleteDialog.tsx` in `apps/backoffice/src/reports/` |
| The Hold and Recall dialogs (`F8`, `Shift+F8`) | `apps/pos/src/screens/HoldDialogs.tsx`, `CounterScreen.tsx` |

## Void and reissue (W1-12)

[Plan](plans/W1-12-hold-void-reissue.md), [spec §18](spec.md).

| Part | Where |
|---|---|
| Who may void, the void check, the void document, the server's review (golden cases in `golden/void*.json`); the reissue's open bill (`reissue.json`) | `packages/domain/src/void.ts`, `reissue.ts` |
| The wire schema (family V) and the bill status answer | `SaleVoidV1`, `BillStatusResponseSchema` in `packages/contracts` |
| Today's bills, what a desk knows itself, the void transaction | `apps/pos/src/db/void.ts` |
| The live cash desk check | `apps/pos/src/sync/bills.ts` |
| The Void and reissue pop-ups, the payment question, the approval, the VOID print | `apps/pos/src/screens/VoidDialog.tsx`, `PaymentQuestionDialog.tsx`, `ApprovalDialog.tsx`, `CounterScreen.tsx`, `packages/print/src/bill/BillPrint.tsx` |

## Work in this module

- `spec.md`: only if needed (see above), written before the first plan that depends on it.
- `plans/<wave>-<nn>-<slug>.md`: one accepted plan per task, before any code ([delivery process](../../07-DELIVERY-PROCESS.md) §3).
- `intent.md`: only for changes after the MVP.
