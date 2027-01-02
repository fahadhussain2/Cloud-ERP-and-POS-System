# Data Model (logical)

| | |
|---|---|
| **Status** | Draft for owner review. Logical model only; exact DDL is written at implementation. |
| **Related** | [Architecture](02-ARCHITECTURE.md) · [Posting rules](04-ACCOUNTING-POSTING-RULES.md) · [Migration](05-LEGACY-MIGRATION.md) |

---

## 1. Conventions (apply to every table unless stated)

| Convention | Rule |
|---|---|
| Primary key | `id uuid` (UUIDv7). For POS documents it is generated on the device. |
| Tenancy | `tenant_id uuid not null` plus an RLS policy. Global tables (currencies, countries) are explicitly allow-listed. |
| Human codes | `code` / `number` is unique per tenant (or per tenant + device for POS series). The UUID is the identity; the code is for people. |
| Money | `bigint` in **minor units** (paisa / fils). Never float or numeric for money. The tenant's `currency_minor_units` defines the scale. |
| Quantity | `numeric(14,3)`. In TypeScript, quantities are integer thousandths (`qty_milli`) inside `packages/domain`. |
| Rates / percent | Basis points `int` (1% = 100 bp). |
| Time | `timestamptz` (UTC). `business_date date` is computed with the tenant timezone and day cutoff ([Arch §4.4](02-ARCHITECTURE.md)). |
| Audit columns | `created_at`, `created_by_user_id`, `updated_at`, `updated_by_user_id` on master data. |
| Sync columns | Downloadable (synced) tables have `row_version bigint`, `txid xid8` (set by trigger) and `deleted_at` (soft delete). |
| Immutability | Rows in document and ledger tables are never updated after posting, except for workflow status fields (e.g. `handover_status`, `status: voided`). Every status change is also written to the audit log. |
| Legacy | Migrated rows keep `legacy jsonb` with the original IDs and values for traceability. |
| Schema and helpers | All tables are in schema `erp`, created by SQL migrations in `packages/db/migrations/` (D-078):<br>• **tenant tables:** `SELECT erp.enable_tenant_rls('erp.<t>')` (forced RLS on `tenant_id = erp.current_tenant_id()`)<br>• **synced tables:** also `erp.enable_sync` (`txid` / `row_version` by trigger, `DELETE` refused)<br>• **audit columns:** `erp.enable_audit`<br>• **default ID:** `erp.uuid_v7()`<br>• **status columns:** `text` + `CHECK`, not enums |

Data in this document is grouped by area. Fields marked † are derived and maintained by the posting engine.

---

## 2. Platform

**tenants:** `name, legal_name, base_currency (ISO 4217), currency_minor_units, timezone (e.g. Asia/Karachi), locale, fiscal_year_start_month (1–12), fiscal_year_locked bool, tax_mode (none|inclusive|exclusive), cash_rounding_increment (minor units, e.g. 100 = Rs 1), day_cutoff_hour (Delux 4), closing_time (Delux 20:00), cash_handover_mode (required|off; Delux: required), return_window_days (Delux 30, PRD Q3; W1-13), lock_date, settings jsonb, status`
- `settings.inventory` (W1-18, D-107): `adjustmentApprovalLimit` (minor units; a loss above it waits for the owner; missing = Rs 10,000).
- `settings.labels` (W1-17, D-106): the label template: `widthMm, heightMm, marginMm, shopAbbr, showName, labelMakerBarcoded`; missing keys take the defaults in `@erp/domain` (`DEFAULT_LABEL_TEMPLATE`).

**branches:** `code, name, address, phone, receipt_header jsonb`

**locations:** `branch_id, code, name, kind (shop|storage|damaged), is_sellable`
- Delux: `SHOP` (sellable), `GODOWN` (storage), `DAMAGED` (not sellable).

**devices:** `branch_id, code (C01… counters, D01… cash desks, M01… mobile; never reused), name, kind (counter|cash_desk|mobile), public_key (ECDSA P-256, SPKI), status (active|revoked), enrolled_at, enrolled_by_user_id, revoked_at, revoked_by_user_id, print_profile_id (null = the tenant default)` (D-082, D-055)
- Still to come: `last_seen_at`, `app_version`, `health` in a separate device-health table (PLT-09), so routine check-ins don't create audit or sync noise.

**print_profiles:** `name, paper_format (a4|a5|thermal_80|thermal_58), code_type (barcode|signed_qr), copies (1|2), template_options jsonb (header lines, policy text, font size), is_tenant_default`
- Delux: one profile `A5 landscape dot matrix` (`paper_format = a5`), `barcode` (Code 39), 1 copy, the default for every device.
- At most one `is_tenant_default` per tenant.

**device_enrollment_codes:** `branch_id, kind, name, code_hash (SHA-256), created_by_user_id, expires_at (15 min), used_at, used_by_device_id`

**device_challenges:** `device_id, nonce_hash, expires_at (60 s), used_at`. A single-use nonce a device signs to get a token.

**device_tokens:** `device_id, token_hash, expires_at (15 min)`. Deleted when the device is revoked. See the [platform spec](modules/platform/spec.md).

**device_series** (server mirror for gap detection): `device_id, family (S|H|R|M|Z), last_accepted_seq, missing_seqs int[]`

**users:** `username, email, full_name, short_code (for quick PIN unlock), password_hash (Argon2id), pin_verifier (slow hash + salt), status (active|disabled), password_changed_at, must_change_password` (a generated password must be changed before anything else, D-083)
- Unique per tenant: `username` and `email` (case-insensitive), `short_code`.
- The audit log never stores `password_hash` or `pin_verifier`. Back-office login checks only `password_hash` (D-081).

**user_login_state:** `user_id, failed_logins, locked_until, last_login_at`. Kept apart from `users`, so logins don't create audit or sync noise. 5 failures → locked for 15 min.

**sessions:** `user_id, token_hash (SHA-256), created_at, expires_at (sliding: 48 h after the last request, 7 days after sign-in at most, D-155), last_seen_at, revoked_at, ip, user_agent`. Back office only.

