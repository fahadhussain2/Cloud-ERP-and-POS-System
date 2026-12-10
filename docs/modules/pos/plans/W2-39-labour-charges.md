# W2-39 Labour Charges: the fitter's money on the bill, paid to each fitter daily

| | |
|---|---|
| **Module** | pos (the counter: the bill, the printed bill, returns), cash-desk (paying fitters), platform (fitters as parties), `packages/domain`, `packages/posting`, `packages/contracts`, `packages/db` (migration 0033), the API (sync, fitters, reports), the back office (Sales › Fitters, a new Settings › Sales settings) |
| **Status** | Accepted (plan merged 2026-12-10, #306), with the owner's five answers (*Owner answers*); part A merged (#307, 2026-12-10); part B merged (#308, 2026-12-10); part C built (the cash desk) |
| **Refs** | POS-02 (the bill), POS-10 (returns), CSH-06 (cash-outs), ACC-01 (chart of accounts); posting rules §2, §4.1, §4.2, §4.4, §4.5; D-002 (void and reissue), D-006 (exchange), D-011 (the server never rejects a sale), D-017, D-096 (additive contract fields), D-097, D-098; CLAUDE.md rules 1–7, 10; D-149 (proposed here) |
| **Depends on** | nothing |
| **Size** | about 5½ days, in three parts (one PR each): **A** the books and the back office (2½), **B** the counter (2), **C** the cash desk and the end-to-end run (1) |
| **Test-first** | Yes: golden postings (`packages/posting`), the bill, return and cash-out rules (`packages/domain`), the contracts, and the API under RLS (integration), written and committed before the code |

## The problem

From the staff demo (9 Dec). Fitters outside the shop fit parts in customers' cars: a customer buys a windscreen and wants the fitting on the same bill. The shop collects that money and hands it to the fitter at the end of the day. Today the new system has no way to put it on the bill. Selling it as an item would count the fitter's money as shop sales and profit, and nothing would track what each fitter is owed.

## What the owner agreed (9–10 Dec, in chat, with the mockup F1–F8)

1. The money is **purely the fitter's**: not shop sales, not profit.
2. **Each fitter is paid separately, every day**, at the cash desk.
3. The charge is called **Labour Charges**; the person is a **Fitter**.
4. **No job list:** the counter picks the fitter from a **dropdown** and types the **charge**. Nothing else.
5. The fitter's name is **printed on the bill**.
6. A bill paid **on account or by bank** still pays its fitter **the same day**.
7. On a **return**, Labour Charges are **not refunded** unless a **manager includes them** with their PIN; that amount then comes off the fitter's account (his next pay, if he was already paid).
8. The bill's **subtotal and total include** the Labour Charges; there is no separate parts/labour row.
9. The **return dialog gets wider** as part of this task (today's 512 px wraps each line's fields).
10. The back office lists fitters under **Sales › Fitters**, like Suppliers.

## What the staff see

### The counter (mockup F1, F2, F4)

- **`Alt+B` Labour Charges** opens a small dialog: **Fitter** (a dropdown of the active fitters; typing a name or code jumps to it) and **Charge** (whole rupees, above 0). **Add to bill** puts a line on the bill.
- **A charge above the shop's limit** (Rs 10,000 to start, answer 5) asks for a manager's PIN and a reason before it goes on the bill, through the approver picker the counter already uses for prices below the floor. At or below the limit, no PIN (any salesman adds it, answer 2). The limit is per charge, so two normal jobs on one bill need none. It works offline; the bill records who approved it.
- The line reads **LABOUR CHARGES** with the fitter's name as a tag, the amount once (no quantity or price to change). Delete removes it like any line. A bill can have more than one (two fitters, or two jobs).
- The bill's subtotal and total include it. **The bill discount never reduces it**, and it has no floor, list price or price approval.
- A bill of **Labour Charges only** is allowed.
- **Printed bill:** a line *Labour Charges · \<fitter\>* with its amount, inside the bill's total.
- A held bill, a recalled bill and **Void and reissue** keep its Labour Charges. The pick list leaves them out (nothing to pick).
- Works offline like the rest of the bill: the fitters list is on the counter.
- *As built (part B):* a charge waiting for an approval because the owner lowered the limit after it went on stops payment with a message; the salesman takes it off and adds it again, which asks for the PIN. The approval offers only those holding `pos.labour.over_limit`, the salesman too when they hold it.
- *The counter's look (`e2e/pos-look.spec.ts`):* the one change outside the bill is the key bar, whose first row gains `Alt+B` **Labour** after F7 (the bar was two rows before and still is). The four counter pictures (empty counter, a bill, the Cash and customer popups) are re-taken from this PR's CI run, which shows that difference only; setup and unlock stay as they are.

### Returns (mockup F8)

- The return dialog uses the POS's **wide** dialog size (the recall list's, up to 768 px), so each line's *Qty back*, *Reason*, *Condition* and *Note* sit on one row.
- A bill's Labour Charges are listed under its items: **Labour Charges · \<fitter\>**, the amount, *Not refunded: the fitter did the work*. A tick box **Refund the Labour Charges too** asks for a manager's PIN and a reason (a new approval kind, like *Refund by transfer*). Ticked, the whole amount is refunded with the items.
- An **exchange** can add new Labour Charges, as any bill can.

