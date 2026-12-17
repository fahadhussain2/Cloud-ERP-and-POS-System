# W2-49 Find bill on the counter: any counter's bill, read as an invoice, a marked copy printed

| | |
|---|---|
| **Module** | pos (the counter), with the API (one read for a device) and `packages/contracts` (its answer). **Not** the back office, the printed bill's layout or the sync datasets |
| **Status** | Accepted by the owner (2026-12-15: #336 merged; the three questions as recommended, in chat). Chosen on the mockup (2026-12-15, in chat): the screens and the answers under *What the owner agreed*. Done: part A (the server's device read) merged (#337); part B (the counter) merged (#338, with the fix #339, 2026-12-15). The owner's staging check (*Verify*, item 2) is left |
| **Refs** | POS-10 (reprint), POS-12 (finding a bill for a return), PLT-12 (the audit of a reprint); D-158 (proposed here); D-150 (Bill details, whose server answer this reuses); D-146 (the bill code); D-100 and W1-13 (the branch's 90-day bills on every counter, SYN-01); D-127 (the POS keeps its own big controls); POS spec §13 (reprint) and §19 (return); CLAUDE.md rules 3, 5, 6, 7, 10 |
| **Depends on** | nothing |
| **Size** | about 2½ days, in two PRs: **A** the server (one device read: ½); **B** the counter (the list, the invoice, the copy, the e2e run: 2) |
| **Test-first** | Yes: each part's tests are committed before its code |
| **Mockup** | The private design canvas *POS find bill mockups* (2026-12-15): 1 the counter's key bar, 2 the list, 3 the bill as an invoice, 4 offline, 5 the printed copy. Its numbers are made up and don't follow the real format (`C01-S004512`) |

## The problem

A customer comes back with a part that doesn't fit, a warranty claim, or for a copy of their bill. The bill was made on another counter. Today the counter can't show it:

- **`Alt+P` Reprint** lists only **this counter's** bills of the last 30 days (`recentDocuments`, `local_documents`).
- **`F3` Return** finds any counter's bill of the branch's last 90 days (`findBills`), but only to build a return: there is no page to read the bill or print a copy.
- **The back office's Bill details** (D-150) shows the bill, but most staff have no back-office sign-in, and it means leaving the counter.

So the cashier walks to the counter that made the bill, or asks the owner.

## What the owner agreed (15 Dec, in chat, on the mockup)

1. **Anyone unlocked may look up bills**, without a PIN.
2. **The customer's phone and balance show to everyone**, salesmen included.
3. **The last 90 days of the branch are enough.** Older bills stay in the back office.
4. **A copy may be printed**, marked: the **REPRINT** band, now also naming the counter it was printed on.
5. **The copy prints as today's bill**: the print's layout doesn't change.
6. **On screen, the bill reads as a classic invoice** that fills the window: the shop's header, *SALE BILL* with the bill's facts on the right, a *Bill to* box, a ruled table of lines with a dark header row, the totals bottom right. No amount in words.

## What the staff see

- **`Alt+P` opens Find bill** (question 1), from the search or the bill lines, as Reprint opens today. It nearly fills the screen, like Stock position (D-127). The key bar says *Find bill*.
- **One search box** (`F2`), the same search as `F3`'s: a bill number or its end, a **scanned bill code** (D-146), a date, a phone, or a customer's name or code.
- **With nothing typed, today's bills of every counter**, newest first. Beside the box: *Today · 11 bills*, or the count found.
- **The list:** Bill no. · Date and time · Counter (this counter's marked *This*) · Customer (name and code, or *Walk-in*, with the phone under it) · Lines · Paid by (the method, or *Split*) · Total · Status (*Part returned*, *Returned*, *Voided*; a voided bill's row is grey with its total struck through). At most 200 rows.
- **Keys in the list:** `↑ ↓` select · `Enter` opens the bill · `P` prints a copy of the selected bill · `F3` starts a return of it · `F2` back to the search · `Esc` closes. A line under the list: *Synced 4:20 pm · a counter that's offline shows its bills once it syncs*.
- **The bill, as an invoice** (read only, a finished bill never changes, rule 3):
  - **Top:** the shop's name and header lines; on the right *SALE BILL*, *RETURN* or *EXCHANGE*, then Bill no., Date, Counter, Salesman; under them a double rule.
  - **Bill to:** the customer's name, code and phone, and **their balance** (question 2), or *Walk-in* with the phone. A stamp beside it: *PART RETURNED*, *RETURNED* or *VOIDED*.
  - **The lines,** full width, ruled: # · Code · Description · Qty · Unit · Rate · Disc · Amount, by the print's rule for Disc (D-139). Under a description: the OEM number and rack, a fitter for Labour Charges, and *Returned 1 · on C03-S002110, 15 Dec* for a line returned since.
  - **Bottom right:** Subtotal, Discount, **TOTAL**, Paid by, Cash received, Change. **Bottom left:** *Since the sale* (the returns against it, and the copies printed) and the policy line.
  - **Keys:** `P` print a copy · `F3` return this bill · `← →` the previous or next bill of the list · `↑ ↓` scroll · `Esc` back to the list.
- **Where it comes from:**
  - **This counter's own bills** come from its own documents, whole, online or not.
  - **Another counter's bill, online:** the server's whole bill (part A). The line under the invoice says *Full bill from the server*.
  - **Another counter's bill, offline** (or the server doesn't answer in 5 seconds): the summary the counter keeps, with *Offline · summary only* at the top. It has the number, date, counter, customer, phone, lines (code, name, unit, qty, price, amount), Labour Charges with the fitter, payments, the total and returns. The salesman, the discounts, cash received and change read *When online*.
- **The copy** prints today's bill (answer 5) with the band **REPRINT · 15 Dec 2026, 4:32 pm · Asif Khan · printed on C02** (question 3). A voided bill prints with its VOID band, as today. Each copy is kept in `reprints` and pushed as `bill.reprinted` (PLT-12), as today, whichever counter made the bill. **A copy of another counter's bill needs the server** (offline the key reads *Print copy · needs the connection*): the counter doesn't keep that bill's discounts, salesman or cash received, and a copy must match the original. This counter's own bills print offline, as today.

## How

| Choice | Why |
|---|---|
| **The list reads what the counter has:** the branch's pulled `bills`, `bill_lines`, `bill_payments`, `bill_labour` (the last 90 days, SYN-01) and this counter's own `local_documents`, its unsynced ones too, one row per bill id. The search is `findBills`' reading of the text, extended to keep voided bills and to give each row its lines, payment and status | No new dataset; works offline; the same answers as `F3` |
| **Status** from the pulled returns and this counter's own (the sums `returnableBill` already makes): every line fully returned → *Returned*; some → *Part returned*; `status = 'voided'` → *Voided* | One rule for the list, the stamp and `F3` |
| **The counter** is the number's prefix (`C01` of `C01-S004512`), as the print reads it | No device list needed on the counter |
| **A new device read `GET /api/sync/bills/:number`** (`requireDevice`), answering `CounterBillView`: the back office's `BillView` built by the same `billOf` (D-150) **without cost** (`values` false, no trace), only for a bill of the **device's own branch** (else 404), plus `copies` (the `bill.reprinted` events for it in `audit_log`) | The whole bill without copying the back office's query; the cost never reaches the counter |
| **One invoice component** (`apps/pos/src/bill/BillSheet.tsx`) drawn from one model (`BillSheetModel`), built three ways: from a local document, from `CounterBillView`, from the pulled summary (unknown fields `null`, shown as *When online*) | One screen, three sources, each tested on its own |
| **The copy of another counter's bill** is a `PrintJob` built from `CounterBillView` (`printJobFromBillView`), printed by today's `BillPrint` | The print doesn't change (answer 5); a golden test proves a bill printed from the server's answer is the same page as from the counter's own document |
| **The band** gains the printing counter: `print.reprint` becomes *REPRINT · {{at}} · {{by}} · printed on {{counter}}* on every reprint, this counter's own included (question 3) | One rule for every copy |
| **`F3` from Find bill** opens Return with that bill already chosen (`ReturnDialog` takes a starting bill) | One step instead of searching again |
| **The customer's balance** is the one the counter shows on `F4`: the pulled `customer_balances` (W1-09), labelled with the last sync's time | It works offline and matches `F4` |

## Scope

- **In:**
  - **Part A, the server:** `packages/contracts` (`CounterBillView`); `apps/api` (the route, beside `/sync/pin`, reusing `billOf`, and the copies count).
  - **Part B, the counter:** the list query (`apps/pos/src/db/find-bill.ts`), the worker and `counter.ts` calls; `FindBillDialog.tsx` (the list) and `BillSheet.tsx` (the invoice); `printJobFromBillView`; the band's text; `Alt+P` and the key bar; `ReturnDialog`'s starting bill; i18n keys (en); logical CSS (rule 10). `ReprintDialog.tsx` and `recentDocuments` go: Find bill does both.
  - **Docs:** POS spec §11 (the key), §13 (reprint now through Find bill), a new §21 (Find bill); sync spec (the device read); D-158; the POS README status; the ERP Test Suite sheet's reprint rows.
- **Out:**
  - Bills older than 90 days, or of another branch (the back office).
  - Changing a bill from here (rule 3): only `F3` starts a return, as it does now.
  - The printed bill's layout (answer 5), an amount in words, an A4 invoice print.
  - The back office's Bill details (unchanged).
  - The cash desk's own screen (its selling screen is the counter's, so it gets the key there).