**tenant_directory:** `code (e.g. delux) → tenant_id`. Used by the login, the one table readable across tenants, and it holds nothing else (D-081).

**roles:** `name, template_key (owner|manager|cashier|salesman|purchaser|accountant, or null for a custom role), permissions text[], limits jsonb`
- Permissions are catalog keys from `packages/domain` (`pos.void`, `pos.return.create`, `cost.view`, …); `*` = all (Owner).
- `limits`: `{ maxDiscountBp, voidWindow: none|same_day_before_handover|same_day }`. Yes/no abilities are permissions, not limits (D-081). No window allows a void after the cash handover (D-099): `same_day` is judged as `same_day_before_handover`, and migration 0013 moved every `same_day` role to it.

**user_roles:** `user_id, role_id, branch_id (nullable = all branches)`

**reason_codes:** `kind (return|void|adjustment|override|variance|no_receipt), code, label, sort, is_active`

**audit_log:** `at, user_id, device_id, request_id, action, entity, entity_id, before jsonb, after jsonb, ip`. Append-only for every role, the owner included (no update, delete or truncate).
- Master data: written by a trigger (`erp.enable_audit_log`) as `create` / `update` / `delete` (soft delete), with before/after and secret columns removed.
- Logins: written by the API as `login.success`, `login.failed`, `login.locked`, `login.refused_locked`, `logout` (`entity = 'session'`).

---

## 3. Parties (customers and suppliers)

One **party** can be a customer, a supplier, or both. The legacy data has 39 such parties.

**parties:** `code, name, contact_person, phones text[], email, address, city, country, tax_id (NTN/TRN), label_abbr (printed on labels, e.g. ADDI), notes, status (active|inactive), legacy jsonb`

**customer_accounts** (1:1 with party, optional): `party_id, price_tier_id, credit_allowed bool, credit_limit (null = no limit, D-085), offline_daily_cap, payment_terms_days, legacy jsonb`

**supplier_accounts** (1:1 with party, optional): `party_id, payment_terms_days, default_lead_days, legacy jsonb`

**fitter_accounts** (1:1 with party, optional; W2-39, migration 0033, D-149): `party_id`. A party with one is a fitter, kept on the party ledger under the role `fitter` (2150 Labour payable).

**party_balances**†: `party_id, role (customer|supplier), balance, as_of` (synced to devices for customers)

**party_ledger_entries**†: `party_id, role, entry_date, due_date, amount (+ increases what is owed), source_type, source_id, memo`
- Ageing uses FIFO allocation at report time. The MVP has no allocation table.

Walk-in customers are **not** parties. Sales without `customer_party_id` are walk-in sales. An optional `walkin_phone` is stored on the sale.

---

## 4. Catalog and pricing

Built in migration `0006` (W0-13). Every catalog table has `legacy jsonb`: the original keys and values of an imported row, and the marker the importer uses to recognise the identifiers and vehicle tags it derived (D-085).

**units:** `code (PCS, SET, LITRE, METER, FOOT), name, allows_fraction` (LITRE, METER and FOOT for Delux)

**categories:** `code (e.g. ABEA), name, parent_id, pricing_rule jsonb, return_policy jsonb`. Added and renamed in the back office (W2-55, D-166): the code never changes; one name per shop, checked by the API
- `pricing_rule`: `{ tier_markups_bp: {RETAIL: 2500, MECHANIC: 2000, WHOLESALE: 1500}, floor_min_margin_bp: 500 }`
- `return_policy`: `{ returnable: true, window_days: 30 }`

**brands:** `name` (unique per tenant, ignoring case)

**origins:** `name` (country of origin, e.g. Japan, China, Taiwan; unique ignoring case)

**items:** `code (unique, scannable, e.g. ABEA001), name, category_id, brand_id, origin_id, unit_id, variant (position/size: R/H, L/H, FRONT, SET…), spec (non-vehicle spec, e.g. 6PK, H4, 6203), bin_location, default_supplier_id, min_qty, max_qty, exclude_from_reorder, floor_price (nullable → category rule), tax_code_id, status (active|dormant|discontinued), legacy jsonb`

**item_identifiers:** `item_id, kind (barcode|oem|alternate|supplier_ref), value, normalized_value, is_primary`
- `normalized_value` = uppercase with spaces, `-`, `/` and `.` removed. It is indexed.
- Barcodes are unique per tenant. OEM/alternate numbers may repeat across items (alternatives), and search returns all of them.
- Every item gets a `barcode` identifier equal to its `code`, because legacy labels encode the item code.

**vehicle_makes:** `name` (TOYOTA, SUZUKI, HONDA…)

**item_compatibility:** `item_id, make_id (nullable: a model or years without a make), model (text, e.g. CIVIC, MEHRAN), year_from, year_to (null = open-ended), note`. A light vehicle tag (D-014).

**price_tiers:** `code (RETAIL|MECHANIC|WHOLESALE…), name, sort, is_default` (exactly one default)

**item_prices:** `item_id, tier_id, price`. Unique `(tenant_id, item_id, tier_id)`.

**item_costs**†: `item_id, avg_cost (null = no cost known yet), on_hand (tenant-wide), last_cost, last_supplier_id, last_receipt_at` (built in W1-08; the last purchase comes from the opening, W1-14)