### The cash desk (mockup F3)

- A **Fitters to pay** panel: each fitter with money owed today, *jobs*, the amount **payable now**, and what is **waiting** (Labour Charges on bills whose cash hasn't come to the desk yet). A fitter paid today shows *Paid Rs … at hh:mm*.
- **Pay** opens the existing **Cash out of the drawer** dialog with the new kind **Fitter payment**: the fitter (a dropdown showing what he's owed) and the amount, filled with the payable amount. It prints a cash-out slip like the other kinds.
- **Never more than payable now** (answer 1): the desk refuses an amount above it, saying what can be paid. Labour Charges still *waiting* for their bill's cash can't be paid early.
- Labour Charges on a bill **on account or paid by bank** are payable at once: there is no cash to wait for (answer 6).
- *As built (part C):* only a desk pulls `fitter_balances` (local schema 18); a counter never asks for it. The desk's figures count the labour lines of today's bills, and of any older bill whose cash is still in the queue (waiting); a voided bill's labour is no job and never waits. Its own fitter payments come off what is owed until a complete pull after the server took them, as its collections do. The panel shows only when a fitter is owed or worked or was paid today; the dropdown offers the fitters owed. A fitter's note is optional.

### The back office (mockup F5, F6, F7)

- **Sales › Fitters:** code, name, phones, jobs today, paid today, owed (with what is waiting). Search by code or name; **Add fitter**; deactivate (an inactive fitter isn't offered on new bills; his account stays).
- **Add / edit fitter:** code, name, phones, note.
- **Settings › Sales settings** (new screen, F9), built like *Stock settings*: **Labour Charges approval limit**, *A charge above this asks for a manager's PIN and a reason at the counter. 0 means never ask.*, then **Save settings**. Owner only (`admin.settings`), like the other settings screens; counters use it from their next sync. Later counter rules can join it (e.g. the return window, 30 days, which has no screen today). A screen of its own rather than a panel on *Shop and bill* (that screen is the printed bill) or tabs (the back office has none; Ctrl K finds screens).
- **A fitter's page:** what the shop owes him, what's payable now, this month's jobs and payments, and his **ledger**: *Labour Charges* (+, with the bill), *Paid at the desk* (−, with the cash-out), *Return* (−), *Void* (−), and the balance. *Ledger and statement* prints it, like a supplier's.

## Design

### The books (posting rules; D-149)

A new liability **2150 Labour payable (fitters)**, system role `LABOUR_PAYABLE`, kept per fitter on the party ledger (a new role, `fitter`), as suppliers are on `AP_CONTROL`.

| Event | Entry |
|---|---|
| **Sale with Labour Charges** (§4.1, new row) | `Cr LABOUR_PAYABLE (fitter)`: each labour line's amount, due its business date. The tender (`CASH_IN_TRANSIT`, bank, `AR_CONTROL`) covers the whole total, labour included. `SALES`, `SALES_DISCOUNT`, `COGS` and stock don't see it |
| **Return, labour refunded** (§4.2, new row) | `Dr LABOUR_PAYABLE (fitter)`: the amount refunded; settled with the rest of the refund. Not refunded: nothing |
| **Void** (§4.4) | the full reversal turns it around, as for every line (the fitter is owed less; if already paid, below zero) |
| **Fitter payment** (§4.5, new kind) | `Dr LABOUR_PAYABLE (fitter) / Cr CASH_DRAWER` |

- **Payable now** (the desk's figure, not a posting): the fitter's balance less the Labour Charges on bills still waiting in the desk's queue. It is never posted; the ledger stays one balance per fitter.
- **Balanced:** a sale's tender equals the items' net + rounding + labour. A rebuild replays labour lines and fitter payments and reproduces the ledgers (rule 4).
- **Day close and cash in transit** don't change: a bill's cash due includes its labour, so the handover clears it as today; the fitter payment is a cash-out from the drawer.

### Data (migration 0033)

- **`erp.fitter_accounts`** (`party_id`, `notes`): a party is a fitter when it has one, as suppliers have `supplier_accounts`. The code is unique among all parties, as today (the screen suggests the next free `F01`, `F02`…).
- **`erp.sales_labour_lines`**: `document_id`, `line_no`, `fitter_party_id`, `amount` (+ charged, − refunded), `original_labour_line_id` (a refund's original). Synced and audited.
- **`sales_documents.labour_total`** (`bigint NOT NULL DEFAULT 0`).
- `party_ledger_entries.role` and `party_balances.role` allow `fitter`.
- `accounts.system_role` allows `LABOUR_PAYABLE`; **2150 Labour payable (fitters)** is added under 2000 for every existing shop (as 0012 did for `CASH_SAFE`) and to `templates/retail-coa.json`.
- `cash_movements.kind` allows `fitter_payment` (its `party_id` is the fitter).
- **`tenants.labour_approval_limit`** (`bigint NOT NULL DEFAULT 1000000`, Rs 10,000 in paisa; `CHECK (>= 0)`, 0 = no PIN ever), sent to counters on the shop row as the return window is. A column, not `tenants.settings` (where the stock approval limit lives), because counters receive only the shop row's own columns.
- `overrides.kind` allows `labour_over_limit`.
- Every new table: `enable_tenant_rls`, `enable_sync`, `enable_audit` (rule 5, D-078); `schema.ts` mirrors them.
- Permissions (owner and manager; anyone else needs an approver's PIN): **`pos.labour.over_limit`** (a charge above the limit), **`pos.return.labour`** (refund Labour Charges), and **`fitters.edit`** (the back-office list, answer 3).

### Contracts (`packages/contracts`)

- The sale document (V1) and the return/exchange document (V2) gain an optional **`labour`** array (`lineNo`, `fitterId`, `amount`; on a return, `originalLabourLineId` and a negative amount) and **`amounts.labourTotal`**. Optional and additive (D-096): every bill written before still parses.
- Approvals gain **`labour_over_limit`** (a sale's line: the limit and the amount approved) and, on returns, **`labour_refund`**.
- Cash movements gain kind **`fitter_payment`** with `fitterId`.
- Pull datasets: **`fitters`** (id, code, name, status) for counters and desks; **`fitter_balances`** and the **queue's labour lines** (bill, fitter, amount) for desks; the **bills' labour lines** in the return datasets. Never phones or notes beyond what each screen shows.
- **Deploy order:** the API takes the new fields before any counter sends them (one deploy carries both; the server is updated first).

### `packages/domain`

- **The bill** (`bill.ts`): labour lines, the limit check (`labour_over_limit` above it, none at it), `labourTotal`, and the total = items after discounts and rounding + labour. The bill discount and its allocation, the floor checks and price approvals see items only. Credit checks see the whole total (the customer owes it).
- **`buildSaleDocument`**, **hold / recall**, **reissue**: carry the labour lines.
- **Server review** (`review-sale.ts`): checks the labour sums and the limit's approval; an unknown or inactive fitter, or a charge above the limit with no approval, is accepted and **flagged** (`unknown_fitter`, `labour_over_limit`), never rejected (rule 7).
- **Returns** (`return.ts`): a bill's refundable labour (what's left of each line); refunding it needs `pos.return.labour` or an approver (`labour_refund`); the whole line only.
- **Cash movements** (`cash-movement.ts`): `fitter_payment` names a fitter and is refused above what he can be paid now (answer 1). The server still accepts one that arrives over it (two desks, offline) and flags it `fitter_overpaid` (rule 7).
- **`fittersToPay`**: per fitter, owed, waiting, payable now, jobs, paid today, from the desk's data. Pure, golden-tested; the desk panel and the back-office list use it.

### `packages/posting`

`sale.ts`, `return.ts` (and exchange), `void.ts` and `cash.ts` as in the table; `load.ts`, `post.ts`, `rebuild.ts` and `wipe.ts` learn the labour lines and the new kind.

### The API

- **Push** stores labour lines and posts them; **pull** serves the new datasets.
- **`GET` / `PUT /api/settings/sales`**: the limit (owner only, `admin.settings`), audited.
- **`/fitters`**: list (with owed, waiting, jobs and paid today), create, edit, deactivate; a fitter's page and ledger, from the party ledger (as suppliers').
- **Reports** that sum bills must keep shop sales apart from Labour Charges. Each reader is checked and tested:

| Reader | Change |
|---|---|
| Sales register, daily sales, sales by item, category or salesperson (`reports/sales.ts`), dashboard (`reports/dashboard.ts`) | sales are items only; a **Labour Charges** column or figure beside them where the totals reconcile with the bills |
| Bills list and bill page (`reports/bill.ts`) | the labour lines and fitter on the bill; the total as the customer paid |
| Customer statement (`reports/partners.ts`) | unchanged: the customer owes the whole bill |
| Desk day close, cash flow | the fitter payments as their own cash-out kind |
| Profit and loss, balance sheet | 2150 appears as a liability; nothing in income |
| Exceptions | `unknown_fitter`, `labour_over_limit`, `fitter_overpaid` |

### The screens

- **POS:** `Alt+B` and the dialog (F1), the bill line (F2), the printed line (`print/BillPrint.tsx`, F4), the wide return dialog with the labour line (F8), the desk panel and the cash-out kind (F3). The key bar shows `Alt+B` **Labour**.
- **Back office:** Sales › Fitters, the dialog and the fitter's page (F5–F7), built on the Suppliers screens; Settings › Sales settings (F9): a new menu entry (`salesSettings`, before *Stock settings*), route and screen.
- Words through i18n keys, logical CSS, tenant-locale money (rule 10).

## Owner answers (2026-12-10, in chat)

1. **A fitter is never paid more than he can be paid now: refused.** "Now" is his balance less the Labour Charges still waiting for their bill's cash. (Not chosen: allow it as an advance, with a warning.)
2. **Every salesman adds Labour Charges**, with no PIN up to the limit (answer 5).
3. **The owner and the manager manage the fitters list** (`fitters.edit`).
4. **Fitters start at zero** at go-live, with no opening balances.
5. **A charge above Rs 10,000 needs a manager's PIN**, the limit set by the owner on a new **Settings › Sales settings** screen (owner, 10 Dec: its own screen, not a panel or tabs on *Shop and bill*). (Not chosen: no limit.)

Still open, not needed to build: how the shop records fitting money today, outside the legacy system (it decides only whether old sales figures ever included it).

## Tests (first)

- **Golden (`packages/posting`):** a cash sale with items and Labour Charges (sales untouched, `LABOUR_PAYABLE` credited); on account and by bank; with a bill discount (labour untouched); Labour Charges only; two fitters on one bill; a return without and with the labour refunded; an exchange adding labour; a void; a fitter payment; every entry balanced; the rebuild equals the live ledgers.
- **Golden (`packages/domain`):** bill totals with labour (discount, rounding, credit check); the limit (exactly Rs 10,000 needs no PIN, Rs 10,001 does, 0 = never); the document built; hold, recall and reissue keep it; review (`unknown_fitter`, sums); the refundable labour and its approval; `fitter_payment` refused above payable now; `fittersToPay` (waiting, payable now, on-account bills payable at once, paid today).
- **Contracts:** documents from before still parse; the new fields; refused shapes.
- **Integration (`apps/api`):** push a sale with labour → its lines, ledger and balance; a duplicate push; the datasets pulled; `/fitters` and a fitter's ledger; the limit saved and pulled; an overpayment arriving from a second desk (accepted, flagged); permissions; RLS; the migration adds 2150 to an existing shop; each report in the table above.
- **Component:** the `Alt+B` dialog and its approval above the limit, the bill line, the return's labour line and approval, the desk panel and the cash-out kind (refused above payable now), the back-office screens and the settings panel.
- **e2e:** a counter sells a part with Labour Charges; the desk takes the cash and pays the fitter; the fitter's page shows both rows and a zero balance.

## Verify

`pnpm check`, `pnpm test:integration`, `pnpm e2e`; `posting-check` (the rebuild) finds no difference on a database with labour sales, refunds, voids and fitter payments. On staging: a bill with Labour Charges printed on the HP P1005, the desk paying the fitter, a return with and without the refund, and the fitter's page.

## Risks

- **Reports that sum bill totals** would count the fitter's money as sales: every reader in the table is checked, with a test.
- **A counter on the new code against the old API** would have its bills quarantined (strict contracts): the API deploys first.
- **A bill not yet synced** isn't in the desk's figures, so its fitter can't be paid for it until it arrives (the desk says *waiting* only for bills it knows). The same as supplier balances today.
- **Party codes are shared** by customers, suppliers and fitters: a fitter can't take a code a customer has.
- **Time:** about 5½ days before the 18 Dec go/no-go. Parts A–C merge separately, but go-live needs all three: Labour Charges on bills without a way to pay the fitter would leave 2150 growing. If time runs short, the desk's **Fitters to pay** panel waits; the **Fitter payment** cash-out (with what he's owed in its dropdown) does not.
