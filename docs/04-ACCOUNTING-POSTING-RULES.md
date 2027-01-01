# Accounting Posting Rules

| | |
|---|---|
| **Status** | Draft for owner and accountant review |
| **Related** | [PRD §6.7](01-PRD.md) · [Data model §9](03-DATA-MODEL.md) · [Migration](05-LEGACY-MIGRATION.md) |

---

## 1. Principles

1. **Staff never enter debits and credits** for operational work. Every operational document posts automatically. Only the accountant writes journal vouchers.
2. **Perpetual inventory:** every sale posts COGS at the moment of posting, and Inventory is a real balance-sheet account. The legacy system had no Inventory or COGS accounts.
3. **Derived and rebuildable:** journal entries reference their source document. A rebuild regenerates them identically.
4. **Balanced always:** total debits equal total credits per entry, enforced by the database.
5. **Immutable:** corrections are reversal entries (void, return, or a reversing journal), never edits.
6. **Period lock:** nothing posts on or before `tenants.lock_date`. A late-synced offline document dated inside a locked period posts on the first open date, with its original business date kept on the document, and raises an exception.
7. **Money** is integer minor units. Allocations (e.g. a bill discount spread across lines) use largest-remainder rounding, so line amounts always sum exactly to the total.
8. **A document that can't be posted is still accepted** (SYN-03): it gets a `posting_failed` exception and posts by itself once the cause is fixed (e.g. a payment method mapped to a bank). How the engine posts, records its order and proves the ledgers is in the [accounting spec](modules/accounting/spec.md) (W1-08, D-095).

## 2. Default chart of accounts (retail template)

New tenants get this tree. Delux's legacy accounts are mapped into it ([migration §5](05-LEGACY-MIGRATION.md)). The legacy code stays searchable through `legacy_code`.