## Tests written first

- **Part A:**
  - **Integration** (`apps/api/src/sync-find-bill.int.test.ts`):
    - a device reads a bill of its branch by number: lines, Labour Charges, payments, cash received, salesman, returns as the back office's Bill details has them, and **no cost, profit or margin**;
    - 404 for a bill of another branch, of another shop (RLS, rule 5), or unknown;
    - `copies` counts the `bill.reprinted` events for the bill, from any device;
    - 401 without a device token, and for a back-office user's sign-in.
- **Part B:**
  - **Unit** (`apps/pos`):
    - the list joins the pulled bills and this counter's own, unsynced included, once each; empty text gives today's bills of every counter, newest first; a number, its end, a scanned code, a date, a phone and a customer each find their bills; at most 200;
    - status: a voided bill, a fully returned one, a partly returned one (returns pulled and this counter's own);
    - counter from the number; *This* on this counter's bills; *Split* for two payments;
    - `BillSheetModel` from a local document, from `CounterBillView` and from the pulled summary: the last has the fitter and *When online* for salesman, discounts, cash received and change;
    - **golden:** this counter's bill printed from `printJobFromBillView` is the same HTML as printed from its own document;
    - the band names the printing counter, on this counter's bills too;
    - offline, `P` on another counter's bill prints nothing and says why; on this counter's bill it prints;
    - a copy of another counter's bill is kept in `reprints` with that bill's id;
    - `Alt+P` opens Find bill; `F3` opens Return with the bill chosen; `← →` move along the list; `Esc` steps back.
  - **e2e** (`e2e/sync.spec.ts`): a bill made and synced on one counter is found on another with `Alt+P`, opened as an invoice, and printed as a copy with the band naming the second counter. `e2e/counter.spec.ts`'s offline reprint flow goes through Find bill. The POS look pictures with the key bar are re-taken from the CI run, as W2-48's were.

## Verify

1. `pnpm check`, `pnpm test:integration` and `pnpm e2e`, with their output shown, for each part.
2. **On staging, by the owner:** on two counters of the `demo` shop, make a bill on one; on the other, `Alt+P`, find it by number, by scanning its code and by the customer; open it; print a copy and read the band; return one line from the first counter, sync, and see *Part returned*; unplug the network and open the bill again.

## Questions for you (answered 2026-12-15: all three as recommended)

1. **`Alt+P` becomes Find bill**, replacing the Reprint list? This counter's bills are in the same list, so one key does both. *Recommended: yes.* The other way keeps Reprint on `Alt+P` and gives Find bill its own key.
2. **The customer's balance is the counter's own** (as `F4` shows it, as of the last sync), not fetched from the server? *Recommended: yes; it works offline and matches `F4`.*
3. **Every copy's band names the counter it was printed on**, this counter's own bills too? *Recommended: yes, one rule.*

## Risks

| Risk | Mitigation |
|---|---|
| A bill made on a counter that is offline isn't there yet | Said under the list; nothing can fetch what hasn't synced (rule 7) |
| The copy differs from the original | Built from the server's whole bill only; the golden test compares both ways of printing; offline it isn't offered |
| Phones and balances shown to every salesman | Answer 2; they are already on every counter for `F3` and `F4` |
| The server read is slow or down | A 5-second limit, then the summary; never a blank screen |
| Staff used to `Alt+P` Reprint | The same key, and this counter's bills are in the list (question 1) |
