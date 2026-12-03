# W2-23 Bank accounts: added in the back office, chosen on the POS, and the legacy "bank customers" retired

| | |
|---|---|
| **Issue** | #251 |
| **Module** | accounting (bank accounts, posting), POS (the payment dialogs), cash desk (collections), sync (one dataset, one optional field), migration (`tools/legacy-import`, the Delux tenant spec). **Not** `packages/ui` |
| **Status** | Accepted by the owner (2026-12-02), questions 1–6 as recommended |
| **Refs** | POS-06 (tender), POS-17 (payment pad), CSH-05 (collections), ACC-01, ACC-04, ACC-08 (method → GL account), MIG-02 (opening balances); D-095 (Raast and bank transfer on HBL, partly replaced), D-100, D-111; D-131 (new, below); posting rules §2 and §4.1; migration doc §3.4, §3.5, §4.3 |
| **Depends on** | nothing |
| **Size** | about 4½ days, in two PRs: **A** (bank accounts page, migration fix) 1½ days; **B** (a bank per payment, the POS choice, posting) 3 days |
| **Test-first** | Domain golden cases, posting golden cases and the integration tests come before their code |

## The problem

1. **One bank per method.** `erp.payment_methods` holds one `bank_account_id` and one row per code, so every *Bank transfer* and *Raast* payment posts to **HBL** (D-095).
2. **Banks are made only by the setup script** (`packages/db/src/setup/tenant.ts`). The back office can't add one, so supplier payments, expenses and fund transfers can't use a new account.
3. **Posting reads the method's *current* bank** (`packages/posting/src/db/load.ts`, `context.accounts.methods`). Changing a method's bank (the setup script can) moves every later-synced and every rebuilt sale to the new bank (rule 4 broken in practice).
4. **The legacy chart (Nov 2026 dump) has no HBL.** It has Soneri (the shop's) and three Meezan accounts in three people's names. The importer still maps `10-04-0002` (the first Meezan account) to *1160 HBL* and leaves `10-04-0003` and `10-04-0004` unmapped.
5. **The legacy "bank customers".** The three Meezan accounts are also customers (parties 0358, 0371, 0364; 0245 unused). A transfer sale is billed on account to the bank, and journal vouchers clear it later: bank customer → cash in hand → bank → suppliers. Jul–Nov 2026: 2,650 bills, Rs 16.1 M, about 16% of all bills and about 20 a day, split roughly 9 / 8 / 4 a day over the three accounts. These parties are imported as customers today.

The owner (2026-12-02): don't copy the workaround; take the transfer into the right bank at the sale.

## Design

### Part A: bank accounts in the back office (PR 1)

- **Accounting → Bank accounts** page: a list (name, kind, its ledger account, balance, active) and an add/edit dialog. *Add* takes the name and the kind (bank, wallet, card clearing). In one transaction it creates the ledger account under *Cash and bank* (next free code in 1100–1199) and the `bank_accounts` row. *Edit* renames.
- **Deactivate:** refused while the balance isn't zero or a payment method still uses the bank, with a message saying which. Never deleted.
- **API:** `POST /accounting/bank-accounts` and `PATCH /accounting/bank-accounts/:id` (rename, deactivate), permission `acc.chart.edit` (question 3), audited, inside `withTenant`.
- **Effects:** every screen that already lists banks picks the new one up: supplier payments, expenses, fund transfers, the cash book, the dashboard, the money reports. So does the cash desk's *Bank deposit* list on its next sync. No POS code changes in Part A.
- **The migration fix:**
  - `tools/legacy-import/mapping/delux.json`: `10-04-0002/3/4` → three new ledger accounts (*Bank: Meezan 1* 1161, *2* 1162, *3* 1163, renamed by the owner on the Bank accounts page (people's names stay out of git)). `10-04-0001` stays on 1150 Soneri.
  - A new `bankPartners` list (like `cashPartners`): 0358, 0364, 0371, 0245 are **not imported as customers**.
  - Their legacy AR balance is shown on the reconciliation as *bank customers, carried in the bank's statement figure*, not added to receivables. The banks' opening comes from the statements, as now (§4.3).
  - `infra/db/tenants/delux.json`: the three Meezan accounts added; HBL per question 1.
- **Databases already loaded** (`erp_dev`, staging and the pilot): the four bank parties are set to *inactive* by a one-off, audited step in the import tool (`pnpm legacy:retire-bank-parties`), so the counter can't sell to them on account. Their history stays.

### Part B: a bank on each payment (PR 2)

- **Server, new table `erp.payment_method_banks`:** `(tenant_id, id, payment_method_id, bank_account_id, sort, is_active, …)`, unique per method and bank. It has forced RLS, sync and audit (`enable_tenant_rls`, `enable_sync`, `enable_audit`) and is mirrored in `schema.ts`.
  - One row per existing method bank (the migration seeds it from `payment_methods.bank_account_id`).
  - `payment_methods.bank_account_id` stays as *the first bank*, used only for documents that name none.
- **Payment methods page** (Accounting → Payment methods): per non-cash method, tick its banks and set their order. At least one is required; cash and on account have none.
  - The setup script no longer changes a method's banks once they exist. It reports *changed in the back office* instead, which ends hazard 3.
- **A payment records its bank, as an optional field:**
  - `bankAccountId` (optional, uuid) is added to the sale's `Payment`, the return's `ReturnPayment` and the desk's `CustomerCollectionV1` in `packages/contracts`.
  - No new document version: old documents simply lack it.
  - The server is deployed before the POS (strict schemas), as always.
- **Server tables** (migration): `sales_payments.bank_account_id` and `payments.bank_account_id` (the collections), nullable.
  - On receipt the server stores the document's bank, or, when it names none, the method's first bank.
  - The existing rows are backfilled with their method's bank today, so every stored payment names its bank.
- **Posting** (`sale.ts`, `cash.ts`, `load.ts`): a non-cash payment posts to **the payment row's bank** (`bankOf`), not to the method's current bank. Ledgers rebuilt later come out the same.
- **Never rejected (rule 7):**
  - A document whose bank isn't linked to the method, or is inactive, still posts to that bank. It records an exception `bank_not_linked`.
  - A multi-bank method with no bank (an old counter) posts to the method's first bank, with exception `bank_missing`.
  - The owner moves either one with a fund transfer if it was wrong.
- **To the POS:** a new checkout dataset `payment_method_banks` (`id`, `payment_method_id`, `bank_account_id`, `bank_name`, `sort`, `is_active`) in `CHECKOUT_COLUMNS`, and a local table in `apps/pos/src/db/migrate.ts`. That's the bank's name only, never its ledger account. The sync spec §3 comment "never a method's bank account" is replaced by D-131.
- **Domain** (`packages/domain`): `check(settings, total, tender)` gains two problems:
  - `bank_required`: a payment on a method with more than one active bank names none;
  - `unknown_bank`: it names a bank not linked to the method.

  A method with one bank fills it in itself. Golden-tested, used by the POS and by the server's exception check.
- **The POS screens:**
  - **Method dialog** (`PaymentDialogs.tsx`): with more than one bank, a row of large buttons above the reference (*Meezan 1*, *Meezan 3*, *Meezan 2*, *Soneri*). **None preselected**; keys 1–9 pick. *Finalize* without a bank shows "Choose the bank". With one bank, the dialog is as today.
  - **Split payment:** each transfer row gets the same choice (a compact select), required in the same way.
  - **Refund by transfer** and **the desk's customer collection** get the same buttons.
  - **Receipt:** "Bank transfer · Meezan 1".
  - No change to cash, on account, any single-bank method, or the POS's sizes and layout.
- **Reports:**
  - *Money received* shows the bank next to the method, and its by-method summary splits a multi-bank method by bank.
  - The cash book per bank already works from the ledger.
- **Exceptions review:** `bank_not_linked` and `bank_missing` appear with the document and the bank used.

## Questions for the owner

The owner accepted every recommendation (2026-12-02).

1. **HBL:** does the shop still have an HBL account? Recommended: **no**. Deactivate HBL in the tenant spec and on staging and the pilot. Any transfers the pilot already posted to HBL are moved to the right Meezan account with one fund transfer each.
2. **Bank names the cashier sees:** recommended *Meezan 1*, *Meezan 2*, *Meezan 3*, *Soneri*. Renaming later is allowed and changes no history.
3. **Who may add banks and link them to methods?** Recommended: holders of `acc.chart.edit` (the owner, and the Accountant role), as for the chart of accounts. The alternative is the owner only, with a new permission.
4. **Which methods take several banks at go-live?** Recommended: *Bank transfer* and *Raast* → all four. Card, JazzCash and Easypaisa stay as they are.
5. **Account numbers on the page?** Recommended: **not in this task**. The name is enough to tell them apart, and it keeps personal account numbers out of the system.
6. **Bills from a counter not yet updated** (no bank on a multi-bank method): post to the first bank with an exception, as above? Recommended: yes.

## Tests

- **Domain golden** (`tender.json`, `refund-tender.json`, `collection-document.json`):
  - one bank: filled in;
  - several banks: none → `bank_required`, one named → ok, a stranger → `unknown_bank`;
  - split payment with two transfer rows on different banks;
  - refund by transfer;
  - a collection.
- **Posting golden** (`post-sale.json`, `post-return.json`, `post-cash.json` for the collection):
  - a payment's bank decides the account;
  - two transfers to two banks in one sale;
  - no bank → the first bank;
  - a later change of the method's banks changes nothing for a stored payment (rebuild property).
- **Integration:**
  - creating a bank makes its ledger account under *Cash and bank* in one transaction;
  - deactivate is refused with a balance or a method link;
  - `payment_method_banks` RLS and sync;
  - push of a sale with a bank stores it and posts there;
  - push without one stores the first bank and records `bank_missing`;
  - a bank not linked → posted plus `bank_not_linked`;
  - the backfill gives every existing payment its bank;
  - the setup script no longer moves a method's banks.
- **Legacy import:**
  - `bankPartners` aren't imported as customers;
  - their balance appears on the reconciliation's own line;
  - `10-04-0002/3/4` map to 1161–1163;
  - the retire step sets the four parties inactive, once, and audits it.
- **POS:**
  - the method dialog shows the bank buttons only with several banks, none chosen;
  - *Finalize* refuses without one;
  - keys pick;
  - the receipt prints the bank;
  - split, refund by transfer and the desk collection each require a bank;
  - an old local DB migrates and pulls the new dataset.
- **Back office:**
  - the Bank accounts page adds, renames and refuses a deactivate with the reason;
  - the Payment methods page ticks and orders banks.
- **e2e:**
  - `counter.spec`: a sale paid by bank transfer to *Meezan 3* shows in *Money received* under that bank and in its cash book;
  - `ledger.spec`: a bank added in the back office appears in the fund transfer list and the cash desk's deposit list.
  - `pos-look` screenshots unchanged (single-bank methods in the e2e tenant), plus one new screenshot of the method dialog with several banks.

## Verify

- `pnpm check`, `pnpm test:integration`, `pnpm e2e`, output shown, for each PR.
- **By hand on `erp_dev`:**
  - add *Meezan 1* and link it to Bank transfer;
  - sell by transfer on a counter, pick it, and see the receipt;
  - check the cash book for that bank;
  - check the trial balance balances;
  - rebuild the ledgers and check the same totals.
- **Migration rehearsal on the Nov 2026 dump:**
  - the four bank parties are gone from customers;
  - AR equals the legacy customer total less the bank customers' line;
  - the reconciliation passes.
- The test sheet gets rows for the bank page, the methods page, the bank choice in the four POS dialogs, and the retired bank parties.
- **The go-live checklist:**
  - cashiers stop selling on account to "Meezan" and take *Bank transfer → the bank* instead;
  - the banks' statement balances at 31 Dec go in `opening-inputs.json`.

## Order

**PR A** (branch `w2-23-bank-accounts`):
1. Integration tests for the routes.
2. The bank accounts routes and page.
3. Legacy-import tests.
4. `bankPartners`, the account mapping, the retire step.
5. `delux.json`.
6. Docs:
   - migration doc §3.4, §3.5;
   - posting rules §2 chart rows;
   - data model.

**PR B** (branch `w2-23-bank-per-payment`):
1. Domain and posting golden cases.
2. The DB migration (table, columns, backfill) and `schema.ts`.
3. The contracts.
4. The API's receive path, posting and exceptions.
5. The sync dataset.
6. The POS local table and the four dialogs, plus the receipt.
7. The Payment methods page.
8. The reports.
9. e2e.
10. Docs:
    - D-131 (a bank on each payment; the POS learns bank names, not accounts; replaces D-095's "on HBL");
    - posting rules §4.1;
    - sync spec §3 and §6.1;
    - POS spec §12;
    - PRD POS-06 and ACC-08;
    - "as built" notes here.

## Out of scope

- Account numbers, IBANs and statement import (question 5).
- Bank reconciliation (matching each statement line).
- Choosing a bank on supplier payments by cash at the desk (they're cash).
- Card machines per bank (question 4); they can use the same mechanism later without code changes.
- Moving the pilot's past HBL transfers. That's a fund transfer the owner makes (question 1), not code.

## As built, part A (2026-12-02)

- **Routes:** `GET /accounting/bank-accounts` (`acc.chart.edit` or `reports.financial`): every bank with its account code, balance and the names of the methods that take money into it. `POST` makes the account and the bank in one transaction: the account code is one after the last under 1100 (1181 for Delux), the bank's code comes from its name. `PATCH` renames both, or stops and starts both. Refusals: `name_taken` (409), `bank_in_use` with the methods (409), `bank_has_balance` with the amount (409), `no_free_code` (409).
- **Page:** Accounting → *Bank accounts* (`#/accounting/banks`), with the kind fixed once made.
- **People's names stay out of git** (the repo is public): the spec makes *Bank: Meezan 1, 2, 3* (1161–1163). The owner renames them on the page to the names the cashier knows (question 2). Re-running the tenant setup then reports a name drift and changes nothing.
- **HBL stays active in part A:** Bank transfer and Raast still post to it until part B lets a method take several banks. It is stopped in part B, once no method uses it (question 1).
- **Importer:** `bankPartners` in `mapping/delux.json`; `partyBalances` lists them as `banks`; the reconciliation's customer check adds their line; `opening/parties/bank-customers.csv`; `pnpm legacy:retire-bank-parties` (audited as `legacy-import retire-bank-parties`).
- **To run on staging and the pilot after merging:** the tenant setup (adds 1161–1163 and the three banks), then `pnpm legacy:retire-bank-parties` against each database.

## As built, part B (2026-12-02)

- **Migration 0027:** `erp.payment_method_banks` (forced RLS, synced, audited; a link is never deleted, a bank taken off goes inactive) with `bank_name` copied by triggers, so a renamed bank re-sends its links to the counters; `sales_payments.bank_account_id` and `payments.bank_account_id`; the two exception kinds. Its backfill (per tenant, as the migration role) seeds one link per method from `payment_methods.bank_account_id`, and gives each stored non-cash payment **the bank its posting used** (its recorded context), else the method's bank of today: a rebuild then finds no difference.
- **Bank exceptions are the server's only:** `bank_missing` and `bank_not_linked` are stored with the document (details: line, method, bank and its name; a collection's number) and counted on it, but never put in the push result. A counter from before reads that result with the closed list of kinds and would refuse an unknown one (`RECORDED_ONLY_KINDS` in contracts). A bank that isn't the shop's is `unknown_reference`, like an unknown method.
- **Posting fallback:** a payment's bank account comes from the context's `targets`. A context recorded before W2-23 has none for it, so a rebuild posts that payment to the method's account, as it did.
- **The domain** checks banks only when it knows them (the counter); the server's re-check has no banks and never asks for one. `paymentBank` decides the stored bank and the exception.
- **Setup script:** gives a bank only to a method that has none (as its first, with its link) and reports any other difference as drift; the Payment methods page owns the banks.
- **Routes:** `GET /accounting/payment-methods` (as Bank accounts), `PUT /accounting/payment-methods/:id/banks` (`acc.chart.edit`): the first becomes the method's own bank. Refusals: `bank_required` (none), `no_banks` (cash, on account), `bank_inactive`, 400 for a bank twice or not the shop's. A bank in use counts its active links too.
- **Report:** *Money received* names the bank after the method ("Raast · Meezan 2") when the method takes several banks or the bank isn't the method's own; its by-method summary splits accordingly.
- **POS:** local schema 15; the receipt prints the bank only where the cashier chose it; split keeps one row per method (one bank per method per bill).
- **Tests adjusted while building:** deleting links in two integration tests goes round the sync triggers (a synced table refuses a delete); the posting test's method list gained Bank transfer; the page test reads the house checkbox's `aria-checked`; the pilot wipe keeps the links table (a setting).
- **e2e** (`counter.spec`): the owner gives Bank transfer Meezan 1 and Meezan 3 after HBL; the counter picks Meezan 3 with key 3, the receipt names it, and Meezan 3's balance on Bank accounts shows the sale.
- **After merging, on staging and the pilot:** set Bank transfer and Raast to Meezan 1, 2, 3 and Soneri on the Payment methods page (owner answer 4), then stop HBL on Bank accounts once nothing is left in it (owner answer 1).