| Code | Account | Type | System role |
|---|---|---|---|
| **1000** | **Assets** | asset | |
| 1110 | Cash drawer (cash desk) | asset | `CASH_DRAWER` |
| 1120 | Cash in transit, counters (awaiting handover / payout) | asset | `CASH_IN_TRANSIT` |
| 1130 | Cash in safe | asset | `CASH_SAFE` (W1-11) |
| 1140 | Cheques in hand | asset | |
| 1150 | Bank: Soneri | asset | (bank_accounts) |
| 1160 | Bank: HBL | asset | (bank_accounts) |
| 1161–1163 | Bank: Meezan 1, 2, 3 (Delux; the legacy `10-04-0002/3/4`, W2-23) | asset | (bank_accounts) |
| 1170 | Wallet: JazzCash | asset | (bank_accounts) |
| 1171 | Wallet: Easypaisa | asset | (bank_accounts) |
| 1180 | Card settlement clearing | asset | (bank_accounts) |
| 1181… | A bank, wallet or card clearing added on the back office's *Bank accounts* page (W2-23, D-131): the next free code under 1100 | asset | (bank_accounts) |
| 1190 | Posting suspense (differences of bills that don't add up, cleared by journal voucher) | asset | `SUSPENSE` |
| 1200 | Accounts receivable (customers) | asset | `AR_CONTROL` |
| 1300 | Inventory | asset | `INVENTORY` |
| **2000** | **Liabilities** | liability | |
| 2100 | Accounts payable (suppliers) | liability | `AP_CONTROL` |
| 2150 | Labour payable (fitters): the Labour Charges on bills, owed to each fitter (W2-39, D-149) | liability | `LABOUR_PAYABLE` |
| 2300 | Output tax payable (future) | liability | `TAX_PAYABLE` |
| **3000** | **Equity** | equity | |
| 3100 | Owners' / partners' capital | equity | |
| 3110 | Partners' drawings | equity | |
| 3200 | Retained earnings | equity | `RETAINED_EARNINGS` |
| 3300 | Opening balance equity | equity | `OPENING_BALANCE_EQUITY` |
| **4000** | **Income** | income | |
| 4100 | Sales | income | `SALES` |
| 4110 | Sales returns (contra) | income | `SALES_RETURNS` |
| 4120 | Sales discounts (contra) | income | `SALES_DISCOUNT` |
| 4210 | Cash rounding | income | `ROUNDING` |
| **5000** | **Cost of sales** | expense | |
| 5100 | Cost of goods sold | expense | `COGS` |
| 5200 | Inventory adjustments / shrinkage | expense | `INVENTORY_ADJUSTMENT` |
| 5300 | Purchase price variance | expense | `PURCHASE_PRICE_VARIANCE` |
| **6000** | **Operating expenses** | expense | |
| 6100… | Salaries (one account per legacy salary head) | expense | |
| 6200… | Utilities | expense | |
| 6300… | General expenses | expense | |
| 6400… | Miscellaneous expenses | expense | |
| 6500 | Cash short / over | expense | `CASH_SHORT_OVER` |

Note: the legacy "Purchases" account sat under Liabilities. Purchases now go **into Inventory** and reach the P&L only as COGS.

## 3. Notation

`Dr X / Cr Y: amount`. `(party)` means the journal line carries `party_id`, and a matching `party_ledger_entries` row is written. "Cost" is the item's weighted average cost at posting time unless stated otherwise.

## 4. POS documents

### 4.1 Sale (positive lines)
| Line | Entry |
|---|---|
| Revenue | `Cr SALES`: Σ (line_total + bill_share) of positive lines (at the negotiated price, after line discounts and before the bill discount; the stored line_total is after its bill share) |
| Bill discount | `Dr SALES_DISCOUNT`: bill_discount |
| Rounding | `Dr/Cr ROUNDING`: rounding difference |
| Cash tender | `Dr CASH_IN_TRANSIT`: cash portion (net of change) |
| Non-cash tender | `Dr <the payment's bank/wallet/card account>`: amount, per payment line. The bank is the one stored on the payment (W2-23, D-131), never the method's current one; a payment stored before W2-23, whose recorded context has no account for it, posts to the method's account as it did |
| On account | `Dr AR_CONTROL (party)`: remainder put on the customer's account; party ledger due date = date + terms |
| Cost | `Dr COGS / Cr INVENTORY`: Σ qty × avg cost (stock movement out of SHOP) |
| Tax (future) | `Cr TAX_PAYABLE`: tax_total |
| Labour Charges (W2-39, D-149) | `Cr LABOUR_PAYABLE (fitter)`: each labour line's amount; the party entry is due on the bill's business date. The tender covers the whole total, labour included; `SALES`, `SALES_DISCOUNT`, `COGS` and stock never see it, and the bill discount never reduces it. A fitter the server doesn't know (`unknown_fitter`, flagged) posts to 2150 with no party |
| Difference | `Dr/Cr SUSPENSE`: whatever still doesn't balance, on a bill whose figures don't add up (a counter bug, D-094). Its stock and cash still post (W1-08 owner answer 3). |

An item sold before its cost is known (not received, not in the opening stock) posts at cost 0 and is flagged `no_cost` (W1-08 owner answer 2). The cost of each line is kept on its stock movement.

Line price concessions (negotiated below list) are **not** separate GL entries. Sales are recorded at the price actually charged. Concessions are a management report (RPT-03).

### 4.2 Returned lines (negative lines)
| Line | Entry |
|---|---|
| Revenue reversal | `Dr SALES_RETURNS`: refund value = original net unit price × qty. The original bill discount is allocated pro-rata to its lines, so the refund equals what was actually paid. |
| Settlement, cash | `Cr CASH_IN_TRANSIT`: refund due, paid out at the desk (§4.5) |
| Settlement, account customer | `Cr AR_CONTROL (party)` |
| Settlement, non-cash refund by transfer | `Cr <bank/wallet account>` |
| Labour Charges refunded (W2-39, D-149) | `Dr LABOUR_PAYABLE (fitter)`: the amount refunded (with `pos.return.labour` or an approver's `labour_refund`), settled with the rest of the refund. Not refunded: nothing. A return of Labour Charges only has no returned item lines |
| Cost reversal | `Dr INVENTORY / Cr COGS`: qty × **the original line's unit_cost**, from its stock movement (for a no-receipt return, or an original that left with no cost: the current avg cost; D-044, W1-13). A return posts only once its original bill has posted (it waits, like a void). Stock goes into SHOP (resellable) or DAMAGED (defective). Both are Inventory until written off. |

### 4.3 Exchange (mixed lines)
§4.1 for the positive lines plus §4.2 for the negative lines, in **one** journal entry. Only the **net** settlement moves: `cash_due` > 0 is collected, < 0 is refunded.

### 4.4 Void
A reversing journal entry with every line of the original entry swapped, dated the void's business date (the day after the lock date when locked). Stock movements are reversed at the same unit costs (the average recomputed as a receipt at that cost; a line that left with no cost comes back at 0 and leaves the average as it is), and party ledger entries are reversed on their own due dates (a fitter's Labour Charges too, W2-39: if already paid, the fitter's balance goes below zero). A void is only allowed before the cash handover, for every role (D-002 / PRD W5, owner answer 1 to W1-12), so `CASH_IN_TRANSIT` is cleared by the reversal itself. A void reaches the books only after its bill has posted; one whose bill hasn't arrived or hasn't posted waits (W1-12). Cash taken at the desk for a voided bill anyway still posts its handover, so `CASH_IN_TRANSIT` shows it until it is explained (`cash_received_for_void`, D-059). **A voided return or exchange** (W2-54 fix, D-165) reverses the same way: its returned pieces leave at the cost they came back at, the average recomputed without them (`averageAfterIssue`: unchanged when nothing would be left or the stock was already short, never below 0), flagged `negative_stock` when the shelf crosses below zero; the refund's settlement is swapped, so a cash refund still at the desk leaves `CASH_IN_TRANSIT` at 0. A refund paid out all the same posts its payout and is flagged `refund_paid_for_void`.

### 4.5 Cash desk events
| Event | Entry |
|---|---|
| Handover in (salesman brings cash) | `Dr CASH_DRAWER / Cr CASH_IN_TRANSIT`: cash_due |
| Refund payout | `Dr CASH_IN_TRANSIT / Cr CASH_DRAWER`: refund amount |
| Cash taken for a voided bill, given back (cash movement `void_cash`, W1-23, D-111) | `Dr CASH_IN_TRANSIT / Cr CASH_DRAWER`: the amount the desk took; undoes that bill's handover, so cash in transit comes back to 0. A second give-back of one bill is kept and never posted |
| Sale on the cash desk device itself | Posted as §4.1; the desk writes its automatic handover (`method = auto`) in the same local transaction, which posts as a handover in (W1-10, D-097) |
| Customer collection, cash | `Dr CASH_DRAWER / Cr AR_CONTROL (party)` |
| Customer collection, non-cash | `Dr <the collection's bank/wallet account> / Cr AR_CONTROL (party)` (its stored bank, W2-23) |
| Supplier payment from the drawer | `Dr AP_CONTROL (party) / Cr CASH_DRAWER` |
| Fitter payment from the drawer (cash movement `fitter_payment`, W2-39, D-149) | `Dr LABOUR_PAYABLE (fitter) / Cr CASH_DRAWER`. The desk refuses more than the fitter's balance less the Labour Charges on bills whose cash hasn't reached a desk; one that arrives over it (two desks) is posted and flagged `fitter_overpaid` |
| Expense from the drawer | `Dr <expense category account> / Cr CASH_DRAWER` |
| Bank deposit | `Dr <bank account> / Cr CASH_DRAWER` |
| From / to the safe | `Dr CASH_DRAWER / Cr CASH_SAFE`, or reversed (cash movements `from_safe`, `to_safe`, W1-11) |
| Session open, float below what stayed at the last close | `Dr CASH_SHORT_OVER / Cr CASH_DRAWER`: the difference (above: reversed); the float itself posts nothing (W1-11, owner answer 3) |
| Drawer close, shortage | `Dr CASH_SHORT_OVER / Cr CASH_DRAWER`: variance, when the close arrives, acknowledged or not |
| Drawer close, overage | `Dr CASH_DRAWER / Cr CASH_SHORT_OVER`: variance |

### 4.6 A bill corrected in the back office (W2-50, D-159)
The owner or a manager makes a new version of a finalized sale. The old version is marked `replaced` and never changes otherwise (rule 3). The new one posts as source `sale_correction`: **one entry for only the difference**, dated the correction's own business date (the day after the lock date when locked, §1.6). A correction of a correction does the same against the version it replaces.

| What changed | Entry |
|---|---|
| Revenue (a rate, a line, the bill discount, a new tier) | `SALES`, `SALES_DISCOUNT`, `ROUNDING` and `TAX_PAYABLE` by the difference. A removed line was never sold, so it is not a sales return |
| Labour Charges | `LABOUR_PAYABLE (fitter)` by the difference per fitter. Moved to another fitter: Dr the old fitter, Cr the new one. Removed after he was paid: his balance goes below zero |
| Tenders | Each version's payment side as §4.1, the old one turned around, per account and party: `CASH_IN_TRANSIT`, each bank or wallet (its stored bank), `AR_CONTROL (customer)` |
| Cash | The new version's `cash_due` is new cash − old cash. The desk's handover in or payout of the new version clears `CASH_IN_TRANSIT` (§4.5) |
| A bank or wallet amount taken off: *No, it never came* | `Cr` that bank (its Dr is undone) |
| *Yes, it came*, given back by transfer | The new version keeps the amount at that bank and refunds it with the transfer's reference: `Cr` that bank |
| *Yes, it came*, given back in cash at the desk | Nothing at the bank; the cash give-back is part of `cash_due` |
| Corrected again after such a give-back | Nothing: it is settled. The new version stores the bank's amount and its give-back again, and the bank isn't asked about again. Paid by that same bank now: it already has the money, so the give-back is undone first (`Dr CASH_IN_TRANSIT`, the desk collects it) |
| Pieces taken off | `Dr INVENTORY / Cr COGS` at what the versions before took out of the item, its share of it (as §4.4). D-124 when stock is short |
| Pieces added | `Dr COGS / Cr INVENTORY` at today's average (§4.1). `no_cost` and `negative_stock` as a sale |
| Customer | Each customer's AR change is a party ledger entry. A charge is due after the new customer's terms; a credit is due on the correction's date |
| Only the note printed on it (W2-75, D-184) | Nothing: no stock, party or GL entry, and nothing for the desk |
| A version that doesn't add up | `SUSPENSE`, as §4.1 |

A return of the corrected version's lines takes the cost the bill's versions took out of the item (value over pieces), live and in the rebuild. A counter's void of a replaced bill is stored, not posted, and flagged `void_of_corrected_bill`. A return of a replaced bill's lines posts as §4.2 and is flagged `return_of_corrected_bill`.

### 4.7 A return or exchange corrected in the back office (W2-54, D-164)
The owner or a manager (`sales.return.correct`) makes a new version of a return or exchange whose refund the desk has settled, as §4.6: the old version is marked `replaced`, and the new one posts as source `return_correction`, **one entry for only the difference**, dated the correction's business date. A correction of a correction posts against the version it replaces. An exchange's sold lines, its Labour Charges, its payments and *No / Yes* answers post as §4.6.

| What changed | Entry |
|---|---|
| A returned line's refund (more or fewer pieces, a line swapped, a no-receipt price) | `SALES_RETURNS` by the difference (§4.2) |
| More pieces returned | `Dr INVENTORY / Cr COGS` at the original line's cost (§4.2, D-044; a corrected bill's line: what its versions took out). D-124 settles a shortfall |
| Fewer pieces returned | `Dr COGS / Cr INVENTORY` at the cost they came back at: their share of what the versions before brought back to that place, the average recomputed without them (§4.4, `averageAfterIssue`); `negative_stock` when the shelf crosses below zero |
| Condition changed (Shop ↔ Damaged) | A transfer at the cost it came back at (§5.4): no entry, both are Inventory |
| A refund by bank or wallet lowered: *No, it never went out* | `Dr` that bank (its Cr is undone) |
| *Yes, it went out* | The new version keeps the amount sent; the extra is collected back in cash at the desk (part of `cash_due`) or put on the customer's account (`Dr AR_CONTROL (customer)`). Corrected again, it is settled, as in §4.6 |

Each version's returned pieces are keyed by the original bill's line (`item:<id>` without a receipt) and location, so the rebuild replays them from the versions' movements. A bill's later returns count only current versions: a replaced or voided return took nothing.
| Drawer close, what doesn't stay in the drawer | `Dr CASH_SAFE / Cr CASH_DRAWER`: counted − left in the drawer (W1-11) |

With `cash_handover_mode = off`, the automatic handover posts the same entry in the same transaction as the sale, so the posting logic is the same in both modes.

A handover always posts the bill's **cash due** (or refund amount). The salesman's "cash received", any correction by the cashier, and the change given are operational records only, and they don't post. If the drawer ends up short or over because of them, it shows in the drawer-close variance.

**Control property:** at the end of a fully synced business day, `CASH_IN_TRANSIT` should be **zero**. Any balance means cash bills that were never handed over, or refunds never paid out. This matches the "missing handover" list on the day reconciliation report.

## 5. Purchasing and inventory

### 5.1 Goods receipt with supplier bill
| Line | Entry |
|---|---|
| Stock | `Dr INVENTORY`: Σ qty × net_unit_cost. The bill discount is allocated into net unit costs (capitalized), not booked as income. |
| Supplier on credit | `Cr AP_CONTROL (party)`: bill total; party ledger due date = bill date + terms |
| Cash purchase from the drawer | `Cr CASH_DRAWER` |
| Paid by bank | `Cr <bank account>` |
| Paid from the safe (D-160) | `Cr CASH_SAFE` |
| Tax (future) | `Dr TAX_RECOVERABLE` |

**Average cost update** per item:
- If on_hand > 0: `new_avg = (on_hand × avg + qty × net_unit_cost) / (on_hand + qty)`, rounded to minor units.
- If on_hand ≤ 0 before the receipt: `new_avg = net_unit_cost`.

**Stock sold before it arrived (D-124, W2-09).** While an item's tenant-wide on-hand is below zero, the average stays as it is, so every unit short was sold at it. Stock that comes in meanwhile (a goods receipt, a returned line, a void bringing stock back, opening stock) first covers the shortfall: with on-hand *h* < 0 and *q* units of value *V* coming in, *n* = min(−*h*, *q*) units cover it, and

`correction = V × n ÷ q (half away from zero; V when n = q) − n × avg (0 when none was known)`

is posted in the same entry: above 0 `Dr COGS / Cr INVENTORY`, below 0 the reverse. It is also its own stock movement, with no quantity (`qty_delta` 0, `unit_cost` 0, `value_delta` −correction), on the same source, line and location as the movement that brought the stock in, so Σ `value_delta` stays equal to Inventory. The average becomes the incoming cost only when on-hand reaches 0 or above. Transfers and adjustments never need it (they don't change the on-hand, or come in at the average). The sale itself is never changed.

**As built (W1-16, D-105):** `postGoodsReceipt` posts each line's exact net value (the bill discount already in it) and computes the average from that value; paid by bank adds `Dr AP_CONTROL / Cr <bank>` in the same entry. A cash purchase is paid at the desk (§4.5). **W2-51 (D-160):** a receipt paid from the safe adds `Dr AP_CONTROL / Cr CASH_SAFE` the same way (`paid_from_safe`); the drawer is never paid from the back office.

### 5.1a Amended or cancelled goods receipt (D-143, W2-31)

A posted receipt never changes (rule 3). A new version replaces it (`GR000014-1`, `-2`…; a cancellation is a version with no lines), and its posting (`source_type = receipt_amendment`) takes only the difference from the version it replaces, item by item at the receipt's location (`receiptVersionChanges` in `packages/domain`). It is dated the receipt's business date; the average moves in posting order (D-017).

| For an item | Stock movement | Entry |
|---|---|---|
| Same pieces, same value | none | none |
| **Pieces taken away** | out at the **old line's own value** (not the average). Pieces left (*H* > 0) and value left ≥ 0: `avg = (value − own) ÷ H`. Value left would be below 0: out at the average instead, the difference to `PURCHASE_PRICE_VARIANCE`. None left (*H* ≤ 0): the item ends worth *H* × avg (0 when none, D-124 below), the average stays, and the own value's difference from what goes out is `COGS` (pieces sold earlier at an average this receipt had raised or lowered, and any paisa). | `Cr INVENTORY` (and `Dr/Cr COGS` or `PURCHASE_PRICE_VARIANCE` as said) |
| **A new cost for the kept pieces** (*k* pieces, change *c*) | on hand *H*: the share `c × H ÷ k` (all of it when *H* ≥ *k*, none when *H* ≤ 0) is a value-only movement (qty 0) and moves the average; the item's value never goes below 0, the rest to `PURCHASE_PRICE_VARIANCE` | `Dr/Cr INVENTORY` (on-hand share), `Dr/Cr COGS` (the share for pieces already sold; past sales never change) |
| **Pieces added** | in at the new line's value, as §5.1, settling a shortfall first (D-124) | `Dr INVENTORY` (and the D-124 correction to `COGS`) |
| The bill | — | `Dr AP_CONTROL (old supplier)` old total, on its due date; `Cr AP_CONTROL (new supplier)` new total, on its new due date |

- One entry, balanced: new total − old total = Δ INVENTORY + Δ COGS + Δ PURCHASE_PRICE_VARIANCE. Lines that didn't change post nothing.
- A payment made with the receipt (`Dr AP_CONTROL / Cr <bank>`) is never touched; lowering the bill leaves an advance.
- **Last cost and supplier** follow the current version (owner answer 4): each item of the new version takes its cost, unless a later receipt already set it; an item taken away gets back its earlier receipt's purchase, if it still shows this one.
- The API refuses an amendment or cancellation that takes away more pieces than the location holds, or fewer than were returned (owner answer 1); the posting itself never refuses for a business reason.
- A rebuild replays it from the two versions and gets the same rows.

### 5.2 Purchase return (debit note)
`Dr AP_CONTROL (party)`: return value at the return line's unit_cost (normally the original purchase cost).
`Cr INVENTORY`: qty × current avg cost.
Any difference goes to `PURCHASE_PRICE_VARIANCE` (Dr or Cr).

### 5.2a Amended or cancelled purchase return (D-144, W2-34)

A posted return never changes (rule 3). A new version replaces it (`PR000007-1`, `-2`…; a cancellation is a version with no lines), and its posting (`source_type = return_amendment`) takes only the difference from the version it replaces, item by item at the return's location (`receiptVersionChanges`, each line valued at qty × its cost back). It is dated the return's business date.

| For an item | Stock movement | Entry |
|---|---|---|
| Same pieces, same cost back | none | none |
| **Fewer pieces returned** (or the item removed) | back **in at the cost they went out at**: the share of what the replaced version had taken out (from its versions' own stock movements, cost corrections left out), all of it when none are left on the return; settling a shortfall first (D-124) | `Dr INVENTORY` (and the D-124 correction to `COGS`) |
| **More pieces returned** | out at the current average, as §5.2 (no cost known: the line's cost back, flagged `no_cost`); the average doesn't change; the API refuses more than the location can give (D-145, reversing owner answer 4), and below 0 reached anyway is flagged `negative_stock` and posts | `Cr INVENTORY` |
| **A different cost back** | none | the debit note only |
| The debit note | — | `Cr AP_CONTROL (old supplier)` the old value, `Dr AP_CONTROL (new supplier)` the new value, both due on the entry date |

- One entry, balanced: what is left over (old note − new note − Δ INVENTORY − Δ COGS) goes to `PURCHASE_PRICE_VARIANCE`. Lines that didn't change post nothing.
- A cancellation is the original's entry turned around exactly (when no shortfall is settled).
- A debit note the supplier already settled is amended all the same (owner answer 2): the supplier's account shows the difference owed again.
- The live posting reads `out` from the stored movements of the versions before; a rebuild takes it from their replayed movements, so both give the same rows.

### 5.3 Stock adjustment and cycle count
- Gain: `Dr INVENTORY / Cr INVENTORY_ADJUSTMENT`: qty × avg cost.
- Loss: `Dr INVENTORY_ADJUSTMENT / Cr INVENTORY`.
- Writing off damaged goods is an adjustment out of DAMAGED with reason `write_off`.

### 5.4 Transfer between locations
Stock ledger only (out of one location, into another, at the same cost). **No GL entry**, because both locations are the same Inventory account.

**As built (W1-18, D-107):**
- `postStockTransfer` moves each line out of its from location and into its to location at the item's current average (no cost known: 0), with no journal; the average and the quantity on hand don't change. It posts a transfer that moves at once, the sending (from → In transit) and the receiving (In transit → to, what arrived) as separate postings (`stock_transfer`, `stock_transfer_receipt`).
- `postStockAdjustment` moves each line in or out at the average and posts the **net** value as one pair (gain: Dr INVENTORY / Cr INVENTORY_ADJUSTMENT; loss: the reverse; none when it nets to 0). An item with no cost moves at 0, flagged `no_cost`.
- Stock below 0 is flagged `negative_stock`, never refused.

**As built (W1-16):** `postPurchaseReturn`; with no cost known the stock leaves at the return's cost (flagged `no_cost`), and stock below 0 is flagged, never refused.

**Since D-145:** the API refuses a purchase return (new or amended) that sends back more of an item than its location holds (an amendment: plus what the version it replaces sent back). The posting itself still never refuses; stock below 0 reached between the check and the posting is flagged.

## 6. Back-office documents
| Document | Entry |
|---|---|
| Customer receipt (bank or safe) | `Dr <bank> or CASH_SAFE / Cr AR_CONTROL (party)` |
| Supplier payment (bank or safe) | `Dr AP_CONTROL (party) / Cr <bank> or CASH_SAFE` |
| Expense (bank) | `Dr <expense> / Cr <bank>` |
| Bank-to-bank / bank-to-safe transfer | `Dr <to> / Cr <from>` |
| Journal voucher | As entered (must balance). The party is required on AR/AP lines. |

**As built (W1-19, D-108):**
- `postCustomerReceipt` (source `customer_receipt`, `CR`), `postExpense` (`expense`, `EX`: paid from a bank or the safe, `CASH_SAFE`) and `postFundTransfer` (`fund_transfer`, `FT`) post when saved. A transfer's **charges** (owner answer 6) debit their expense category's account in the same entry: the destination gets the amount less the charges and the source goes down by the whole amount. This replaces the card-settlement voucher of §9.3.
- **W2-51 (D-160):** a customer receipt and a supplier payment with no bank are into or from the safe (`CASH_SAFE`), as an expense is. Never `CASH_DRAWER`: the desk's cash-out pays a supplier from the drawer. A document paying out of the safe below its balance in the books is asked about once (`safe_below_zero`), never refused.
- `postJournalVoucher` (`journal_voucher`, `JV`) posts the lines as entered; a line on AR or AP writes its party entry, due on the entry date. A voucher can't use `INVENTORY`, `CASH_DRAWER` or `CASH_IN_TRANSIT` (`checkJournalVoucher`): stock is corrected by an adjustment, the drawer at the desk.
- **Reversal** (`postReversal`): a journal voucher that swaps every line of a posted back-office document's journal and reverses its party entries on their own due dates, once per document. Sales are corrected only by void and return.
- **The lock date:** a back-office document dated on or before it is refused; a counter document still posts on the first open date (§1.6). Only the owner moves the lock date back, with a reason, audited.

## 7. Opening balances at cutover (Delux, 1 Jan 2027)
A single opening entry dated **2027-01-01** with `source_type = 'opening'`, plus lock date **2026-12-31**:

| Line | Source |
|---|---|
| `Dr INVENTORY` | Σ (legacy closing qty × legacy valuation rate), as an opening stock movement into SHOP |
| `Dr AR_CONTROL (party)` per customer | Legacy customer balances (one opening party-ledger entry per customer, dated 2027-01-01) |
| `Cr AP_CONTROL (party)` per supplier | Legacy supplier balances |
| `Dr CASH_DRAWER` | Counted opening float |
| `Dr <bank accounts>` | **Bank statement** balances at 31 Dec (the legacy GL is not trusted for this) |
| `Cr OPENING_BALANCE_EQUITY` | The balancing figure |

It is a document like any other (`opening_balances`, source `opening`, W1-14, D-101), posted by `postOpening`, so a rebuild reproduces it: a stock line without a cost comes in at the current average, else at 0 with `no_cost`; a negative quantity leaves at its own cost; a **cost line** (W2-38, D-148: an item with no stock, at its legacy cost) moves nothing and adds no journal line, and sets the item's average only when it has no average and nothing on hand (stock already sold below zero waits for its first receipt, D-124), and its last cost only when it has none (W2-56, D-167: a purchase in this system is never replaced by a legacy price); a last cost may have no supplier and no date, when it is the legacy cost price; each customer and supplier entry is due on the entry date (ageing starts at go-live). The shadow pilot's postings are not netted: the pilot is wiped before the final run (D-101).

The accountant later reclassifies Opening Balance Equity into partners' capital and drawings with a journal voucher. Legacy equity and P&L balances are **not** carried over: the legacy books were periodic with no inventory, so they do not reconcile with a perpetual-inventory balance sheet.

## 8. Worked example

Cost of the part = Rs 3,100. A walk-in buys it for Rs 4,350 cash, paying with a Rs 5,000 note.

| Step | Entry |
|---|---|
| Bill finalized at counter C03 | Dr Cash in transit 4,350 · Cr Sales 4,350 · Dr COGS 3,100 · Cr Inventory 3,100 |
| Salesman hands over at the cash desk (Rs 650 change goes back to the customer) | Dr Cash drawer 4,350 · Cr Cash in transit 4,350 |
| Next day the customer exchanges it for the correct part at Rs 4,800 | Dr Sales returns 4,350 · Cr Sales 4,800 · Dr Cash in transit 450 · Dr Inventory 3,100 · Cr COGS 3,100 · Dr COGS 3,400 · Cr Inventory 3,400 |
| Rs 450 collected at the desk | Dr Cash drawer 450 · Cr Cash in transit 450 |

Result: net sales 4,800, COGS 3,400, gross profit 1,400. Cash in transit is back to 0.

## 9. Questions for the accountant (decided 2026-10-21, D-057)
1. **Supplier bill discounts are capitalized into inventory cost** (§5.1). The legacy "Purchase discount" income account (Rs 10,824 over Jul–Dec 2025) is retired from go-live onward.
2. **Partner expenses (legacy `40-05-*`) are drawings (equity)**, not business expenses (3110 Partners' drawings).
3. **Card settlements:** in the MVP the accountant moves money from *Card settlement clearing* to the bank, net of fees, with a journal voucher, until bank reconciliation arrives.
4. **Legacy "Cash memo" and "Cash for payment" accounts:** unused in the legacy data, so not migrated unless they hold a balance at cutover (PRD Q8).

The owner accepted these as the standard treatment. The shop's accountant may still review them before go-live; any change is recorded as a new decision.
