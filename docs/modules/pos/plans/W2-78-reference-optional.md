# W2-78 A payment's reference is optional everywhere

| | |
|---|---|
| **Module** | pos (`screens/paying.ts`, `PaymentDialogs.tsx`, `SplitDialog.tsx`), cash desk (`desk/ReceivePayment.tsx`), back office (*Correct a bill*, *Correct a return*), `packages/domain/src/sale-correction.ts`, the server (`apps/api/src/sales/`), the shop's setup (`packages/db/src/setup/tenant.ts`), one migration. **Not** `packages/posting`, `packages/ui`, or the counters' local database |
| **Status** | The rule is the owner's (*Optional everywhere*, 2 Jan 2027). **Accepted by the owner** 2 Jan 2027 |
| **Refs** | POS-06, CSH-05, ACC-08; D-187 (amends D-012); keeps D-131 (the bank is still asked), D-130 (who may approve), D-159 and D-164 (corrections); POS spec §12, §19; cash desk spec |
| **Size** | one part, one branch, one pull request |
| **Test-first** | Yes: the tests are committed before the code |

## What changes

A bank transfer, Raast, JazzCash, Easypaisa or card payment can be saved without its reference. The box stays where it is, with *(optional)* after its name.

| Where | Today | After |
|---|---|---|
| Counter: one method, and split payment | Required | Optional |
| Counter: **refund by transfer** | Required | Optional. The approver's PIN is still asked |
| Cash desk: *Receive payment* | Required | Optional, and the box shows for every method but cash |
| *Correct a bill*, *Correct a return*: how it was paid | Required | Optional |
| The same two: **money sent or collected by transfer** | Required | Optional. `sales.bill.correct_transfer` is still needed |
| Back office: customer and supplier payments, expenses, transfers | Optional | As today |

**Keys:** with the bank chosen by `1`–`9` or a click, the cursor still goes to the reference; `Enter` from there saves, empty or not. `Enter` on a bank saves at once, where it used to stop at the empty reference.

**Without a reference** the bill, receipt and lists show the method alone (*Raast*), as they do today for a payment that has none.

## What doesn't change

- **The books:** posting never reads the reference. No stock, customer or account figure changes.
- **What is always recorded:** the amount, the method, the bank, the time, the bill, who took it and who approved it.
- **A reference that is typed** is kept, printed and searched as today, 40 characters at most.
- **Everything recorded so far.**

## How

| Choice | Why |
|---|---|
| **Migration 0043 sets `payment_methods.requires_reference` to false** for every shop, and the setup creates methods so | The counter, the cash desk and the server already follow this flag, and the counters pull it. The rule in `tender.ts` and `collection.ts` stays, with its tests: it asks only where the flag is on |
| **The column stays** | The counters' pull has it (sync spec §3), and a shop may want it back for one method later |
| **The same migration lets `sales_correction_payments` hold a transfer without a reference.** A reference on anything but a transfer is still refused | The table has a rule that a transfer needs one |
| **`reference_missing` goes** from `correctedPayments` and the two pages; an empty reference is stored as none | That rule is fixed in the code, not set by the flag |
| **Receive payment shows its box for every method but cash** | Today it shows only when the flag is on, so it would disappear |

**During the update:** the server is first. A counter still on the version before follows the new flag as soon as it pulls it. Its *Receive payment* then has no reference box until the counter loads the new version by itself (D-173); nothing is refused meanwhile. A bill made before with a reference is accepted as always.

## Tests written first

- **`packages/domain`** (golden): `corrected-payments.json`: a transfer without a reference is stored with none, given back and collected back; the case that expected `reference_missing` changes with the rule. Tender and collection: a method without the flag settles with and without a reference; with the flag it still asks.
- **Migration and setup** (integration): every shop's flags after it, each in its own shop (rule 5), and `row_version` moved so the counters pull it; a new shop's methods; the table takes a transfer without a reference, and refuses one on cash.
- **API** (integration): a pushed sale, split payment, refund by transfer and collection without a reference are accepted **with no exception**; a correction of a bill and of a return without one, with the same ledger entries as with one; without the permission a transfer is still refused.
- **Counter and cash desk:** the label with *(optional)*, saving empty and filled in, the bank still required, the keys above, the approver's PIN on a refund by transfer.
- **Back office:** both pages save without a reference; the box keeps its place.
- **e2e:** a Raast bill without a reference, and a customer's payment by transfer without one, seen in the back office.

## Verify

1. `pnpm check`, `pnpm test:integration` and the whole `pnpm e2e`, with their output shown. The recorded pictures of the payment pop-ups are made again and looked at.
2. The reports reconcile after the new integration bills (rebuild finds no difference).
3. **By the owner, on staging:** a transfer, a split payment, a refund by transfer and a customer's payment, each without a reference; then one with it.

## Scope

- **In:** the above; i18n texts (en); D-187; the data model (§5), POS spec §12 and §19, the cash desk spec, the sync spec's line on refunds; the rows of the ERP Test Suite sheet.
- **Out:** a switch per method on the *Payment methods* page; a list of payments without a reference; matching with the bank's statement.

## Risks

| Risk | Mitigation |
|---|---|
| A customer says a payment or refund never came, and there is no reference to look up | The owner's choice. The bank, amount and time are there. Staff are asked to fill it in when they have the number, above all on refunds |
| Staff stop filling it in | The box stays in the same place, and the cursor still goes to it after the bank |
| The server and the counters disagree for a while | The server changes first, so a counter never sends what the server would flag |

## Decision

**D-187: a payment's reference is optional, for money in and money out.** Recorded in the [decision log](../../../06-DECISION-LOG.md).