**item_floors**† (synced, W1-14, D-092): `item_id, floor` = avg_cost × (1 + the category's `floor_min_margin_bp`), kept by the posting layer; deleted when the item has no cost. The counter's floor: `items.floor_price`, else this, else the list price.

**item_cost_prices**† (synced, W2-48, D-157, migration 0034): `item_id, cost_price, bought_at` = `item_costs.last_cost` and `last_receipt_at`, copied by the posting layer in the same step that sets them (receipts, their amendments and cancellations, the opening), written again by the rebuild, marked deleted by the pilot wipe or when the item has no last purchase. The counter's Stock position shows it as the *Cost price*.

**opening_balances** (W1-14, D-101): `label` (unique), `branch_id`, `as_of`, `business_date`, `status` (draft → posted), `posted_at`, `legacy` (run totals, no personal data). **opening_balance_lines**: `line_no`, `kind` (stock · cost · customer · supplier · account), `item_id, location_id, qty, unit_cost (null = none known), last_cost, last_supplier_id, last_receipt_at` or, for a `cost` line (W2-38, D-148: an item with no stock, its legacy cost), `item_id, unit_cost` and the last purchase with no quantity (for an item that already has an average, only its last cost counts, W2-56), or `party_id, amount` or `account_id, amount`. `last_cost` without `last_receipt_at` is the legacy cost price: bought nobody knows when (W2-56, D-167, migration 0039). A posted opening is never changed.

**price_history** (built in W1-15, migration 0016, D-104): `item_id, tier_id (null = the item's own floor), old_value, new_value, source (manual|import|repricing), reason_code (when a price went down), note, user_id, at`. Added to only; not synced.

**tax_codes:** `code, name, rate_bp, is_default` (Delux: one code at 0 bp, the default; an item without its own code uses it, and each sale line records the code that applied, ACC-09)

---

## 5. POS documents (sales, returns, exchanges)

A **single document type** covers sales, returns and exchanges:
- lines with **positive** quantity are sold
- lines with **negative** quantity are returned
- `kind` is derived: all positive → `sale`, all negative → `return`, mixed → `exchange`.

This keeps the one-screen exchange (D-006) to one document, one number, one receipt and one cash movement.

**Built in W1-07 (migration 0008):** `sales_documents`, `sales_lines`, `sales_payments` and `overrides` as below, filled by push (sync spec §6.2). Also on the document: the signed `payload` (jsonb) exactly as the device sent it, its `payload_hash`, the `signature`, and `exception_count`; on each line its `bill_share` of the bill discount; on each payment its `line_no` (the order on the bill). `id` is the device-made UUIDv7 (rule 7); `(device_id, seq)` is unique, the number is only indexed (one that doesn't follow from them is accepted and flagged). The app role never updates or deletes lines, payments or overrides (rule 3). The void fields came with W1-12 and the return fields with W1-13 (below). Lines get their `tax_code_id` on push; **a line's cost is on its stock movement**, not on the line (W1-08, D-095): finalized lines are never updated.

**Built in W1-12 (migration 0013):** on `sales_documents` the void fields (`void_document_id`, `void_reason_code`, `voided_at`, `voided_by_user_id`, `void_approved_by_user_id`, set once by the void, audited; `status = 'voided'` exactly when `void_document_id` is set) and the reissue's `reissue_of_id`, `reissue_of_number` (from its document, set at push; no foreign key, the voided bill may arrive later). **`sales_voids`** keeps each device's voids (family `V`): `id` (the device's UUIDv7), `branch_id, device_id, number, seq, sale_document_id` (null until the bill arrives, linked by `sale_number`), `voided_by_user_id, approved_by_user_id, reason_code, note, handover_seen, at_device, business_date, received_at, duplicate_of_id` (a second void of the bill: kept, never posted), the signed `payload, payload_hash, signature, client_version, exception_count`. One void per bill. Each void's approval is also an `overrides` row of kind `void` on the bill. **W1-23 (migration 0022, D-111):** `sales_voids.payment_checks` (SaleVoidV2: what the counter knew of each payment part, `[{ method, amount, known: checked|asked, answer: arrived|not_arrived }]`; null for a V1 void); on `sales_documents`, `void_number` (the void's number, for the desk's queue) and `cash_given_back_number` (the `void_cash` movement that gave back the cash the desk took for it).

**Built in W2-39 (migration 0033, D-149):** Labour Charges. `sales_labour_lines` (`document_id`, `line_no` numbered after the item lines, `fitter_party_id` as the device sent it, no foreign key, `amount` + charged / − refunded, `original_labour_line_id` for a refund), synced and audited; `sales_documents.labour_total` (in the total); `tenants.labour_approval_limit` (paisa, default Rs 10,000, 0 = never; sent to counters on the shop row); cash movement kind `fitter_payment` (its `party_id` the fitter); override kinds `labour_over_limit` (its labour line in `values.labourLineNo`) and `labour_refund`; exception kinds `unknown_fitter`, `labour_over_limit`, `fitter_overpaid` (recorded only, never in a push result).

**Built in W1-13 (migration 0014, D-100):** on `sales_documents` `return_of_id`, `return_of_number` (the original bill, from the document, set once at push; no foreign key, it may be missing), `no_receipt`, `no_receipt_ref` (an old bill's number the customer or manager gave); on `sales_lines`, for a returned line (`qty` below 0), `original_line_id` (the line it returns, only when that is the same item and a sold line), `return_reason_code`, `return_condition`, `return_note`, and `location_id` = the branch's DAMAGED location when defective. A return arrives as `SaleDocumentV2` (sync spec §6.1). **No legacy bills** (owner answer 4 to W1-13): `legacy_sales`, `legacy_sale_lines`, `legacy_sale_id` and `legacy_line_id` are not built; a part bought before go-live is a return without a receipt.

**sales_documents**
| Field | Notes |
|---|---|
| `branch_id, device_id, number, seq` | `number` e.g. `C03-S000412` |
| `kind` | sale / return / exchange |
| `status` | finalized / voided |
| `business_date, created_at_device, received_at` | |
| `salesperson_user_id` | from PIN unlock |
| `customer_party_id` (nullable), `walkin_phone` | |
| `note` (nullable, W2-75, migration 0041) | what prints under the lines, 1 to 200 characters, from the document or a correction; none = null. Not `correct_note`, which says why a bill was corrected (*Details* in the back office) and never prints |
| `price_tier_id` | tier applied |
| `subtotal, line_discount_total, bill_discount, rounding, tax_total, total` | `total` may be negative (net refund) |
| `cash_due` | positive = cash to collect at the desk, negative = cash to pay out |
| `handover_status` | not_applicable / pending / received / paid_out |
| `reissue_of_id` | for void & reissue: points to the voided document |
| `void_reason_code, voided_at, voided_by_user_id, void_approved_by_user_id` | |
| `no_receipt` bool, `no_receipt_ref`, `return_of_id`, `return_of_number` | for returns: without a receipt, or of an original bill (W1-13) |
| `signature, client_version, exception_count` | |

**sales_lines**
| Field | Notes |
|---|---|
| `document_id, line_no, item_id` | |
| `qty` | + sold / − returned |
| `list_price, unit_price, line_discount, line_total` | list = tier price at the time of sale; unit_price = what was paid for a piece; line_discount = the list amount less the amount; line_total = qty × unit_price − bill_share |
| `rate` | the price before the discount typed on the line (W2-79, D-188, migration 0044), only where it says more than `list_price` does: a lower price without a discount, or a discount off a changed price. Null on every other line and every line from before. What a line shows is `shownLine` in `packages/domain` |
| `floor_price_at_sale` | snapshot used for validation |
| `tax_code_id, tax_amount` | 0 for now |
| `original_line_id` | for returned lines (W1-13) |
| `return_reason_code, return_condition (resellable|defective), return_note` | for returned lines |
| `location_id` | SHOP for sales; SHOP or DAMAGED for returns, by condition |
| `override_id` | if a below-list/floor price was approved |
| (cost) | on the line's stock movement (`stock_movements.source_line_id`): the average for a sale; for a return, the original line's cost (W1-13) |

**sales_payments:** `document_id, method_id, amount (negative for refunds), cash_received (cash; optional, entered by the salesman; null = exact amount), change_due (cash; printed on the bill), reference`

**payment_methods:** `code (cash|bank_transfer|raast|jazzcash|easypaisa|card|on_account), name, bank_account_id, requires_reference, is_cash, is_active, sort` (ACC-08, D-083)
- `is_active`: offered at the counters. Switched on the back office's *Payment methods* page (W2-69, D-177); cash and on-account always on.
- Cash and on-account have no bank account: the posting engine routes them by role (`CASH_IN_TRANSIT` / `CASH_DRAWER`, `AR_CONTROL`). Every other method posts to its bank account's GL account.
- **`requires_reference`** is off for every method since W2-78 (migration 0043, D-187): a payment's reference is optional. Where it is on, the counter, the cash desk and the server ask for the reference.
- A non-cash method without a bank account can't be posted yet; the tenant setup reports it ("needs attention"). Delux: Raast and bank transfer, until the owner picks the bank.

**overrides:** `document_id, line_id (nullable), kind (below_list|below_floor|credit_limit|offline_cap|no_receipt_return|return_permission|return_outside_policy|void|reprint|refund_transfer|labour_over_limit|labour_refund|item_found_return), requested_by_user_id, approved_by_user_id, reason_code, note, values jsonb, at_device`. `item_found_return` (W2-77, migration 0042, D-186): a return whose bill was found by an item on it

**held_bill_steps** (W2-71, migration 0040, D-180): what happened to a held bill, one row per step, append-only: `id` (the document's own), `arrival` (the order they came in), `held_bill_id`, `kind (held|recalled|put_back|pick_list|billed|deleted)`, `device_id, number, seq` (family `P`), `user_id, approved_by_user_id`, `opening_id` (one recall), `base_id` (the hold it was opened from), `takes_over_id`, `allowed` (false: a delete by someone who may not), `reason_code, note`, `sale_document_id, sale_number` (no foreign key: the sale may arrive later), `at_device, business_date, received_at, payload, payload_hash, signature, client_version`. A step the server made has no number and no payload: an opening it agreed to, and a delete in the back office (no device either).

**held_bills** (W2-71, migration 0040): what a held bill's steps say now, written only from them (`heldState`) and pulled by every counter (sync spec §3): `status (held|open|billed|deleted)`; the first hold (`held_at, held_by_user_id, held_device_id, held_device_code, held_total`): the sale counts for that person; the hold it has now (`content_step_id, content_device_id, content_device_code, label, customer_party_id, walkin_phone, line_count, total, bill`; `bill` is null once it is over); `pick_list_at`; who has it open (`opening_id, open_device_id, open_device_code, open_by_user_id, opened_at`); what came off (`taken_off_count, taken_off_value`); the sale (`sale_document_id, sale_number, billed_at, billed_by_user_id, billed_device_code, billed_total`); the delete (`delete_at, delete_by_user_id, delete_device_code, delete_reason, delete_note`). No stock and no money moves for either table.

---

## 6. Cash management

**cash_sessions:** `branch_id, device_id, number, cashier_user_id, opened_at, opening_float, closed_at, expected_cash†, counted_cash, variance, denominations jsonb ({"5000":3,"1000":12,…}), variance_reason_code, acknowledged_by_user_id, status (open|closed)`
- **Built in W1-10 (migration 0011):** `id` (the open document's id), `branch_id, device_id, number, cashier_user_id, opened_at, business_date, opening_float, closed_at, closed_by_user_id, close_document_id, close_number, expected_cash` (the desk's figure at close), `status`, and the open and close documents as signed (`payload, signature, close_payload, close_signature`, `client_version`). **Built in W1-11 (migration 0012):** `float_expected` (what stayed at the desk's last close, from the open), `counted_cash, denominations, variance, variance_reason_code, variance_note, left_in_drawer` (from the close, `CashSessionV2`), `acknowledged_by_user_id, acknowledged_at` (from the close, or set later from the back office, audited), `exception_count`. `variance = counted_cash − expected_cash`.

**cash_handovers:** `session_id, sales_document_id, bill_number, kind (in|payout), amount (cash due or refund; the posted figure), received_amount (cash actually handed over, as confirmed by the cashier), change_given, corrected_from (the salesman's cash received, if the cashier changed it), method (queue|scan|auto), cashier_user_id, device_id, at_device`
- This is a POS document created by the cash desk (own outbox and series). The sale document itself is never modified.
- Unique `(tenant_id, bill_number, kind)`, so a second confirmation of the same bill (queue + scan, or a re-scan) is reported as a duplicate. The key is the bill number rather than the document ID, so it works for offline scans too.
- An offline scan of a bill that hasn't synced yet is stored with `bill_number` and `amount` from the code. `sales_document_id` is linked when the sale arrives.
- **Built in W1-10 (migration 0011):** also `id` (the desk's UUIDv7), `branch_id, number, seq, business_date, received_at, duplicate_of_id`, the signed `payload, payload_hash, signature`, `client_version, exception_count`. `session_id` has no foreign key (a handover is never refused for it, rule 7). The unique index is partial: `WHERE duplicate_of_id IS NULL`; a duplicate is kept and never posted. Only the link (`sales_document_id`) ever changes. `sales_documents` gains `cash_received` and `change_due` (the cash payment's, for the queue).
- A sale created on the cash desk device itself gets an automatic `in` handover (`method = auto`). With `cash_handover_mode = off`, the server creates an automatic handover for **every** cash bill and refund on acceptance.

**payments** (party money movements): `number, direction (in = customer collection | out = supplier payment), party_id, method_id, amount, reference, business_date, session_id (if at the cash desk), bank_account_id (if via bank), device_id, created_by_user_id`
- **Built in W1-11 (migration 0012)** for the desk's collections (family `R`): `id` (the desk's UUIDv7), `branch_id, device_id, number, seq, direction ('in'), party_id, method_id, amount, reference, note, session_id, cashier_user_id, at_device, business_date, received_at`, the signed `payload, payload_hash, signature`, `client_version, exception_count`. Never changed once stored. No foreign key on the party (a collection is stored and fails to post until the customer exists, D-095). **A desk's supplier payment is a cash movement**, not a payment (D-098); the back office's bank receipts and payments join this table later (W1-16, W1-19).

**cash_movements** (non-party cash): `session_id, device_id, number, kind (expense|bank_deposit|float_in|float_out|other), amount, expense_category_id, bank_account_id, note, reference, user_id`
- **Built in W1-11 (migration 0012)** for the desk's family `M`: `kind (expense | supplier_payment | bank_deposit | to_safe | from_safe)` with exactly the one of `expense_category_id`, `party_id` (the supplier) and `bank_account_id` its kind needs (none for the safe), and the same identity, signed payload and audit columns as `payments`. Never changed once stored.
- **W1-23 (migration 0022, D-111):** kind `void_cash`, cash taken for a voided bill given back: `bill_number` and `approved_by_user_id` (a `pos.void` holder, never the session's cashier) on it and only on it, and `duplicate_of_id` (a second give-back of a bill: kept, never posted).

**expense_categories:** `code, name, gl_account_id (a postable expense account), is_active`

**bank_accounts:** `code, name, kind (bank|wallet|card_clearing), gl_account_id (its own asset account under 1100 Cash and bank), is_active`. Made by the tenant setup, or on the back office's *Bank accounts* page (W2-23, D-131, `acc.chart.edit`) together with its account, in one transaction (code from the name, the next free account code under 1100). Renaming renames its account; stopping stops both, refused while a payment method uses it or it has a balance.
- Delux: Soneri (1150), HBL (1160), JazzCash (1170), Easypaisa (1171), card settlement clearing (1180).

**day_reconciliations**†: `branch_id, business_date, status (provisional|final), summary jsonb (missing handovers, variances, exceptions), computed_at`
- **Not stored (W1-11, D-098):** the day reconciliation is computed on request from the documents (`reconcileDay`), so it never goes stale when a counter syncs late.

---

## 7. Inventory

**Built in W1-08 (migration 0009):** the ledgers below, written only by `packages/posting` ([accounting spec](modules/accounting/spec.md)). Every row has the `posting_seq` of its posting.

**stock_movements**† (append-only ledger): `item_id, location_id, qty_delta, unit_cost, value_delta, avg_cost_after, source_type, source_id, source_line_id, business_date (the entry date), posted_at`. A movement moves a quantity, except a **cost correction** (D-124): `qty_delta` 0, `unit_cost` 0 and a value, for stock sold before it arrived (posting rules §5.1).

**stock_balances**†: `item_id, location_id, qty`. PK `(tenant_id, item_id, location_id)`. Synced to devices.

**Built in W1-18 (migration 0018, D-107):** transfers and adjustments, drafts until posted, then never changed (rule 3). Numbers `TR000001` / `AD000001` from `document_counters` when posted.

**locations:** kind `transit` added: one **In transit** location per branch, never sellable, where sent stock waits until it is received.

**transfer_routes:** `from_location_id, to_location_id, needs_receiving`. A route with no row moves at once. Owner's setting.

**stock_transfers** + **stock_transfer_lines:** `number, branch_id, from_location_id, to_location_id, business_date, note, status (draft|posted|in_transit|received), posted_at, posted_by_user_id, receipt_id (the receiving's posting source), received_on, received_at, received_by_user_id` / `line_no, item_id, qty, received_qty`

**stock_adjustments** + **stock_adjustment_lines:** `number, branch_id, location_id, business_date, reason_code (found|lost|damaged|theft|count_correction|write_off|other), note, stock_transfer_id (a shortfall on arrival), status (draft|awaiting_approval|posted), loss_value, submitted_*, approved_*, rejected_*, rejection_note, posted_at, posted_by_user_id` / `line_no, item_id, qty (+ found, − gone)`

**stock_counts:** `number, scope jsonb (category/bin/supplier/items), location_id, status (open|counting|review|posted|cancelled), started_at, posted_at, approved_by_user_id`

**stock_count_lines:** `count_id, item_id, counted_qty, counted_at, counted_by_user_id, system_qty_at_count†, variance†`
- `system_qty_at_count` = the balance at `counted_at`, so sales during the count do not distort the variance.

---

## 8. Purchasing

**purchase_orders:** `number, supplier_party_id, status (draft|sent|partially_received|received|closed|cancelled), expected_date, notes, shared_at, shared_via`

**purchase_order_lines:** `po_id, item_id, qty_ordered, qty_received†, expected_unit_cost`

**Built in W1-16 (migration 0017, D-105):** `goods_receipts`, `goods_receipt_lines`, `purchase_returns`, `purchase_return_lines`, `supplier_payments` and `document_counters` as below. Receipts and returns are drafts (no number, `row_version` counted by each save) until posted (`status`, `posted_at`, then never changed: a trigger); posting writes each receipt line's exact `value`. `business_date` is the day received, returned or paid. Not synced. Purchase orders, price suggestions and reorder suggestions wait for Wave 2.

**goods_receipts:** `number (GR000001, at posting), branch_id, supplier_party_id, supplier_bill_no, supplier_bill_date, business_date, location_id, paid_from_bank_account_id (null = on account; the drawer's cash is paid at the desk), paid_from_safe (W2-51, D-160: paid from the safe; never with a bank), bill_discount, bill_total (as printed), total and due_date (at posting), notes, status, posted_at, exception_count, row_version` (the PO link waits for PUR-04)

**goods_receipt_lines:** `receipt_id, line_no, item_id, qty, unit_cost, line_discount, value` (the net value after the bill discount, exact; the net unit cost is value ÷ qty, shown only)

**purchase_returns** + lines: `number (PR…), supplier_party_id, goods_receipt_id (nullable), location_id, business_date, reason_code, note, total, status` / `line_no, item_id, receipt_line_id (nullable), qty, unit_cost`

**supplier_payments** (by bank or from the safe): `number (SP…), supplier_party_id, bank_account_id (null = the safe, W2-51, D-160), amount, business_date, reference`

**document_counters:** `family (GR|PR|SP), last_no` per tenant

**price_suggestions:** `goods_receipt_id, item_id, target (tier_id|'floor'), current_value, suggested_value, approved_value, status (pending|approved|rejected), decided_by_user_id`

**reorder_suggestions**† (rebuilt daily by the worker): `item_id, supplier_id, on_hand_shop, on_hand_godown, open_po_qty, sold_30d, sold_90d, min_qty, max_qty, suggested_qty, last_cost`

---

## 9. Accounting

**accounts:** `code, name, type (asset|liability|equity|income|expense), parent_id, is_postable, system_role (nullable, unique per tenant), is_active, legacy_code`

System roles: `CASH_DRAWER, CASH_IN_TRANSIT, AR_CONTROL, AP_CONTROL, INVENTORY, COGS, SALES, SALES_RETURNS, SALES_DISCOUNT, ROUNDING, CASH_SHORT_OVER, INVENTORY_ADJUSTMENT, PURCHASE_PRICE_VARIANCE, OPENING_BALANCE_EQUITY, RETAINED_EARNINGS, TAX_PAYABLE, TAX_RECOVERABLE` (the tax roles are unused in the MVP), `SUSPENSE` (W1-08), `CASH_SAFE` (1130 *Cash in safe*, W1-11, migration 0012 sets it on every tenant's 1130). Bank, wallet and card accounts are mapped through `bank_accounts` and `payment_methods`.
- A new tenant's chart comes from the retail template (`packages/db/templates/retail-coa.json`, posting rules §2) plus one account per bank account (D-083).
- `validateChartOfAccounts` (`packages/domain`) checks it before anything is written: every required role exactly once, on a postable account; children share their parent's type; parents aren't postable; codes unique. Only postable accounts carry a role (a CHECK in the database too).

**fiscal_years / periods:** `start_date, end_date, status (open|closed)`. Generated from `tenants.fiscal_year_start_month`. `tenants.lock_date` blocks postings on or before that date.

**journal_entries:** `number, entry_date, source_type, source_id, memo, reversal_of_id, posted_at, created_by_user_id`

**journal_lines:** `entry_id, account_id, party_id (sub-ledger), branch_id, debit, credit, memo`
- `CHECK (debit >= 0 AND credit >= 0 AND (debit = 0 OR credit = 0))`.
- A deferred constraint trigger asserts that the sum of debits equals the sum of credits per entry.

Journal vouchers written by the accountant are stored as `journal_entries` with `source_type = 'manual'`.
- **As built (W1-19, migration 0019, D-108):** vouchers are documents, `journal_vouchers` (`number` JV… at posting, `business_date`, `narration`, `status` draft|posted, `reverses_type` + `reverses_id` for a reversal, unique, `row_version`) and `journal_voucher_lines` (`line_no, account_id, party_id, debit, credit, memo`), posted as `source_type = 'journal_voucher'`. Beside them: `customer_receipts` (`CR…`: customer, bank account (null = into the safe, W2-51, D-160), amount, date, reference, note), `expenses` (`EX…`: category, `paid_from_bank_account_id`, null = the safe) and `fund_transfers` (`FT…`: from and to bank accounts, null = the safe; `charges` with `charges_category_id`), each posted when saved and never changed (a trigger). Not synced.
- **Periods are computed, not stored** (owner answer 5 to W1-19): fiscal years and months come from `tenants.fiscal_year_start_month` (`fiscalYearOf`), and a month is locked when it ends on or before `tenants.lock_date`. Moving the lock date writes `period.lock` or `period.reopen` to the audit log with the reason; the first lock sets `fiscal_year_locked`.

**Built in W1-08 (migration 0009):** `journal_entries` (with `posting_seq`; `number` J000001… per tenant) and `journal_lines` (with `line_no`); system role `SUSPENSE` (1190 *Posting suspense*, D-095), plus:

- **postings**: the order of record, append-only: `seq, source_type, source_id (unique), entry_date, posted_at, context` (the accounts by role and method, the lock date and the customer's terms the posting used). A rebuild replays in this order with these settings.
- **posting_state**: one row per tenant, `last_seq, last_journal_no`, locked by every posting so a tenant's postings run one at a time.
- The app role may add to `postings`, `journal_entries`, `journal_lines`, `stock_movements` and `party_ledger_entries`, never update or delete them; `stock_balances`, `party_balances` and `item_costs` are kept in place by the engine.

---

## 10. Sync and control

**sync_inbox:** `tenant_id, document_id (PK together), device_id, family, seq, status (accepted|rejected), result jsonb, payload_hash, received_at, attempts`. A `duplicate` is an answer, not a stored state; a rejected row is checked again when the document comes back (sync spec §6.2).

**exceptions:** `kind (below_floor_no_override|discount_over_limit|document_inconsistent|credit_limit_exceeded|offline_cap_exceeded|negative_stock|missing_handover|handover_amount_mismatch|cash_received_for_void|seq_gap|clock_skew|revoked_device_doc|bad_signature|no_cost|posting_failed|posted_after_lock|duplicate_handover|handover_not_permitted|cash_not_permitted|float_mismatch|void_not_permitted|duplicate_void|return_over_quantity|return_original_invalid|return_price_mismatch|return_not_permitted), severity (low|medium|high), document_type, document_id, device_id, user_id, business_date, details jsonb, status (open|reviewed|dismissed), reviewed_by_user_id, reviewed_at`. Clock skew is unique per device and business date; `posting_failed` is one per document (W1-08). **W1-20 (migration 0021, D-110):** `review_note` (up to 500 characters) with the review; a review changes only `status`, `review_note`, `reviewed_by_user_id` and `reviewed_at`, audited (`exception.reviewed`, `exception.dismissed`, `exception.reopened`). **W2-54 fix (migration 0037, D-165):** `kind` takes `refund_paid_for_void`, and from W2-71 `held_delete_not_permitted` and `held_billed_twice` (migration 0040 lists every kind).

**device_diagnostics** (W1-20, migration 0021, D-110): `device_id, sent_by_user_id, at_device, received_at, health jsonb, events jsonb (array of { at, kind, detail }), event_count`. What a manager sends from a counter with *Send diagnostics*, scrubbed of personal data on the counter; kept 30 days (the worker's `diagnostics-prune`). Not synced; each upload writes a `diagnostics.sent` audit row.

**Built in W1-07** with the two above (migration 0008, sync spec §6.2–§8):

- **device_series:** `tenant_id, device_id, family (PK together), through, max_seq`: every seq from 1 to `through` has arrived.
- **sequence_gaps:** `device_id, family, from_seq, to_seq, opened_at, resolved_at`.
- **device_status:** one row per device: `last_seen_at, last_push_at, last_pull_at, client_version, schema_version, outbox_count, oldest_unsynced_at, quarantined_count, storage_persisted, storage_usage, storage_quota, clock_skew_ms` (PLT-09).
- **tenants** gains `offline_warning_hours` (8) and `offline_strong_warning_hours` (48), pulled with the tenant (SYN-06); **devices** gains `last_revoked_at, reenabled_at, reenabled_by_user_id` (Re-enable keeps the revocation, sync spec §1).
- Every pulled table has `sync_notify` statement triggers sending its tenant on the `erp_sync` channel (the SSE nudge, sync spec §8).

---

## 11. Core relationships

```mermaid
erDiagram
  TENANT ||--o{ BRANCH : has
  BRANCH ||--o{ LOCATION : has
  BRANCH ||--o{ DEVICE : has
  TENANT ||--o{ USER : has
  USER }o--o{ ROLE : "user_roles"
  ITEM ||--o{ ITEM_IDENTIFIER : has
  ITEM ||--o{ ITEM_COMPATIBILITY : has
  ITEM ||--o{ ITEM_PRICE : "per tier"
  PARTY ||--o| CUSTOMER_ACCOUNT : "may be"
  PARTY ||--o| SUPPLIER_ACCOUNT : "may be"
  DEVICE ||--o{ SALES_DOCUMENT : issues
  SALES_DOCUMENT ||--|{ SALES_LINE : has
  SALES_DOCUMENT ||--o{ SALES_PAYMENT : has
  SALES_DOCUMENT ||--o{ CASH_HANDOVER : "settled by"
  CASH_SESSION ||--o{ CASH_HANDOVER : records
  CASH_SESSION ||--o{ CASH_MOVEMENT : records
  CASH_SESSION ||--o{ PAYMENT : records
  SALES_LINE }o--o| SALES_LINE : "returns (original_line_id)"
  GOODS_RECEIPT ||--|{ GOODS_RECEIPT_LINE : has
  PURCHASE_ORDER ||--|{ PURCHASE_ORDER_LINE : has
  PURCHASE_ORDER_LINE ||--o{ GOODS_RECEIPT_LINE : "received by"
  SALES_DOCUMENT ||--o{ STOCK_MOVEMENT : posts
  GOODS_RECEIPT ||--o{ STOCK_MOVEMENT : posts
  SALES_DOCUMENT ||--o{ JOURNAL_ENTRY : posts
  JOURNAL_ENTRY ||--|{ JOURNAL_LINE : has
  ACCOUNT ||--o{ JOURNAL_LINE : on
  PARTY ||--o{ PARTY_LEDGER_ENTRY : has
```

---

## 12. POS local database (SQLite in the browser)

SQLite WASM in a dedicated worker, on OPFS (`opfs-sahpool`), changed only by numbered in-place migrations (`apps/pos/src/db/migrate.ts`, D-089). It mirrors a subset of the server tables: pulled tables keep only the columns their dataset lists (sync spec §3) plus `row_version` and `deleted_at`.

**Built in W1-02 (local schema 1):**

| Table | Purpose |
|---|---|
| `meta` | One row: local schema version, and this counter's device id, tenant, branch, code and kind |
| `sync_state` | Key/value: `pull_cursor` (the opaque multi-dataset cursor), `last_pull_at` |
| `local_series` | Next sequence per family. Incremented in the **same local transaction** that writes the document and outbox row. |
| `outbox` | `id, family, seq, payload json, signature, status (pending|sent|quarantined), attempts, last_error, created_at`; unique `(family, seq)`. While it has rows, a rebuild from the server is refused (rule 9). |
| `local_documents` | Full copy of this device's documents for 30 days (reprint, returns, re-push after a server restore) |
| `users`, `roles`, `user_roles` | Pulled for offline unlock: users carry `pin_verifier` and `pin_must_change`, never `password_hash` |
| `tenant`, `branch` | Pulled settings as JSON (`data`): name, closing time, time zone… |
| `pin_state` | Wrong PINs and the lock per person on this counter (survives reloads) |
| `diagnostic_log` | The last 5,000 events (architecture §11.3) |

**Built in W1-03 (local schema 2):** the catalog, with exactly the columns its datasets send (sync spec §3, `CATALOG_COLUMNS` in `@erp/contracts`): `price_tiers`, `units`, `categories`, `brands`, `origins`, `vehicle_makes`, `items`, `item_identifiers`, `item_compatibility`, `item_prices`. Money as whole minor units (`INTEGER`), flags as 0/1, JSON as text. Removed rows are deleted, not kept as tombstones. `sync_state.pull_complete_at` marks the last complete pull (the first catalog load has finished). The search index is built from these tables in memory (POS spec §9).

**Built in W1-04 (local schema 3):** `pin_events`: `id` (UUIDv7, made on the counter), `kind` (`locked` | `unlocked`), `user_id`, `by_user_id` (the manager who unlocked; empty for a lock), `at`, `pushed_at`. Locks and manager unlocks on this counter, kept until push reports them to the server's audit log (W1-07; platform spec §4). A pull that brings a new `pin_verifier` for a person deletes their `pin_state` row (POS spec §5).

**Built in W1-05 (local schema 4):** `open_bills`: `user_id` (primary key), `bill` (JSON: `{ version, bill, items }`, the domain bill and what each line shows), `updated_at`. The bill each person is building on this counter, saved after every change so a lock or a reload never loses it (POS spec §10). Never pushed; a stored bill this version can't read is set aside in `diagnostic_log`. W1-06 removes it in the finalize transaction.

**Built in W1-06 (local schema 5):** `payment_methods`, `print_profiles` and `device` (this counter's own row), with exactly the pulled columns (sync spec §3, `CHECKOUT_COLUMNS` in `@erp/contracts`); `reprints`: `id` (UUIDv7), `document_id`, `number`, `user_id`, `at`, `pushed_at`, kept until push reports them to the audit log as `bill.reprinted` (W1-07); an index on `local_documents.created_at` for the reprint list. Finalizing writes `local_series`, `local_documents` and `outbox` and deletes the person's `open_bills` row in **one transaction** (POS spec §12); the outbox row's `signature` is added right after the commit.

**Built in W1-07 (local schema 6):** `local_documents.signature`, copied from the outbox row when the server acks it, so a document can be pushed again after a server restore; an index on `local_documents (family, seq)` for the re-queue. `sync_state` keys `pushed_through:<family>`, `last_push_at`, `last_contact_at` (the last successful push or pull) and `server_clock_offset_ms`. An acked row leaves the outbox; a refused one stays `quarantined` with its error (sync spec §6.2, POS spec §14). Documents older than 30 days are pruned at start-up, never one still in the outbox (rule 9).

**Built in W1-09 (local schema 7):** `customers`, `customer_accounts` and `customer_balances` (keyed by `party_id`), with exactly the pulled columns (sync spec §3, `CUSTOMER_COLUMNS` in `@erp/contracts`); `local_documents.accepted_at`, set when push acks a bill. `sync_state.complete_pull_started_at` is when the last complete pull began: a bill on account counts as unsynced credit while it is in the outbox, or was accepted after that time (POS spec §15). `open_bills.bill` gains `customer` (`id`, `code`, `name`) and `walkinPhone`; a bill saved before reads as a walk-in.

**Built in W1-10 (local schema 8):** `cash_queue` with exactly the pulled columns (`CASH_DESK_COLUMNS`), pulled on a cash desk only; `cash_sessions` (`id, number, cashier_user_id, opened_at, opening_float, closed_at, closed_by_user_id, status`), this desk's sessions; handovers (`H`) and session documents (`Z`) in `local_documents` and the outbox like bills, with an index on the handover's bill number. A counter has the tables and leaves them empty (cash desk spec).

**Built in W1-11 (local schema 9):** `suppliers`, `supplier_balances` (keyed by `party_id`), `expense_categories` and `bank_accounts` with exactly the pulled columns (`CASH_DESK_COLUMNS`), pulled on a cash desk only; `cash_sessions` gains `counted_cash`, `variance`, `left_in_drawer`; collections (`R`) and cash movements (`M`) in `local_documents` and the outbox like handovers, with an index on the session id of `H`, `R` and `M` for the expected cash.

**Built in W1-12 (local schema 10):** `held_bills`: `id` (UUIDv7), `user_id`, `held_at`, `business_date` (of `held_at`, with the 04:00 cutoff), `label` (optional, 40 characters), `bill` (the person's `open_bills.bill` as it was). Holding moves the open bill here and recalling moves it back, each in one transaction; recalling over a bill with lines holds that one first (the swap). Each person sees only their own; a held bill is deleted once its business day is over, the count written to `diagnostic_log`. Never pushed (POS spec §17); **replaced in W2-71, below**. An index on the void's sale id for family `V` in `local_documents`.

**Built in W1-13 (local schema 11):** `bills`, `bill_lines`, `bill_payments`, the branch's last 90 days with exactly the pulled columns (`RETURN_COLUMNS`, sync spec §3; quantities as whole thousandths), pruned past 90 days at start-up; an index on a return's original bill in `local_documents`. An open or held bill may carry `bill.returns` (POS spec §19).

**Built in W2-71 (local schema 21, D-180):** `held_bills` is now the pulled dataset, with exactly the columns of `HELD_COLUMNS` (sync spec §3), `row_version` and `deleted_at`; the steps this counter made (family `P`) are in `local_documents` and the outbox, and are laid over the pulled rows until the server has them, so a hold or a delete is seen at once and offline. The table of schema 10 stays as `held_bills_before`: at the first start each of its bills gets a `held` step with its own id, time and holder, and leaves it; one that can't be read stays there. `open_bills.bill` gains `held` (which held bill it is, and which recall opened it), which never leaves the counter. Rows that are over are pruned with the documents.

The device's signing key is not in SQLite: it is a non-extractable `CryptoKey` in IndexedDB (`erp-pos-keys`), and the device token is kept only in memory.

**Planned (later tasks):**

| Table | Purpose |
|---|---|
| `pending_overlays` | Derived: local unsynced effects on stock and customer balances, overlaid on the server snapshots |
| Stock snapshots | Stock balances per item and location (W1-08) |

**Write order when a bill is finalized** (one SQLite transaction):
1. allocate the sequence number
2. insert the document into `local_documents`
3. insert the `outbox` row
4. delete the person's `open_bills` row (W1-06)
5. update the overlays (from W1-08)
6. commit

**Then** print. If printing fails, the bill still exists and can be reprinted.
