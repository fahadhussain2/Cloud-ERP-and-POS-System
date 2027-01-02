# Decision Log

Decisions from the requirements interview on 2026-10-12, plus technical defaults proposed by the architect.

**Status values:**
- **Accepted**: the owner decided.
- **Accepted (against recommendation)**: the owner chose differently from the recommendation. The risk is recorded.
- **Proposed**: an architect default awaiting owner confirmation.

To change a decision, add a new entry that supersedes it. Never edit history.

---

## Checkout and POS

### D-001 Checkout model: salesman finalizes, single cash desk
- **Decision:** Any salesman finalizes and prints the bill at their own counter and collects payment. Cash is walked to the single cash desk, and change goes back to the customer through the salesman. The cash desk device also sells.
- **Alternatives:** order at the counter and pay at the cash desk; a drawer on every counter; hybrid by payment type.
- **Why:** This matches how the shop actually works today (legacy data plus the owner's description).
- **Status:** Accepted

### D-002 Printed bills are immutable: void and reissue, never edit
- **Decision:** A finalized bill cannot be edited. Mistakes caught before the cash handover and within the same business day are voided (PIN + reason), with an optional linked reissue. After that, use a return or exchange.
- **Alternatives:** editing with an audit log; editing the same day only.
- **Why:** 41% of legacy bills were edited, often days later by a shared account. Immutable documents are also what make offline sync conflict-free and keep the accounting stable.
- **Status:** Accepted

### D-003 Cash handover by signed QR, plus a live queue when online
- **Decision:** Every receipt carries a signed QR code. The cashier scans it to record the cash handover, which works offline. When online, the cash desk also shows a live queue of bills awaiting handover. The day close flags bills whose cash never arrived.
- **Alternatives:** live queue only (needs a LAN server); no tracking.
- **Status:** Accepted. **Partly superseded by D-047** (2026-10-14): the live queue is now the primary path, and scanning is the shortcut and offline fallback.

### D-004 Pricing: tiers + floor + PIN override
- **Decision:** Price tiers (Retail / Mechanic / Wholesale). Salesmen can bargain down to their role limit and the floor price. Going below that needs a manager PIN. Every override is logged.
- **Alternatives:** one price with a role discount cap; free override with reporting only.
- **Why:** 33% of legacy lines were sold away from list price.
- **Status:** Accepted

### D-005 Returns are linked by default; no-receipt returns need a PIN
- **Decision:** Returns reference the original bill (QR, number, phone, date), including legacy bills from the last 90 days. Refunds are at the price paid. A no-receipt return needs a manager PIN and is refunded at the lowest 90-day selling price. Every return records a reason and a condition.
- **Status:** Accepted

### D-006 One-screen exchange: a single document with signed quantities
- **Decision:** Sales, returns and exchanges share one document type. Positive lines are sold, negative lines are returned, and only the net amount is settled.
- **Why:** Wrong-fit swaps and returned "options" are the most common cases. This gives one receipt and one cash movement.
- **Status:** Accepted (the screen); the single-document modelling is **Proposed**

### D-007 Refunds follow the payment method
- **Decision:** Cash refunds are paid out at the cash desk by QR (the reverse of the handover). Account customers get an account credit. Bank and wallet payers get a cash payout or a transfer, as the manager decides.
- **Status:** Accepted. **Partly superseded by D-047** (2026-10-14): cash refund payouts use the live queue or a scan.

### D-008 Warranty and supplier claims are deferred
- **Decision:** No claims workflow in the MVP. Returns still record the condition, and defective items go to a non-sellable DAMAGED location.
- **Status:** Accepted

### D-009 Offline architecture: each counter has its own local DB and syncs to the cloud
- **Decision:** Each counter is autonomous with a local database and outbox. There is no server in the shop. Every device has its own number series.
- **Alternatives:** a local store server plus cloud; a local server as primary.
- **Why:** Outages can last a full day or more. There is nothing to install on site, which is also better for SaaS.
- **Status:** Accepted

### D-010 POS delivered as a browser PWA
- **Decision:** Chromium PWA (not a desktop wrapper), with **mandatory guardrails**: persistent storage required to sell, SQLite on OPFS, browser policies against data clearing, kiosk printing, a visible unsynced count, and in-place local schema migrations.
- **Recommendation was:** a desktop-wrapped app, for durable storage and native printing.
- **Risk:** browser storage loss or eviction; printing only to the default printer.
- **Mitigation:** the guardrails above, plus a wrapper-ready codebase.
- **Status:** Accepted (against recommendation)

### D-011 Server accepts completed sales, then flags
- **Decision:** The server rejects only malformed, unauthenticated or badly signed documents. Rule violations are accepted and raised as exceptions.
- **Why:** A sale that happened offline is a fact; rejecting it would only lose data.
- **Status:** Proposed

### D-012 Payment methods and split tender
- **Decision:** Cash, bank transfer / Raast, JazzCash, Easypaisa, card, and on-account. Split tender is supported. Non-cash lines need a reference.
- **Status:** Accepted

### D-013 Credit control
- **Decision:** A credit limit per customer, checked against the synced balance plus local unsynced sales. While offline, an extra per-customer daily cap applies. Over the limit needs a manager PIN. Only allowed roles can sell on credit.
- **Status:** Accepted

## Catalog and inventory

### D-014 Light catalog structure
- **Decision:** Keep familiar names. Add multiple identifiers (barcode / OEM / alternate), brand, origin, variant, spec, bin location and optional vehicle tags (make / model / years). No full fitment database.
- **Status:** Accepted

### D-015 Locations: Shop, Godown and Damaged; sales come from Shop
- **Decision:** Sales always deduct from Shop. Moves are explicit transfers. Negative stock is allowed and raises alerts, including "transfer needed".
- **Status:** Accepted

### D-016 No unit-of-measure conversions in the MVP
- **Decision:** Items are bought and sold in the same unit.
- **Status:** Accepted

### D-017 Weighted average cost, valued in posting order
- **Decision:** One average per item per tenant. Outbound stock is valued at the average when posted, and inbound receipts re-average. Small differences from late-synced offline sales are accepted. A re-costing job is a Phase 2 option.
- **Status:** Accepted (method); the posting-order detail is **Proposed**

### D-018 Cycle counts on a phone, blind
- **Status:** Accepted

### D-019 Labels keep the legacy format, printed per goods receipt
- **Decision:** Code128 of the item code plus the supplier abbreviation of the delivering supplier. This preserves the per-unit supplier trace for future warranty claims.
- **Status:** Accepted; the barcode is **Code 39**, not Code128 (D-055, D-106). Built in W1-17.

## Purchasing

### D-020 Purchase flow: optional PO, then receive with bill
- **Decision:** PO (optional) → shared by WhatsApp text, PDF or print → pickup run sheet → goods receipt with the supplier bill (partial deliveries, back-orders) → labels. Includes a reorder suggestion list.
- **Status:** Accepted

### D-021 Repricing is suggested; the purchaser approves
- **Status:** Accepted

## Money and accounting

### D-022 Automated double-entry GL with perpetual inventory
- **Status:** Accepted

### D-023 No sales tax in the MVP; extension points built in
- **Decision:** Delux is FBR-registered but not required to report POS sales. Tax codes (0%) and tax lines exist from day 1. A fiscal adapter interface lets FBR POS or UAE e-invoicing be added per tenant later.
- **Status:** Accepted

### D-024 Cash desk as a cash-management station with a Cash-in-transit account
- **Decision:** Handovers, refunds, collections, expenses, supplier payments, bank deposits and a denomination close. Counter cash sales post to *Cash in transit*, which must be zero at the end of a fully synced day.
- **Status:** Accepted (scope); the account design is **Proposed**

### D-025 Customer collections happen at the cash desk, offline-capable
- **Status:** Accepted

### D-035 Fiscal year is configurable per tenant
- **Decision:** The start month is chosen at onboarding (Delux: January). It locks after the first period close.
- **Status:** Accepted

## Platform

### D-026 Identity: device enrollment + personal PIN; role templates + custom roles
- **Decision:** Devices are enrolled by a manager. Staff unlock a device with a personal PIN, and manager overrides use the manager's PIN. Role templates can be copied into custom roles with permissions and numeric limits. The shared `admin` account is retired.
- **Status:** Accepted

### D-027 TypeScript end-to-end, with a Node.js backend
- **Decision:** React PWA + back-office SPA, a Node.js API, PostgreSQL, and a shared `packages/domain` for every checkout rule.
- **Alternatives:** a FastAPI (Python) backend. Rejected because checkout rules would have to be written twice, risking rounding and logic drift during offline sync. A Python service can be added later for AI or analytics.
- **Status:** Accepted

### D-028 Multi-tenancy: shared database with row-level security
- **Status:** Accepted

### D-029 Hosting: the owner's Hetzner VPS in Singapore
- **Decision:** Accepted for the MVP and pilot, with conditions:
  - continuous WAL backups to a different provider
  - monthly restore drills
  - hardening
  - Docker portability
  - counters able to re-push 30 days of documents
- **Revisit:** before onboarding UAE tenants (UAE region or managed Postgres).
- **Status:** Accepted

### D-032 English UI, ready for translation and right-to-left
- **Status:** Accepted

### D-036 Money stored as integer minor units; IDs are UUIDv7
- **Status:** Proposed (foundational; very costly to change later)

## Migration and delivery

### D-030 Migration scope
- **Decision:** Masters, opening balances (stock, AR, AP, cash/bank) and the last 90 days of sale bills (read-only, for returns). Older history stays in the read-only legacy DB.
- **Status:** Accepted

### D-031 Cutover: shadow pilot, then a full switch
- **Decision:** Shadow pilot on 1–2 counters plus the cash desk from 1–18 Dec. Go/no-go on 18 Dec. Full switch on 1 Jan 2027. Legacy becomes read-only.
- **Status:** Accepted

### D-033 Full MVP scope by 1 Jan 2027
- **Decision:** The full scope must be live on 1 Jan 2027.
- **Recommendation was:** fix the date and flex the scope (POs, financial statements, cycle counts and the custom role editor follow in Jan–Mar).
- **Risk:** about 8 weeks of build for one developer.
- **Mitigation:** build order by criticality (Wave 1 then Wave 2), go/no-go gate on 18 Dec, rollback plan.
- **Status:** Accepted (against recommendation)

### D-034 Opening stock from legacy, corrected by Q1 cycle counts
- **Status:** Accepted

## Proposed technical defaults (confirm in review)

| ID | Proposal | Main alternative |
|---|---|---|
| D-037 | **Fastify** API framework | Hono |
| D-038 | **Drizzle** ORM / migrations | Kysely, Prisma (Prisma is awkward with RLS) |
| D-039 | **SQLite WASM** (`opfs-sahpool`) in a Web Worker + in-memory search index | IndexedDB (Dexie) + MiniSearch |
| D-040 | Postgres-backed job queue (pg-boss / graphile-worker) | Redis + BullMQ |
| D-041 | Caddy + WAL-G/pgBackRest to off-site object storage | Nginx + cron `pg_dump` (no point-in-time recovery; not recommended) |
| D-042 | Custom sync protocol: outbox push + `xid8`-safe change-feed pull + SSE nudge | PowerSync / ElectricSQL (extra moving parts) |
| D-043 | New CoA template with legacy codes searchable | Keep the legacy `10-01-0001` structure |
| D-044 | Returns valued back into stock at the original sale line's cost | Current average cost |
| D-045 | Receipt QR signed with per-device ECDSA P-256 keys; ≤ 15 lines embedded. **Partly superseded by D-048:** applies only to print profiles that use the signed QR. | Unsigned QR (forgeable) |
| D-046 | Business-day cutoff at 04:00 local (late sales count to the same day) | Midnight |

## Decisions added during review

### D-047 Shared LAN printer and queue-first cash handover (2026-10-14)
- **Context:** Delux counters have no printers of their own. All of them print to one network-attached A4 dot-matrix printer at the cash counter, and the salesman brings the cash there.
- **Decision:**
  - The salesman finalizes the bill and enters the **cash received** (optional; Enter = exact amount).
  - The bill prints silently over the LAN at the cash counter, showing the cash received and the change.
  - The cashier confirms the bill from a **live queue** (online, ≤ 5 s after finalize) by pressing Enter, and can correct the cash received. The correction is logged on the handover record; the bill never changes.
  - Scanning the bill's code is an optional shortcut, and **the** method when the internet is down. Printing over the LAN keeps working offline.
  - Cash refund payouts follow the same queue / scan flow (replaces "by QR" in D-007).
- **Consequences:**
  - The live queue moves from Wave 2 to **Wave 1** (CSH-02).
  - Bills are pushed immediately on finalize (SYN-02).
  - Handovers become their own POS document (`H` series).
- **Alternatives:**
  - **Scan every bill** (the original D-003 flow): rejected as more work for the cashier on normal days.
  - **In-shop LAN hub**, so the queue also works offline: rejected for the MVP. It costs about 2–3 weeks plus a new failure point. It's a candidate for Phase 2 if outages stay frequent after the 4G failover router.
- **Status:** Accepted

### D-048 Configurable print profiles; barcode for dot-matrix printers (2026-10-14)
- **Decision:**
  - **Print profiles** (paper: A4 / A5 / 80 mm / 58 mm; bill code: barcode or signed QR; copies: 1–2), with a tenant default and an override per device.
  - The bill code is a **barcode** (bill number + amount due) on dot-matrix profiles, and a **signed QR** on thermal or laser profiles.
  - **Delux:** A4 dot matrix, barcode, 1 copy.
- **Why:** other tenants will use thermal printers. Dot matrix can't print a dense QR reliably. An unsigned barcode is safe when bills print on the shop's own printer at the cash counter.
- **Trade-off:** with the barcode profile there's no offline copy of the bill lines at the cash desk. An offline return of another counter's unsynced bill uses the no-receipt PIN flow.
- **Open:**
  - Browser printing on dot matrix (graphics mode) must pass a speed and scannability test in Wave 1 week 1.
  - The fallback is a small local plain-text print helper.
- **Status:** Accepted

### D-049 Cash handover confirmation is a tenant setting (2026-10-15)
- **Decision:** `cash_handover_mode` = **Required** or **Off**. **Delux: Required.**
  - **Required:** every cash bill and refund is confirmed at the cash desk (Enter in the queue, or a scan when offline), as in D-047.
  - **Off:** the server creates an automatic handover for every cash bill and refund. There is no per-bill cashier action.
- **Why:** finalizing a bill records the sale; confirming records that the cash actually reached the drawer. Required gives per-bill and per-salesman accountability and flags bills where the customer walked away. Off suits shops that are happy with drawer-level reconciliation. Supporting both is cheap and useful for SaaS tenants.
- **Trade-off of Off:** a shortage is known only per cash session; walk-away bills aren't flagged; the drawer's expected cash is provisional until all counters sync.
- **Build:** Required in Wave 1 (Delux). Off mode in Wave 2 (CSH-09).
- **Status:** Accepted

### D-050 POS platform: Windows PCs in the MVP, Android tablets in a later phase (2026-10-15)
- **Decision:** The MVP POS supports Chrome/Edge on Windows 10/11 only. Android tablet support (Chrome on Android) is a later phase.
- **Why:**
  - The local database and offline sync already work on Chrome for Android.
  - What's missing there is silent printing (Android always shows a print dialog and handles dot matrix poorly), a touch layout, and protection against staff clearing the app's storage.
  - Delux uses Windows PCs, so none of this is needed for go-live.
- **Later-phase scope:**
  - a touch layout with an on-screen number pad
  - silent printing to Bluetooth/USB thermal printers driven directly by the app
  - device management guidance.
- iPad/Safari is not targeted.
- **Status:** Accepted

### D-051 Returns are a role permission, with PIN approval as the fallback (2026-10-15)
- **Decision:**
  - "Can process returns" (`pos.return.create`) is an explicit role permission. **Delux default: the Salesman role has it.** The owner can remove it per role, e.g. allow only a "Senior Salesman" role.
  - A user without the permission can still prepare a return. They complete it with the PIN of a user who has the permission, recorded as an override.
  - Returns **outside the return window** or from a **non-returnable category** need the PIN of a user with `pos.return.outside_policy` (Manager by default).
  - No-receipt returns stay as in D-005 (`pos.return.no_receipt`, manager PIN).
- **Why:** returns are frequent, so requiring a manager for every one would create a bottleneck. The default controls are already strong: the return is linked to the original bill, the reason and condition are recorded, and the cashier pays out every cash refund. The permission lets the owner tighten this without code changes.
- **Not decided:** a refund value limit per role (e.g. a manager PIN above Rs 10,000). This can be added later as a role limit.
- **Status:** Accepted

### D-052 Open questions resolved; defaults accepted (2026-10-17)
- **Decision:** the owner accepted the defaults for PRD Q1–Q6, Q9 and Q12–Q15 (see PRD §11). Answers:
  - **Q8:** legacy "Cheque in hand", "Cash memo" and "Cash for payment" are unused (no transactions, zero balance), so they are **not migrated** unless they hold a balance at cutover. Customers don't pay by cheque, so there is **no cheque payment method**.
  - **Q10:** Windows 8 counters (Chrome/Edge frozen at v109 since 2023) will be **upgraded to Windows 10 before 1 Dec**. The supported counter platform stays Windows 10/11 with current Chrome/Edge (D-050).
  - **Q11:** the owner provides SSMS script dumps in the current format: a current 2026 dump by ~31 Oct, then the rehearsal dumps and the final dump on 31 Dec.
- **Still open:** Q7 (printer models and paper), to be found during the hardware spike.
- **Status:** Accepted

### D-053 Payment pad, quick cash inside the Cash popup, and clickable popup buttons (2026-10-17)
- **Context:** owner review of the clickable POS prototype (published as a private artifact, "Tijara POS Prototype").
- **Decision:**
  - **Payment pad** under the bill total: Cash (F9), Bank / Raast, JazzCash, Easypaisa, Card, On account (credit customers only), Split payment (Shift+F9). See POS-17.
  - **Quick cash lives inside the Cash popup**, not on the main screen: *Exact* plus the next three round amounts, each showing its change. One click finalizes.
  - **Payment popups show the amount large:** green for money in, orange for refunds. The change is shown large in the Cash popup.
  - **Every popup has a button bar**, *Cancel (Esc)* plus a main button named after its action, so every keyboard action can also be done with the mouse (POS-03).
- **Alternatives:**
  - **Quick-cash buttons on the main screen:** one click faster, but rejected. The amounts change with every bill, the screen gets busier, and a misclick would finalize a bill (which then needs a manager-approved void).
- **Status:** Accepted

### D-054 Windows 7 counters get the same upgrade as Windows 8 (2026-10-17)
- **Context:** the owner found that some Delux billing counters also run Windows 7. Chrome/Edge stopped updating there at version 109 (January 2023), the same situation as Windows 8 (D-052).
- **Decision:** Windows 7 counters are **upgraded to Windows 10 by 30 Nov**, together with the Windows 8 counters. The supported counter platform stays Windows 10/11 with current Chrome/Edge (D-050). Windows 7 is not supported.
- **Status:** Accepted

### D-055 Delux bill: A5 landscape with a Code 39 barcode, matching the legacy bill (2026-10-18)
- **Evidence:** a legacy bill exported to PDF from Crystal Reports. Page 210 × 148 mm (A5 landscape, half A4). It uses Windows fonts (Arial, Tahoma), a logo image and an IDAutomation **Code 39** barcode font. The PDF does not record the printer model.
- **Decision:**
  - The Delux print profile is **A5 landscape** with a **Code 39** barcode (bill number + amount due), 1 copy. This replaces the A4 / Code128 assumption in D-048 for Delux; other tenants still choose per profile.
- **Consequence:** the legacy app already prints graphics-mode output (TrueType fonts and an image) on this printer, so browser printing should be about as fast as today. Barcode scannability on this printer is already proven. The Wave 1 print test stays, now as a confirmation.
- **Still open (PRD Q7):** printer model, paper type, label printer and label size.
- **Status:** Accepted
- **W2-19 (owner, 2026-11-28): the bill prints right.** The owner's scanner couldn't read a printed bill's barcode, which was squeezed into 62 mm (narrowest bars 0.20–0.22 mm). The bill code's narrowest bar is now **1/75 inch (0.339 mm)**, the wide 2.5 times that, and the barcode is as wide as its code needs (about 95 mm). The **8 mm margin is inside each page**, so the print dialog's *Margins: None* can't drop it, and it repeats on every page of a long bill. The page prints **white** with black ink. Desk slips get the same page. The code's content is unchanged. [Plan](modules/pos/plans/W2-19-bill-print-fixes.md).
- **W2-35 (owner, 2026-12-07): the bill's barcode is now Code 128** at 10 mil (about 53–62 mm), because the scanner read no code wider than about 78 mm. The bill's Code 39 above is replaced; item labels keep Code 39. See D-146.

### D-056 Business day: 04:00 date cutoff, 20:00 closing time (2026-10-21)
- **Decision:** the business-date cutoff stays at **04:00**, and a separate **closing time of 20:00** is added for the day-close reminder and auto-locking idle counters. Supersedes the "Proposed" status of D-046.
- **Why not cut off at 20:00:** the legacy data has 1,015 bills between 20:00 and 20:59 in Jul–Dec 2025 (about 5% of sales). A 20:00 cutoff would book them as the next day's sales. The cutoff must fall while the shop is closed (first sales are around 10:00).
- **Money display (same review):** bills are always whole rupees. Supplier costs accept up to 2 decimals, and averages are kept precise internally (legacy: 0 of 22,644 bill totals had decimals; 64 purchase lines did).
- **Status:** Accepted

### D-057 Accounting treatments (2026-10-21)
- **Decision:**
  - Supplier bill discounts are capitalized into inventory cost.
  - Partner expenses are drawings (equity).
  - Card settlements are moved to the bank by journal voucher until bank reconciliation exists.
- **Why:** these give an exact profit per item and a true business profit. Neither contradicts migration: legacy P&L balances are not migrated, and the partner-expense accounts have zero balance.
- **Status:** Accepted by the owner. The accountant may review them before go-live.

### D-058 Proposed technical defaults approved (2026-10-21)
- **Decision:** every decision previously marked **Proposed** is accepted:
  - **D-006:** single sales document with signed quantities.
  - **D-011:** accept completed sales, flag rule breaks.
  - **D-017:** weighted average valued in posting order.
  - **D-024:** the *Cash in transit* account design.
  - **D-036:** integer minor units, UUIDv7 IDs.
  - **D-037 to D-045:** Fastify, Drizzle, SQLite WASM + in-memory search, Postgres job queue, Caddy + WAL-G/pgBackRest, custom sync protocol, new CoA template, returns at original cost, signed QR for QR profiles.
  - **D-046:** business-day cutoff, as refined by D-056.
- **Status:** Accepted

### D-059 Two more handover exception types (2026-10-21)
- **Decision:** new exceptions on the day reconciliation:
  - **`cash_received_for_void`:** the cash desk recorded cash for a bill that was voided on the counter, so the cash must be returned or explained.
  - **`handover_amount_mismatch`:** an offline barcode scan's amount differs from the bill when it syncs.
- **Why:** both are possible cash leaks that only become visible after sync.
- **Status:** Accepted

### D-060 Requirements approved; Wave 0 starts (2026-10-21)
- **Decision:** the owner approved the documents in `docs/`. Implementation may start with **Wave 0** (foundations: repo, CI, VPS, database + RLS, auth/PIN/devices, roles, tenant setup, legacy importer).
- **Still open (do not block Wave 0):**
  - printer model and paper (PRD Q7)
  - a current 2026 legacy dump (by ~31 Oct)
  - the staff test of the prototypes
  - the optional accountant review of D-057.
- **Schedule note:** Wave 0 was planned for 12–25 Oct and starts on 21 Oct, about a week late. The release plan is unchanged: build order by criticality, go/no-go on 18 Dec.
- **Status:** Accepted

### D-061 Tenant onboarding: internal setup script in the MVP (2026-10-21)
- **Decision:** new tenants are onboarded by the platform owner with an internal, idempotent setup script (PLT-11, Wave 2). It creates the tenant, its branch and locations, the CoA template, payment methods, roles, the owner account and the print profile. Data comes in through CSV import (CAT-09).
- **Why:** Delux is created by the legacy importer, so go-live doesn't depend on this. A second shop, or any test/demo tenant, needs a repeatable setup instead of manual database work.
- **Later phases:** a self-service onboarding wizard in the back office, then self-signup with a free trial and subscription billing.
- **Status:** Accepted

### D-062 Production on the owner's Hetzner CX33 in Helsinki (2026-10-21)
- **Decision:** production runs on the owner's existing **Hetzner CX33** (4 vCPU, 8 GB RAM, 80 GB disk) in **Helsinki, Finland**. This supersedes the Singapore location in D-029; Singapore wasn't available. All conditions of D-029 still apply: off-site WAL backups, restore drills, hardening, Docker portability. Hetzner's own daily server backups are turned on as an extra layer.
- **Why it's fine:** counters sell from their local database, so distance to Karachi only makes back-office screens slightly slower. The capacity is far above what Delux needs (about 140 bills a day) and is enough for the first few dozen tenants. Vertical resize takes minutes.
- **Revisit:** before onboarding UAE tenants, as in D-029.
- **Status:** Accepted

### D-063 DevOps: GitHub Actions, `staging` → `main` branches, staging on demand, TDD for core logic (2026-10-21)
- **Decision:**
  - **CI:** GitHub Actions runs tests on every push and nightly end-to-end tests (free).
  - **Branches (option B):** the `staging` branch auto-deploys to staging. Merging `staging` → `main` releases to production, which deploys automatically only outside 10:00–20:00 Karachi time, with an emergency manual override.
  - **Docs-only changes** never deploy.
  - **Deploys:** automatic migrations, health check and auto-rollback.
  - **Staging** runs as a resource-limited copy on the same CX33, started only when testing. It moves to its own small CX23 before the pilot, for isolation.
  - **No deploy platform** on the server.
  - **TDD** for domain rules, posting, sync and RLS.
- **Alternatives considered:**
  - **Option A** (one `main` branch plus approved releases): simpler, but its approval button needs a paid GitHub plan on private repositories.
  - **Free cloud tiers / Vercel / Cloudflare for staging:** rejected. Vercel's free plan is non-commercial, these platforms can't host our worker, long-lived connections or PostgreSQL, and a staging setup unlike production proves little.
  - **Coolify / Dokploy:** rejected. They use 1–2 GB of the 8 GB server and add a web admin panel to the live server.
  - **Kamal:** possible later, if zero-downtime deploys are needed.
- **Status:** Accepted

### D-064 Observability: Sentry + Grafana Cloud via OpenTelemetry, Slack alerts, document timeline (2026-10-21)
- **Decision:**
  - **Tools:** errors in **Sentry**; logs, metrics and traces in **Grafana Cloud** (free tier), collected by a small **Grafana Alloy** agent on the server; apps instrumented with **OpenTelemetry**; uptime checks by UptimeRobot / Better Stack.
  - **Alerts:** to **Slack** (`#erp-critical` with phone notifications, `#erp-alerts`), with an email backup for critical alerts.
  - **Correlation:** every log and error carries tenant, device, user, request/trace ID and the bill number where relevant.
  - **POS:** counters keep an offline diagnostic log that's uploaded with the next sync, and a manager can send diagnostics on demand.
  - **Support:** a **"Trace a bill"** timeline in the back office (PLT-12). Runbooks for critical alerts.
  - **Privacy:** passwords, PINs, tokens and keys are never logged; customer phone numbers are masked.
- **Why:** the owner wants debugging-grade observability. Hosted tools keep the 8 GB production server free and keep working if that server fails. OpenTelemetry avoids lock-in.
- **Alternatives:**
  - **Self-hosted Grafana/Prometheus/Loki:** about 1–1.5 GB RAM on the production server, and it fails together with the server.
  - **Telegram alerts:** replaced by Slack.
- **Note:** free-tier limits (retention about 14 days, volume caps) are checked at setup. Paid tiers are only needed when there are many tenants.
- **Status:** Accepted

### D-065 Domains: app on zorbixtechnologies.com subdomains (2026-10-21)
- **Decision:**
  - **App addresses:** `pos.zorbixtechnologies.com` (POS) and `app.zorbixtechnologies.com` (back office), with `staging-pos.` / `staging-app.` for staging and an optional `status.` page. The API is served at `/api` on each origin.
  - **Marketing** uses the company site. A separate product domain is optional later, for marketing only.
- **Why:**
  - Each counter's offline data is tied to the POS origin, so the POS address must be permanent. A product domain bought now could turn out wrong, because the product name ("Tijara") is still a placeholder.
  - A separate POS origin isolates POS storage from the back office.
  - Hosting the app on the vendor's domain is a common pattern and costs nothing.
- **Alternatives:**
  - **Buy a product domain now:** rejected, the name isn't final.
  - **A single domain with path-based apps:** rejected, the POS and back office would share an origin and its storage.
- **Status:** Accepted

### D-066 UI library: shadcn/ui on Radix + Tailwind CSS (2026-10-21)
- **Decision:**
  - **Components:** **shadcn/ui** (Radix primitives, Tailwind CSS), copied into `packages/ui` and themed with the design tokens from the approved prototypes.
  - **Supporting libraries:** TanStack Table/Virtual, React Hook Form + Zod, TanStack Router/Query, i18next, Lucide, `Intl`.
  - **POS keyboard shortcuts:** our own small layer in `packages/ui`.
- **Why:**
  - We own the component code, so it can match the prototype look.
  - Radix gives accessible, keyboard-correct dialogs, menus and selects, which matters for the keyboard-first POS.
  - It's RTL-ready for Arabic/Urdu.
  - The bundle stays small, so the POS starts fast on old counter PCs.
  - Zod schemas are shared with the API.
- **Alternatives:**
  - **MUI / Ant Design:** heavy and strongly styled; harder to match the prototypes and slower on old PCs.
  - **Mantine:** good, but less control over the final look.
- **Status:** Accepted

### D-067 Light and dark themes with a switcher (2026-10-21)
- **Decision:**
  - Light and dark themes are supported everywhere through the colour tokens.
  - Switcher with Light / Dark / System: **per user** in the back office, **per counter (set by a manager, default Light)** on the POS.
  - Printed output is always light.
  - Tokens from Wave 0/1; the switcher in Wave 2 (PLT-13).
  - Per-tenant branding (logo, accent colour) is a later phase.
- **Why:**
  - The prototypes already use tokens for both themes, so the cost is near zero.
  - A per-counter POS setting avoids the theme flipping between shared users.
  - Light suits bright shop floors.
- **Status:** Accepted

### D-068 PRD approved; build start on hold (2026-10-21)
- **Decision:** the owner approves the PRD and all documents in `docs/`, including D-061 to D-067. **Building does not start yet.** Wave 0 begins only when the owner explicitly says so. This supersedes "Wave 0 starts" in D-060.
- **Schedule note:** every day of delay comes out of build time before the 1 Jan 2027 go-live. The release plan and go/no-go date (18 Dec) are unchanged for now.
- **Status:** Accepted

### D-069 Delivery process: AI-native SDLC playbook, module folders (2026-10-21)
- **Decision:**
  - Delivery follows the AI-native SDLC playbook, scaled for a solo developer ([07-DELIVERY-PROCESS.md](07-DELIVERY-PROCESS.md)).
  - **The loop:** the PRD is the MVP intent; feature specs only where needed; **one accepted `plan.md` per task before any code**; tests first for core logic; "done" only after the checks have run and been shown; Claude reviews against `REVIEW.md`, and the owner approves merges.
  - **Guardrails:** hooks (block `sql_dump/`, format/lint, no secrets, no test edits during bug fixes), skills, verifier/researcher subagents, and evals grown from real scenarios and incidents.
  - **Work is organized in module folders** (`docs/modules/<module>/` with README, optional intent/spec, `plans/`), not per task and not per file type.
- **Why:** everything about a module lives in one place, which gives Claude better context. Every change traces to requirement IDs. The plan gate and human merge approval keep a solo developer in control of AI-written code.
- **Status:** Accepted. Setup steps (07 §9) are prepared before Wave 0 code. Building is still on hold (D-068).


### D-070 Build starts: Wave 0 (2026-10-21)
- **Decision:** the owner gives the go-ahead to start building. Wave 0 starts now, task by task (issues #2–#14). Each task still needs its accepted plan before any code (D-069). This ends the hold in D-068.
- **Status:** Accepted

### D-071 Monorepo tooling (2026-10-21)
- **Decision:**
  - Node.js 24 LTS and pnpm 11 workspaces, both pinned.
  - No Turborepo for now.
  - Internal packages are used as TypeScript source; only the apps are built.
  - ESM throughout and strict TypeScript.
  - ESLint (flat config) + Prettier; Vitest with a 100% coverage threshold on `packages/domain`.
  - Lint rules enforce the boundaries: no I/O, clock or float parsing in `packages/domain`, and no `packages/posting` in the POS.
- **Why:** the smallest setup that gives one-command checks for a solo developer, and some non-negotiable rules are enforced by the linter instead of by memory.
- **Status:** Accepted (with the W0-01 plan)

### D-072 PostgreSQL driver: node-postgres (`pg`) (2026-10-21)
- **Decision:** the API, worker and tools connect to PostgreSQL with `pg` (node-postgres), through Drizzle's node-postgres driver.
- **Why:**
  - It is the most mature Node driver and supports transactions with `SET LOCAL` for RLS.
  - pg-boss (the planned job queue) uses it too, so there is one driver to learn, configure and patch.
- **Alternative:** postgres.js is faster in benchmarks, but it would be a second driver next to pg-boss, and speed isn't a constraint at about 140 bills a day.
- **Status:** Accepted (with the W0-02 plan)

### D-073 Server setup: script in git, two firewalls, key-only SSH, shared Caddy (2026-10-21)
- **Decision:**
  - The production server runs **Ubuntu 24.04 LTS**, configured by one idempotent script in git (`infra/server/bootstrap.sh`).
  - **Hetzner Cloud Firewall + ufw**, both allowing only 22/80/443.
  - **SSH:** keys only, no root login, fail2ban. SSH stays open to any IP. This replaces "SSH from allowed IPs" in architecture §9.
  - **Users:** `admin` (sudo) and `deploy` (Docker only, for GitHub Actions).
  - **One shared Caddy ("edge")** in its own compose project serves production and staging.
  - Unattended security upgrades, with reboots at 04:30 Karachi time. 2 GB swap, Docker log rotation, server clock in UTC.
- **Why:**
  - Rebuildable from git.
  - The cloud firewall covers Docker's ufw bypass.
  - The owner's IP is dynamic and GitHub Actions uses many IPs, so an IP allowlist would break deploys. Key-only SSH makes password guessing useless.
- **Revisit:** a private network (e.g. Tailscale) for SSH once there is more than one admin.
- **Status:** Accepted (with the W0-03 plan)

### D-074 No Hetzner snapshots or server backups (2026-10-21)
- **Decision:** Hetzner's paid snapshots and daily server backups are **not used**. This changes D-062, which had them as an extra layer.
- **What protects data instead:**
  - The **off-site PostgreSQL backups** (continuous WAL + daily base backup at another provider, W0-05) are the only backup layer.
  - The server itself is rebuildable from git (D-073).
- **Consequences:**
  - W0-05 must be finished and a restore drilled **before any real data** (migration rehearsal, pilot) goes onto the server.
  - Recovering from a lost server means: rebuild, run the bootstrap, deploy, then restore the database. It takes longer than restoring a Hetzner image, but loses no data.
- **Why:** owner's cost decision; the off-site backups already meet the RPO ≤ 5 min requirement.
- **Status:** Accepted

### D-075 Deploys: images over SSH, tagged by tree hash, restricted deploy key (2026-10-22)
- **Decision:**
  - Each release is three images (`api`, `worker`, `web`), built in CI and sent to the server over SSH. No container registry.
  - **Images are tagged with the git tree hash.** Production reuses the exact image staging tested.
  - The GitHub deploy key can run only `erp-deploy` (`status`, `load`, `deploy`, `rollback`).
  - **Every deploy:** migrations → start → health check → automatic rollback on failure.
  - **Migrations must be backward-compatible** with the previous release.
  - **Production deploys starting 10:00–20:00 Karachi are deferred** to scheduled runs at 22:00 and 02:00; a manual `force` is the override.
  - Staging can also deploy any branch on demand.
- **Why:**
  - No token or paid storage on GitHub's registry.
  - "What was tested is what ships."
  - A leaked deploy key can't open a shell.
  - Rollback stays safe because old code works with the new schema.
- **Status:** Accepted (with the W0-04 plan)

### D-076 Backups with pgBackRest to Backblaze B2; drills in a throwaway container (2026-10-22)
- **Decision:**
  - PostgreSQL 17.9 runs per environment in its own compose project, never on a public port.
  - **pgBackRest** handles backups:
    - continuous WAL archiving every 60 s (RPO ≈ 1 min)
    - weekly full and daily differential backups at 03:00 Karachi, kept for 30 days (point-in-time)
    - a monthly full on the 1st, kept 12 months
    - encrypted with AES-256 before upload
  - **Off-site storage: Backblaze B2 US East** (owner's choice; the account region is fixed), with versioning and 30-day retention of deleted versions. Encryption before upload means the region doesn't affect privacy.
  - The backup passphrase is generated on the server and kept offline by the owner.
  - **Restore drills run in a throwaway container**, not in staging. This changes architecture §9.
  - A canary table measures the real RPO in every drill.
  - A nightly CI check fails on stale backups.
- **Why:**
  - Meets the PRD's durability (RPO ≤ 5 min, 30 days + 12 months).
  - Production data never lands in the less protected staging.
  - Deletes by an attacker can be undone for 30 days.
- **Status:** Accepted (with the W0-05 plan)

### D-077 Backups sized for Backblaze B2's free tier, no card (2026-10-22)
- **Decision:** the owner doesn't want a payment card on the B2 account, so B2 enforces its free daily limits as hard caps (2,500 downloads, 2,500 listings, 10 GB storage). The backup setup in D-076 is changed to fit inside them:
  - WAL is archived every **5 minutes** instead of every minute. Still RPO ≤ 5 min, as the PRD requires.
  - **One repository** instead of two:
    - a full backup on the 1st of each month and a differential every night
    - 12 monthly fulls kept
    - WAL kept from the previous month's full, so restore to any moment in the last 30+ days
  - Small files are bundled, so a backup or restore makes far fewer requests.
  - The 15-minute status reads PostgreSQL and the info saved by the nightly backup, so it makes no B2 requests.
  - **At most one restore drill a day** (about 1,500 requests).
- **Why:**
  - On the first day, test restores used up the free 2,500 downloads, and B2 then also refused the reads that archiving needs.
  - Normal use is now about 500 requests a day.
- **Risk accepted:** little margin. A drill on a very busy day could pause archiving until 00:00 UTC (05:00 Karachi). Nothing is lost while the server is healthy, and the backup check alerts.
- **Revisit before go-live:** add a card with caps (cost about $0.05 a month) when real shop data arrives, or when data nears 10 GB.
- **Status:** Accepted (changes D-076)

### D-078 Database foundations: Drizzle + SQL migrations, three roles, fail-closed RLS (2026-10-22)
- **Decision:**
  - **Drizzle ORM 0.45** (stable) on `node-postgres`. Tables are defined in TypeScript, and `drizzle-kit` writes SQL migrations that are committed and reviewed. RLS, triggers, grants and functions are hand-written SQL migrations.
  - Everything lives in the schema **`erp`**.
  - **Roles:**
    - `erp_owner` owns the schema and runs migrations
    - `erp_app` (API, worker) has no `BYPASSRLS` and owns nothing
    - `postgres` only creates the roles
  - **Only the deploy's migrate step holds the owner's credentials.**
  - **Tenant context is set per transaction** (`withTenant` → `set_config(…, true)`).
  - **Every tenant table:** `FORCE` RLS with `tenant_id = erp.current_tenant_id()`, which is NULL without a context, so the table **fails closed**.
  - **Standard helpers** (`enable_tenant_rls`, `enable_sync`, `enable_audit`) add the policy, the sync trigger (`txid` = `pg_current_xact_id()`, `row_version` from one global sequence, `DELETE` refused) and the audit columns.
  - `erp.uuid_v7()` is the default ID.
  - Status columns are `text` + `CHECK`, not enums.
  - **A CI test fails the build** for a table without forced RLS.
- **Why:** isolation is enforced by PostgreSQL itself, mistakes give empty results rather than leaks, the cursor can't skip rows, and the running app can't weaken any of it.
- **Status:** Accepted (with the W0-07 plan)

### D-079 Domain core: branded integer Money and Qty, one rounding rule, largest-remainder allocation (2026-10-22)
- **Decision:**
  - **Types:**
    - `Money` is a branded safe integer in minor units.
    - `Qty` is a branded integer in thousandths.
    - Products are computed in `bigint` and range-checked.
  - **One rounding rule: half away from zero**, everywhere.
  - **Allocation:** by largest remainder, so the parts always sum exactly to the total. Ties go to the larger weight, then the earlier line.
  - **Cash rounding** to the tenant's increment returns the adjustment for the rounding account.
  - **Parsing:** decimal text is parsed exactly; too many decimals is an error.
  - **Business date** = the tenant-local date, minus one day before the cutoff hour. The time is always passed in.
  - **Errors** are `DomainError` with a stable code.
  - **Tests:** golden JSON cases per rule, plus `fast-check` property tests.
- **Why:**
  - Exact money (rule 1).
  - Returns mirror sales.
  - The POS and the API get identical results (rule 2).
  - Type errors catch amount/quantity mix-ups at compile time.
- **Status:** Accepted (with the W0-08 plan)

### D-080 Hourly off-the-hour deploy schedule; docs go through staging (2026-10-23)
- **Decision:**
  - **Deferred production deploys:** GitHub's scheduled runs are best-effort, and the 22:00 run of the first release never happened. The schedule in D-075 changes from 22:00 and 02:00 to **every hour at :17 from 20:17 to 03:17 Karachi**. Each run exits in seconds when nothing is waiting.
  - **All changes, docs included, go through `staging`.** `main` moves only by release merges (`staging` → `main`). This replaces "docs-only changes may go straight to `main`" (CLAUDE.md, D-063).
- **Why:**
  - Eight off-peak chances a night instead of two peak ones, for about 4 Actions minutes a night.
  - Docs committed straight to `main` gave it a different file tree from staging, so production rebuilt its images instead of reusing the ones staging tested (D-075).
- **Status:** Accepted (owner, 2026-10-23)
- **One repair past staging (owner, 2026-12-30):** *Find bill* opened another bill when a number was scanned with Enter. Staging held W2-72, which waits until 4 January (D-181), so the repair has its own branch from `main` and two pull requests, into `staging` and into `main`. The rule itself doesn't change.

### D-081 Back-office login, sessions, permissions and the audit log (2026-10-23)
- **Decision:**
  - **Login:** shop code + username + password. A cross-tenant `tenant_directory` maps the code to the tenant and holds nothing else.
  - **Passwords:** Argon2id (`@node-rs/argon2`, OWASP parameters, stored with the hash). At least 10 characters, no composition rules.
  - **Sessions** live in the database:
    - the token travels in an HTTP-only, Secure, `SameSite=Strict` cookie on `/api`, as `<tenant id>.<token>`; only its SHA-256 is stored
    - looked up under RLS
    - 12 h absolute, 2 h idle
  - **Defences:**
    - 5 wrong passwords lock the account for 15 minutes, plus a per-IP login rate limit
    - unknown users take as long as wrong passwords
    - state-changing requests must come from our own origin
    - **a PIN never logs in to the back office**
  - **Permissions:** strings from one catalog, plus numeric limits per role, evaluated by `can()` / `effectiveLimits()` in `packages/domain`.
  - **Roles:**
    - templates (Owner, Manager, Cashier, Salesman, Purchaser, Accountant); Owner has `*`
    - roles can be scoped to a branch
    - several roles combine to the most permissive
  - **The audit log is written by database triggers** (before/after, secrets stripped), plus API events for logins. It is append-only for every role.
- **Why:**
  - Shared addresses (D-065).
  - A stolen database can't be used to log in.
  - The POS and the API decide permissions identically (rule 2).
  - Changes can't go unlogged, and history can't be rewritten (PLT-08).
- **Status:** Accepted (with the W0-09 plan)

### D-082 Device enrollment, key-based device tokens, PBKDF2 staff PIN (2026-10-23)
- **Decision** (details in `docs/modules/platform/spec.md`):
  - **Enrollment:** a one-time code (8 Crockford base32 characters, 15 minutes, single use, hashed, rate-limited) created with `admin.devices`. The device generates a non-extractable ECDSA P-256 key and proves it holds it when enrolling.
  - **Device codes** (`C01…`, `D01…`, `M01…`) are numbered per kind and never reused.
  - **The key is the only long-lived device credential.** 15-minute access tokens are issued for a signature over a single-use, 60-second server nonce. There are no refresh tokens. Revoking a device ends its tokens at once.
  - **Signatures:** ECDSA P-256 / SHA-256 in IEEE P1363 form, over canonical JSON from one shared function.
  - **Staff PIN:**
    - 4–6 digits; trivial PINs refused
    - stored as PBKDF2-HMAC-SHA256 with 600,000 iterations, so the browser can check it offline with WebCrypto
    - 5 wrong tries lock the user on that device until a manager unlocks it
    - the rules live in `packages/domain`
    - a PIN never logs in to the back office
- **Why:**
  - Nothing reusable to steal on a counter except a key that can't be extracted.
  - Offline unlock and overrides work without the server.
  - The honest limit of short PINs is accepted and documented: they give accountability, not strong authentication.
- **Status:** Accepted (with the W0-10 plan and spec)

### D-083 Tenant setup from a reviewed spec; create-if-missing; owner sets their own password (2026-10-23)
- **Decision:**
  - A tenant is described by a JSON spec in git (no secrets) and created by one idempotent command (PLT-11):
    - settings, branch, locations
    - the retail chart-of-accounts template plus the tenant's banks and wallets
    - payment methods, price tiers, tax code, expense categories, print profile
    - the six role templates and the owner account
  - **Re-running changes nothing.** It creates only what's missing, never overwrites, and reports differences as drift.
  - **Chart of accounts:** `packages/domain` checks that every system role is mapped exactly once, children share their parent's type, and parents aren't postable.
  - **Payment methods:** cash isn't mapped to an account (the posting engine routes it by role). Non-cash methods map to a bank, wallet or card-clearing account; an unmapped one is reported as needing attention. For Delux, **Raast and bank transfer start unmapped** until the owner picks the bank.
  - **Owner password:** the owner types it at a hidden prompt on the server. Generated passwords (test tenants only) force a password change, which the API enforces.
  - **Delux:** shop code `delux`, owner `fahad`. The bill header is filled in later (by the legacy importer if the dump has it, otherwise in the back office).
- **Why:**
  - Repeatable shops for testing, demos and new customers.
  - A live shop's settings never change as a side effect.
  - Nobody else sees the owner's password.
- **Status:** Accepted (with the W0-11 plan)

### D-084 Legacy staging: local only, generic parser, credentials dropped while parsing (2026-10-24)
- **Decision:**
  - The importer stages the legacy dumps in a **separate local database** (`erp_legacy` on the owner's PC), one schema per dump copy (`legacy_<label>`). Never on the server or in the app database; rebuilt on every staging run.
  - A **generic parser** stages every table in the dump with its own columns. Values are kept as the source wrote them (text), with only the encoding undone; no floating point.
  - **Credential columns are dropped while parsing** (by name), and a CNIC-shaped value in any other column stops the run, naming only the column. Reviewed exceptions go in a committed column list (names only).
  - **Counts must agree** three ways (rows staged, rows parsed, a separate line scan), or the run fails.
  - Reports hold counts and column names only and stay out of git. Claude runs the importer and reads its reports, never the staged rows.
- **Why:**
  - The dump holds customer and staff personal data and legacy passwords (CLAUDE.md rule 11).
  - Separate copies allow comparing the Dec 2025 and 2026 dumps.
  - A count proof that doesn't depend on the parser.
- **Status:** Accepted (with the W0-12 plan)

### D-085 Legacy masters: tested mapping rules, a reviewed mapping file, idempotent load; no credit limit by default (2026-10-24)
- **Decision:**
  - Migration `0006` adds the catalog and party tables (data model §3, §4) with forced RLS, sync and audit.
  - Every legacy mapping rule (migration doc §3) is a pure, golden-tested function in `tools/legacy-import`.
  - The owner's decisions are kept in a reviewed mapping file in git (codes and catalog words only, never personal data) and re-applied on every run. Nothing is auto-deleted or auto-merged.
  - The load upserts by legacy key with `legacy jsonb` on every row, one transaction per entity group, as the app role inside `withTenant`. A re-run never duplicates; rows missing from a newer dump are reported, not deleted.
  - Until the rehearsals, the load target is a local dev database only.
  - Mechanic = Retail −5%, Wholesale = Retail −10%, rounded to Rs 1 (PRD Q1); floors follow the category rule cost + 5% (PRD Q2).
  - **Customers' `credit_limit` empty = no limit.** Migrated credit customers start without a limit; the review report lists them so the owner sets limits before go-live. The offline daily cap still applies.
  - Cleanup reports mask phone numbers; Claude reads only the summary and catalog reports.
- **Why:**
  - The legacy data needs many judgement calls; tested rules and a reviewed decision file make them visible and repeatable through the final run.
  - Credit customers keep buying on credit from day one.
  - Party contacts stay on the owner's PC until the real migration.
- **Status:** Accepted (with the W0-13 plan)

### D-086 Observability on free plans: Grafana sends the Slack alerts and runs the uptime checks (2026-10-24)
- **Decision:** (amends D-064)
  - **Uptime checks: Grafana Cloud Synthetic Monitoring** instead of UptimeRobot / Better Stack: HTTPS checks of the production app and POS health with certificate expiry, every 5 minutes from two places (about 35k of the free 100k checks a month). Staging isn't checked (amended 2026-10-25: its deploys health-check themselves, and nobody depends on it being up).
  - **Slack alerts come from Grafana alerting** (free), to `#erp-critical` (with an email copy) and `#erp-alerts`. Sentry's free plan alerts by email only; its Slack integration needs a paid plan.
  - **Sentry:** two projects (`erp-server`, `erp-web`) tagged by app, env, release and request ID. **EU regions** for Sentry and Grafana Cloud, next to the server in Helsinki.
  - Grafana Alloy reads Docker's log files and gets **no Docker socket**.
  - Secrets (Grafana token, Sentry DSNs) are typed by the owner at a hidden prompt on the server.
- **Why:**
  - UptimeRobot's free plan is non-commercial only and has no SSL monitoring.
  - Everything stays on free plans with no card (D-087).
  - The Docker socket would give the agent root on the server.
- **Status:** Accepted (with the W0-06 plan)

### D-087 No paid services (2026-10-24)
- **Decision:** the owner will not pay for any service. Every tool stays on a free plan, with no card on file.
  - **Backblaze B2 stays on the free tier for good:** the "add a card before go-live" note in D-077 is dropped. Restore drills stay at one a day. If backups near the free 10 GB, retention is reduced (fewer monthly fulls) rather than paying.
  - New tools are proposed only with their free-plan limits stated.
- **Why:** the owner's instruction.
- **Risk accepted:** an emergency restore on a day the B2 download cap is already used up waits until 05:00 Karachi, unless a recent backup has been copied off B2 beforehand.
- **Status:** Accepted (changes D-077)

### D-089 POS shell: SQLite on OPFS, blocking storage checks, column-listed pull, temporary PINs changed at the counter (2026-10-25)
- **Decision:**
  - The counter's database is **SQLite WASM in a dedicated worker on OPFS (`opfs-sahpool`)**, changed only by numbered in-place migrations; a rebuild from the server is refused while the outbox has rows (confirms D-039, D-010).
  - **Storage checks block selling:** persistent storage, a readable database, a known schema and a readable outbox, each with a stop screen.
  - **Pull** is one call for several datasets with one opaque cursor (architecture §5.3), and **every dataset lists the columns that may leave the server**; `password_hash` and other private columns never do. Specified in `docs/modules/sync/spec.md`.
  - **PINs:** a manager sets a **temporary PIN** in the back office; the person chooses their own at the counter on first unlock (online), so salesmen need no back-office login and only they know their PIN.
  - **Unlock** from a list of staff names (or the short code); 5 wrong PINs lock the user on that counter; **auto-lock after 3 minutes** idle and at closing time, not after each bill.
  - A minimal back office arrives with it: sign in, password change, Staff PINs, Counters.
- **Why:**
  - Unsynced bills must survive any app update or browser clean-up (CLAUDE.md rules 6, 9).
  - `SELECT *` would have sent password hashes to every counter.
  - Bills are credited to whoever unlocked the counter, so PINs must stay private.
- **Status:** Accepted (with the W1-02 plan)

### D-090 Wave 1 task list and a smaller pilot on 1 Dec (2026-10-26)
- **Decision:**
  - Wave 1 is the 20 tasks in [WAVE-1-TASKS.md](WAVE-1-TASKS.md), one GitHub issue each; each plan is still written and accepted when its task starts (D-069).
  - Staff and user admin is its own task (W1-04); the design pass (Tijara POS look, shared UI building blocks) is part of W1-03 and W1-04.
  - **The shadow pilot keeps 1 Dec** with a smaller scope: the counter sale end to end, sync, posting, cash desk handover, hold and void, opening balances. Cash desk close (W1-11) joins during the pilot; the remaining tasks follow by go-live criticality.
- **Why:** the full Wave 1 list is about 56 working days and the window about 20 (D-033 accepted this risk). Starting the pilot on time with the counter sale finds real problems earliest.
- **Status:** Accepted

### D-091 Staff and user admin: Owner manages people, managers give PINs, no one outranks themselves (2026-10-26)
- **Decision:**
  - **People are managed with `admin.users`** (Owner by template): add, edit, roles per branch, back-office password, deactivate. **Temporary PINs stay with `admin.devices`** (Manager and Owner, D-089). One *Staff* screen; actions follow the permissions.
  - **Nobody gives, removes or changes what they don't hold:** a role only by someone holding all of it in its branch (`canGrantRole` in `packages/domain`, a `*` role needs `*`); a person's password, status or details only by someone who could give all their roles. **A temporary PIN** goes to anyone from someone with `admin.devices`, except to a person holding `admin.users` or `*` whom they don't outrank (`canGivePinTo`): otherwise a manager could take over the Owner's PIN on the counters.
  - **Nobody locks the shop out:** no deactivating yourself, removing your own password or your own `admin.users`; an active Owner who can sign in always remains. Owner-affecting changes are serialized by a per-tenant advisory lock.
  - **Back-office password is optional**; giving or resetting one means a temporary password the person must change at sign-in (as D-083), and ends their sessions. **People are deactivated, never deleted.**
  - **Manager unlock on the counter, offline:** the manager's own PIN and `admin.devices` for the branch. A new temporary PIN clears a lock on every counter at its next pull; a pull that removes the person selling locks the counter. Locks and unlocks are kept on the counter (`pin_events`) for the audit log, pushed with W1-07.
  - **Back-office layout** from the Tijara Goods Receipt prototype: top bar, a side menu showing only screens that exist and are permitted, hash addresses (`#/staff/<id>`).
- **Why:**
  - PRD §4: managers run the floor; who works here and with which rights is the owner's (owner answer 1).
  - Without the "outranks" rule, anyone with user admin could reset the Owner's password and take over.
  - Without the last-Owner guard, one click would need platform support (D-083) to undo.
  - Locks hurt most when the internet is down, so the unlock works offline; the owner still has a remote path.
- **Status:** Accepted (with the W1-04 plan, owner answers 1–4)

### D-092 Bill building: list price as the floor until costs arrive, approvals by the approver's own PIN, the open bill kept per person (2026-10-27)
- **Decision:**
  - **Prices** (POS-04, D-004): down to the role limit and the floor needs nobody; past the seller's limit needs `pos.override.approve` with an own limit that covers the discount; below the floor, or an item with no list price, needs `pos.price.below_floor`. Compared as line totals after each line's share of the bill discount. A price **above list** is allowed and shown with a chip.
  - **An item without a known floor uses its list price as the floor** (all imported items until costs arrive). The server sends each item's effective floor from W1-14.
  - **Approvals on the same screen** (PLT-07): the approver's own PIN, checked offline; wrong PINs count towards their own lock. **The seller may approve their own price** when they hold the permission, still with their PIN and a reason. An approval keeps what it approved and stops holding when the price goes lower, the tier changes, or (for a bill discount) a line changes.
  - **Reasons are a fixed list** for now (customer bargain, old or slow stock, matching a market price, regular customer, other with a note), with stable codes a later tenant table can adopt.
  - **The open bill is kept on the counter per person** (local schema 4), saved after every change, never pushed.
  - **Keys:** the prototype's map, with `F7` for the price tier and `D` for a bill discount; `F6` and `Alt+D` are not used (Chrome keeps them).
- **Why:**
  - Without a floor, the Salesman limit (100%) would let any price through with nobody approving.
  - Every below-floor sale gets a reason, including a manager's own (RPT-10).
  - A lock or a reload must never lose a half-built bill (POS spec §6).
- **Status:** Accepted (with the W1-05 plan, owner answers 1–4)
- **W2-22 (owner, 2026-11-30):** an approval **offers only the people who may approve it**, by the same rule as its PIN check (D-130). The seller stays in the list when they may approve their own price.

### D-093 Finalize and print: one rounded total, number taken in the saving transaction, A5 bill with Code 39, reprint without a PIN (2026-10-27)
- **Decision:**
  - **Cash rounding applies to the bill total for every tender** (POS-15, Q5): Delux rounds to Rs 1, the difference is the document's `rounding`, and every payment is a multiple of the increment.
  - **Payment pad** as in the prototype (D-053), with tender rules in `packages/domain`. Pay is refused while a price still needs an approval. Quick cash: the next multiples of Rs 500, 1,000, 5,000 and 10,000 above the total, the three smallest, topped up with multiples of Rs 5,000.
  - **The number is taken in the same local transaction** that saves the document and its outbox row and removes the open bill; print comes after the commit. The sale document's shape (`SaleDocumentV1`) is fixed now for W1-07.
  - **Printing:** an HTML bill to the default printer with `--kiosk-printing`; **A5 landscape stays the Delux default** (A4 is built too); the bill code is Code 39 of the bill number and the cash due. **Thermal templates and the signed QR wait until a tenant needs them.**
  - **Reprint** (`Alt+P`): anyone unlocked, no PIN, marked REPRINT and logged for the audit log.
  - **W1-01 follows W1-06:** the shop test prints real bills from a staging counter.
- **Why:**
  - One total on screen, on paper, in the bill code and in every payment.
  - A number taken only when the bill is saved can't leave a gap (POS-13, rule 6).
  - The Delux printer is a laser (HP LaserJet P1005), its bills print at the cash counter and its scanners read Code 39, so a signed QR adds nothing there yet (D-048).
  - A jammed shared printer must not stop the shop; a reprinted barcode can't collect cash twice because a handover is unique per bill.
- **Status:** Accepted (with the W1-06 plan, owner answers 1–4)

### D-094 Push sync: accept and flag, a counter pushes its own bills, restores heal themselves, SSE nudge, health on both sides (2026-10-28)
- **Decision:**
  - **Push** (`POST /api/sync/push`) sends up to 100 documents in sequence order with the counter's audit events and health; each document in its own transaction. An empty push is the start-up handshake. The contract is in the [sync spec](modules/sync/spec.md) §6.2.
  - **Refused only when a document can't be trusted or stored:** unsigned, a bad signature, a malformed payload, an id or number already taken by another document, a reference that isn't the tenant's, another device's document. **Everything else is accepted** and re-checked with `reviewSale` in `packages/domain`; what looks wrong becomes an exception: below the floor or past a limit without a covering approval, **figures that don't add up (accepted and flagged, owner answer 2)**, clock skew, made while revoked, a sequence gap.
  - **A counter pushes only its own documents,** verified with its own key. Re-enrolling a PC as a new counter while carrying its old bills is not built.
  - **Refused bills wait on the counter under *Needs attention*;** a manager's own PIN (`admin.devices`) sends one again (owner answer 4). Anyone may open the counter's health page (`Alt+S`).
  - **Gaps and restores heal themselves:** every answer lists each series' `through` and missing ranges, and the counter puts back what the server lacks from its 30-day copy.
  - **A revoked counter is told so** (`device_revoked`), stops selling and keeps its bills; **Re-enable** in the back office brings it back, and documents made in between are flagged (owner answer 3).
  - **SSE nudge:** `pg_notify` from every pulled table, one `LISTEN` connection in the API, `changes-available` at most every 2 s per tenant; the counter pulls on it and polls every 5 minutes while it is up. Caddy passes the stream unbuffered.
  - **Offline warnings** after 8 and 48 hours without reaching the server, per tenant, never blocking a sale (owner answer 1).
  - **Device health** on the counter and, for every counter, on the back office's Counters list; the SSE nudge and the Counters columns both stay in this task (owner answer 5).
- **Why:**
  - A completed sale is a fact (SYN-03, D-011): refusing one the counter computed wrongly would hide it; flagging it keeps it in the books and on the exceptions report.
  - Verifying with the pushing device's own key keeps the trust model simple until a PC must carry another counter's bills.
  - A restore must not lose the bills made after its point (SYN-05); the counters already hold them, so they put them back without anyone asking.
  - The owner and managers should see a sick counter before the day's reconciliation does.
- **Status:** Accepted (with the W1-07 plan, owner answers 1–5)

### D-095 Posting engine: posted in the accepting transaction, an order of record, suspense for bills that don't add up, Raast and bank transfer on HBL (2026-10-31)
- **Decision:**
  - **One pure engine** (`postSale` in `packages/posting`) posts live and in the rebuild; the database layer only loads and writes. Every accepted sale is posted **in the transaction that accepts it**, under a savepoint ([accounting spec](modules/accounting/spec.md)).
  - **A sale that can't be posted is still accepted** (SYN-03), with one `posting_failed` exception; the worker's catch-up posts it every minute until it works. The push answer to the counter doesn't change.
  - **Order of record:** a per-tenant lock (`posting_state`) runs a tenant's postings one at a time; `postings` keeps each one's sequence and **the settings it used** (accounts by role and by method, lock date, terms). The rebuild check replays that in memory from one snapshot; the rewrite is owner-only and refused on a locked period.
  - **Raast and bank transfer post to HBL** (owner answer 1). The tenant setup now applies a payment method's bank account from the spec (audited), so moving to another bank is a spec edit and a re-run; bills already posted stay where they were.
  - **An item sold before its cost is known posts at cost 0** and is flagged `no_cost` (owner answer 2).
  - **A bill whose figures don't add up is posted, with the difference on 1190 *Posting suspense*** (`SUSPENSE` role, owner answer 3).
  - **Negative stock** is flagged once, when a location's balance crosses below zero; never blocked (INV-03).
  - **A line's cost lives on its stock movement**; `sales_lines.unit_cost` is dropped (rule 3). Lines record their tax code (the item's or the tenant's default, `tax_codes.is_default`).
  - **No screens in W1-08** (owner answer 4): the check result and a trial balance are recorded in the plan; reports come with W1-18 and W1-20.
- **Why:**
  - Live and rebuilt ledgers can't disagree when they come from the same function and the same recorded settings.
  - A completed sale is a fact: a configuration gap or a bug must hold back its posting, never the sale or the counter.
  - Suspense keeps stock and cash right and leaves only the difference for the accountant; cost 0 matches how the migration treats items without a cost.
- **Status:** Accepted (with the W1-08 plan, owner answers 1–4)

### D-096 Customers and credit on the counter: three pulled datasets, the limit against balance plus unsynced, a per-counter offline cap, flagged on the server (2026-10-31)
- **Decision:**
  - **The counter pulls `customers`, `customer_accounts` and `customer_balances`** with only the columns selling needs (name, code, phones, city, tier, credit terms, balance); addresses, tax numbers, notes and payment terms stay on the server. A party that gets a customer account later is re-sent (a trigger touches its row). Phones are shown by their last four digits (owner answer 4) and never logged.
  - **Choosing a customer sets the bill's tier**; back to walk-in returns to the default tier (owner answer 3). A walk-in may leave a phone, stored normalized (`normalizePhone`).
  - **The limit** is checked against the pulled balance plus this counter's on-account bills the balance can't include yet (in the outbox, or accepted after the last complete pull started). Exactly at the limit is allowed; no limit (null, D-085) is never over.
  - **The offline daily cap** counts this counter's on-account sales to the customer **made while offline on the business day**, plus the bill (owner answer 1). Online, only the limit applies.
  - **Over either needs an approver's own PIN** with `pos.credit.over_limit` and a reason (*Customer will pay soon, Regular customer, Owner's instruction, Other*, owner answer 2), taken at finalize for that amount and recorded as a `credit_limit` or `offline_cap` override.
  - **The sale document stays v1** with additive, optional fields: the customer, the walk-in phone, the credit overrides and a `credit` block with the counter's view. Bills already in outboxes still parse.
  - **The server re-checks every on-account sale** with `reviewCredit` and its own balance (all counters), and flags `credit_limit_exceeded` or `offline_cap_exceeded`; it never refuses one (D-011, owner answer 6).
  - **Credit terms come from the legacy mapping file** (`partyCredit`) and the importer re-run until a back-office customer screen exists (owner answer 5).
- **Why:**
  - Credit sales must work offline (D-013) without letting one customer run up a debt no one approved.
  - Counters can't see each other offline, so the cap is per counter and the server, which sees all of them, is where a combined breach is found.
  - A customer's contacts are personal data: the counter keeps only what it needs to find them.
- **Status:** Accepted (with the W1-09 plan, owner answers 1–6)

### D-097 Cash desk 1: a desk is the POS app, the queue is pulled and nudged per branch, handovers are desk documents linked by bill number (2026-11-01)
- **Decision:**
  - **The cash desk is the POS app on a `cash_desk` device:** someone with `cash.handover.receive` lands on the Cash desk screen, `Alt+Q` switches to selling and back (the desk also sells, D-001).
  - **A session** opens with a float (`Z` document, posts nothing) and belongs to its cashier; only they take cash. **It closes without a count** in W1-10, by anyone with `cash.session.close`, showing the expected cash; the denomination close comes with W1-11 (owner answer 1).
  - **The queue is a pulled dataset**, `cash_queue` (the branch's bills with cash due, pending or of 7 days, no lines or customer), sent only to cash desks; **`queue-changed`** goes on its own channel to the branch's desks only, so counters aren't woken by every bill.
  - **Enter confirms the selected bill as shown; `E` corrects** the cash received first. The correction is kept on the handover, never on the bill.
  - **A scan selects a queued bill; a bill not in the queue is recorded from its code after Enter** (owner answer 2), with no sale id, and the server links it when the bill arrives.
  - **Refund payouts are built now** (`kind: payout`, `cash.refund.pay`), first used with returns in W1-13 (owner answer 3).
  - **A cash sale on the desk is handed over automatically** to the open session in the same local transaction; with no session it waits in the queue (owner answer 4).
  - **Handovers (`H`) are desk documents**, local-first like bills, matched to the bill **by number**: the server never refuses one for its bill (it waits for it), flags a different amount (`handover_amount_mismatch`), keeps a second one as `duplicate_handover` (never posted) and flags a cashier without the permission (`handover_not_permitted`). A bill's cash and its handovers are judged under a per-bill lock.
  - **Each handover posts `Dr CASH_DRAWER / Cr CASH_IN_TRANSIT`** (a payout the reverse) for its own amount, so the order it arrives in against its bill doesn't matter.
- **Why:**
  - One app keeps one local database, one outbox and one push for a PC that both sells and takes cash.
  - Pulling the queue reuses the change feed (rule 8) and works the same online and after a reconnect; a per-branch nudge meets the 5-second target without waking every counter.
  - Matching by bill number is what makes an offline scan work before the counter syncs; linking later, and posting the handover's own amount, keeps the books right whichever arrives first.
  - A stray scan must not record cash that can't be taken back: documents are immutable (rule 3).
- **Status:** Accepted (with the W1-10 plan, owner answers 1–4)

### D-098 Cash desk 2: collections and cash-outs are desk documents, the close is a blind count with the safe, the day is reconciled on request (2026-11-02)
- **Decision:**
  - **A collection (`R`) and a cash-out (`M`) are desk documents** like a handover: local-first, in the desk's outbox, pushed only by a cash desk, reviewed and never refused (rule 7). A collection is any active method except on account, with its reference; paying more than the balance is kept as an advance. A cash-out is an expense (by category), a supplier payment, a bank deposit, or a move **to or from the safe**; one above the expected cash asks for a second Enter.
  - **Each desk family has its own table:** collections in `payments` (direction `in`; the back office's receipts and payments join it later), every cash movement in `cash_movements`, **supplier payments included** (data model §6 had them in `payments`). The supplier ledger reads `party_ledger_entries`.
  - **The close is a blind count by denomination** (owner answer 2): the expected cash shows only after the count, on the desk and in its session bar. A variance needs a reason and **a manager's PIN, or *Acknowledge later*** in the back office (owner answer 1); never the session's own cashier. The server keeps an acknowledgement only when it allows it. **The variance posts when the close arrives**, acknowledged or not.
  - **What doesn't stay in the drawer goes to the safe with the close** (owner answer 3): the close carries what stays, and posts the rest `Dr CASH_SAFE / Cr CASH_DRAWER`; **1130 Cash in safe gets the `CASH_SAFE` role**. The next open's float is filled in with what stayed; a different float posts the difference to `CASH_SHORT_OVER` and is flagged `float_mismatch`. So 1110 equals the cash in the drawer after every count.
  - **`CashSessionV2`** carries the count; push still takes W1-10's `CashSessionV1` closes, as *not counted*.
  - **The day reconciliation is computed on request** (`reconcileDay`), never stored: *Final* only when the day is over, every active device has been heard from since with nothing older unsynced, no gap is open and no session of the day is open. With handover confirmation Required it lists the cash bills never handed over by salesman. The missing handovers are not raised as exceptions: the bills and handovers already say it.
  - **A desk pulls four more datasets** (`suppliers`, `supplier_balances`, `expense_categories`, `bank_accounts`), never their GL accounts or a supplier's contacts.
  - **Customer ageing at the desk waits for W1-20** (owner answer 4); the desk shows the balance and the last collection.
- **Why:**
  - One trust path for every desk document; a cashier's record is kept and judged on the server (D-011).
  - Seeing the target while counting nudges the count towards it.
  - Without the safe, the drawer's account would drift from the drawer every time the cash left it at night.
  - A report computed from the documents can't go stale when a counter syncs late.
- **Status:** Accepted (with the W1-11 plan, owner answers 1–5)
- **W2-22 (owner, 2026-11-30):** **the owner may acknowledge the variance of their own session** (`cash.variance.approve_own`); everyone else still can't. With nobody on the counter who may acknowledge, *Acknowledge later* is ticked (D-130).

### D-099 Hold and void: held bills stay on the counter per person, a void is its own document of family V, never after the handover (2026-11-03)
- **Decision:**
  - **A held bill is the open bill set aside on its counter** (`held_bills`), with an optional label, recalled only by the person who held it, at most 20 per counter, gone once its business day is over (04:00, owner answer 4). Never pushed.
  - **A void is a signed document of its own, family `V`** (`C03-V000001`, `SaleVoidV1`), in the outbox like every document; the bill is never changed (rule 3), keeps its number and prints again with a VOID band. A family of its own keeps the bill series gapless and gives the void the same push, idempotency and gap handling as every family. **`V` joins the families** of architecture §4.4.
  - **A bill is voided only on the device that made it** (owner answer 2), on its business day, with the PIN of someone holding `pos.void` and a reason (owner answer 5).
  - **Never after the cash handover, for any role** (owner answer 1, as D-002 and posting rules §4.4 say): after it, a return (W1-13). The Manager and Owner templates move from `same_day` to `same_day_before_handover`, and migration 0013 moves every role with `same_day`; the value stays valid and is judged the same. A desk's own cash bill is handed over at once, so it is corrected with a return.
  - **Before a void, the counter asks the server** whether the desk has the cash (`GET /api/sync/bills/status`, 3 s); offline it goes on with a warning. The server stores every void (rule 7) and flags `void_not_permitted`, `duplicate_void` and, for cash in the drawer for a voided bill, `cash_received_for_void` with which came first (D-059).
  - **The void's reversal swaps the sale's own posting** (source `sales_void`), and posts only once the bill has.
  - **A reissue is a new sale** with `reissueOf`, starting from the voided bill's customer, lines, prices and price approvals (owner answer 3).
- **Why:**
  - A printed, signed bill can't be edited, and a void decided offline must be a fact the server can't refuse.
  - Voiding after the cash reached the drawer would need the cash paid back at the desk; a return already does that properly.
  - The live check catches most leaks at the counter; the server catches the rest.
- **Status:** Accepted (with the W1-12 plan, owner answers 1–5)


### D-100 Return and exchange: one document of signed lines (V2 only for returns), refunds that add up, no legacy bills (2026-11-03)
- **Decision:**
  - **A return or exchange is an `S` document with negative lines** (D-006), written as **`SaleDocumentV2`** only when the bill has returned lines; a plain sale stays `SaleDocumentV1`, and push takes both. `kind` is derived: `return`, or `exchange` with sold lines too.
  - **One original bill per return** (owner answer 2); the return keeps that bill's customer. Replacement items follow every sale rule; a bill discount is on the sold lines only.
  - **A line returned in parts adds up to what was paid:** the refund for `k` of the `r` units left is the value left × `k` / `r`, half away from zero, and all that is left refunds exactly what is left (`refundFor`).
  - **The policy** (`returnNeeds`): the tenant's `return_window_days` (30), or the category's own window; non-returnable categories; approvals `return_permission`, `return_outside_policy`, `no_receipt_return`, one approver's own PIN covering them all, with the reasons *Regular customer, Manufacturer defect, Lost bill, Bought before go-live, Owner's instruction, Other* (owner answer 3).
  - **No receipt:** the counter suggests the lowest net price of the branch's last 90 days, else today's default-tier price; **the approver may set the price**, and the override keeps both. Cost back at the current average.
  - **Refunds:** cash at the desk (a payout in its queue, W1-10), credit to a customer's account (not counted as unsynced credit until the balance has it), or **by transfer** with a reference and the PIN of someone with `pos.override.approve` (override `refund_transfer`, owner answer 1); an even exchange takes no payment.
  - **No legacy bills** (owner answer 4): MIG-03 is dropped, and **D-030 is superseded in that part** (the masters and opening balances stay). A part bought before go-live is a no-receipt return; the manager checks the old bill in the read-only legacy system and sets the price; its number goes in the return's reference.
  - **Every counter pulls the branch's last 90 days of bills** (`bills`, `bill_lines`, `bill_payments`, SYN-01), pruned past 90 days; the pulled return lines say what came back already, so nothing is derived for it.
  - **The server never refuses a return** (rule 7): it judges it under the original bill's per-bill lock and flags `return_over_quantity`, `return_original_invalid`, `return_price_mismatch`, `return_not_permitted`. Stock comes back at the original line's cost (D-044), into Damaged for a defective line; a return posts only once its original has.
- **Why:**
  - One document keeps one number, one print and one cash movement for an exchange, and V2 only for returns keeps the pilot's sales untouched.
  - Refunding the share of what is left never drifts by a paisa, however a line comes back.
  - The legacy bills would have put a second kind of original through the lookup, the quantities, the review, the posting and the print, plus an importer step, for about a month's benefit.
- **Trade-off:** for about the first month after go-live, returns of pre-go-live parts need a manager's PIN, and nothing stops the same old part coming back twice beyond the manager's check of the legacy system.
- **Status:** Accepted (with the W1-13 plan, owner answers 1–5)


### D-101 Opening balances: a posted document, reconciled from the ledgers, the floor from cost on the counter, a throwaway pilot wiped before go-live (2026-11-04)
- **Decision:**
  - **The opening is a document** (`opening_balances` and its lines, migration 0015) posted by `postOpening` (source `opening`) like any other, so the ledgers stay rebuildable (rule 4): stock into Shop at the legacy cost (the latest valuation rate, else the cost price, else the opening rate, else none and `no_cost`), one AR or AP line and party entry per customer or supplier due on the entry date, the counted drawer and the bank statements, the balance to Opening balance equity (posting rules §7). The importer writes a **draft**, replaces it on a re-run, and posts it once (`pnpm legacy:opening … --post`); a posted opening is never changed (a trigger).
  - **The legacy figures are pure, golden-tested rules** (`tools/legacy-import/src/transform/opening.ts`); **which legacy document types add or take away stock is in the mapping file**, and an unmapped type stops the run after its report.
  - **The reconciliation report** (MIG-04) reads the tenant's own ledgers after posting, compares them with the legacy computation, the legacy running balance and the four legacy report totals the owner types in (owner answer 4), and lists the top 20 customers and suppliers for sign-off.
  - **The floor from cost** (CAT-06, D-092): `costFloor` = average × (1 + the category's margin), half away from zero, written by the posting layer as the synced `item_floors` whenever an average is set, and pulled by the counters. The counter's floor is the item's own floor, else this, else the list price.
  - **The pilot is throwaway** (owner answer 1): no cutover posting. Before the final run, `erp-tenant wipe-pilot` removes the shop's documents and everything derived from them (as erp_owner, one transaction, audited), keeps masters, staff, PINs and settings, and revokes the counters, which are cleared and enrolled again. **This is the one exception to rules 3 and 4, for pre-go-live data only:** refused while a counter has unsynced bills (rule 9) and once `erp-tenant go-live` has marked the shop live and set the lock date.
  - **Real data on production for the pilot** (owner answer 3): masters before 1 Dec and the pilot opening when its dump arrives, loaded from the owner's PC over an SSH tunnel as the app role. The task is built and rehearsed on the Dec 2025 copy (owner answer 2).
- **Why:**
  - An opening written straight into the ledgers would show up as a difference in every rebuild check.
  - A floor that moves with the average needs its own change feed (rule 8), and the item's own floor must still win.
  - The pilot's sales are already in legacy; netting them in the books would add a posting type, used once, for nothing the shop keeps.
- **Trade-off:** the wipe deletes finalized documents (rules 3 and 4) once, before go-live; and a part bought during the pilot comes back in January as a no-receipt return, like any pre-go-live part (D-100).
- **Status:** Accepted (with the W1-14 plan, owner answers 1–5)

### D-102 Opening stock from the legacy stock records, physical counts from the count sheet (2026-11-05)
- **Decision:** the opening's closing stock per item = `INV_Item.OpeningQuantity` ± the `INV_StockRecordTAB` rows up to the cutoff (their own `Quantity`, signed by document type in `opening.docTypes`), except physical-stock counts, which come from the count sheet's lines (`INV_PhysicalStockDetail.Quantity`, signed: a shortage is negative). Sale and purchase document lines are no longer summed; they still give the last purchase and the recent-sales report. The importer compares every item with the legacy Item Wise Closing Stock report when `out/<label>/legacy-closing.csv` (item, qty) is given, and reports each period and stock table's date range (`periods.csv`).
- **Why:** rehearsal 2 (2026 dump, 1 Jul to 5 Nov, against the owner's report as on 5 Nov 2026): this rule matches **all 20,163 items and the total of 45,224.5 units**. Summing the document lines gave 130,334.5 units, because legacy stores sale-line quantities negative; the stock records alone missed 45 items, because their physical-stock rows lose a shortage's sign.
- **Trade-off:** the opening now depends on legacy keeping a stock record for every stock document. The per-item comparison with the legacy report on each dump day is what proves that, so it is part of every rehearsal and the final run.
- **Status:** Accepted (owner, 2026-11-05). Replaces the quantity rule of D-101 and migration doc §4.1.

### D-103 Opening cost: valuation rate, else last purchase, else opening rate below Retail, else cost price (2026-11-05)
- **Decision:** an item's opening unit cost = the latest `INV_StockRecordTAB.ValuationRate` on or before the cutoff; else the last purchase rate in the period; else `INV_Item.OpeningRate` (legacy's carried-forward average), unless it is above the item's Retail price; else `INV_Item.CostPrice`; else the opening rate even above Retail; else none (`no_cost`). With the legacy report's Average Rate in `legacy-closing.csv`, the importer writes `cost-compare.csv`: each differing item, the legacy figure the report's rate equals (`report_zero`, `opening_rate`, `cost_price`, `last_purchase`, `unexplained`) and the value difference.
- **Why:** rehearsal 2 against the owner's Closing Stock report of 5 Nov 2026 (16,061 items in stock). The report values old stock (no 2026 purchase) at the opening rate: 863 items, where the cost price came first before. 81 items show a rate of 0 although 69 of them were bought in 2026 (LAMI001: 8 purchases at 7,500–7,800, checked with the owner); their last purchase is their cost. Two opening rates are above Retail and are typing errors (CLCD022: 8,000 against `CostPrice` 3,000 and Retail 3,950, checked with the owner). With this rule 15,976 items equal the report; the rest are those 81, the 2 typing errors and 2 items within Rs 25.
- **Trade-off:** our stock value is Rs 45.57 M against the report's Rs 45.27 M, on purpose (the 81 items the report values at 0). The owner reviews `cost-compare.csv` on each dump day.
- **Status:** Accepted (owner, 2026-11-05). Replaces the cost order of D-101 and migration doc §4.1.

### D-104 Catalog maintenance: legacy stays the master until go-live, only the owner prices, a price history (2026-11-06)
- **Decision:**
  - The back office maintains the catalog (W1-15): items, identifiers, vehicle tags, tier prices, the item's own floor and the category's floor margin, through `/api/catalog`, with the row version on every save (a stale save is refused with who saved in between). An item's code never changes; items are never deleted (dormant or discontinued).
  - **Until the shop is live (`tenants.go_live_at`, D-101), the legacy app is where items change** (owner answer 1): the importer is unchanged, the final import overwrites the catalog, and every catalog screen says so.
  - **Only the owner changes prices** (owner answer 3): `cat.price.edit` is no longer in the Manager template, and migration 0016 removes it from the Manager roles made from the template in every tenant. A manager adds an item without prices; the owner prices it.
  - **`price_history`** (migration 0016, CAT-07): every changed tier price and own floor with old → new, who, when and, when a price goes down, a reason from a fixed list (supplier price dropped, market price, slow stock, correction, other with a note; owner answer 2). Added to only.
  - A category's margin change re-writes its `item_floors` through `writeFloors` (`packages/posting`), in the same transaction.
- **Why:** one master at a time keeps the pilot simple; one person decides prices; the history answers "who changed this price and why".
- **Trade-off:** a price changed in the new back office before go-live is lost at the final import (the notice says so); managers can't fix a price without the owner.
- **Status:** Accepted (with the W1-15 plan, owner answers 1–4)

### D-105 Purchasing: receipts and returns as drafts posted once, the bill discount capitalized exactly, cash paid at the desk (2026-11-06)
- **Decision:**
  - **Goods receipts and purchase returns are typed as drafts** in the back office and **posted once** (rule 3; a trigger refuses any change after posting, the pilot wipe excepted, D-101). A draft has no number; posting takes `GR`, `PR` or `SP` + six digits from a per-tenant counter in the same transaction, so abandoned drafts leave no gap.
  - **A receipt can't be posted until its lines equal the bill total as printed** (PUR-02). The bill discount is spread over the lines' nets by largest remainder and capitalized into each line's exact value; the stock movement carries that value and the average is computed from it (`averageAfterValue`), so a rounded unit cost never shifts the books. Warnings (not blocking): a net cost more than 10 % off the last cost, Retail at or below the net cost.
  - **Cash purchases are paid by the cashier at the desk** (owner answer 1): the receipt puts the bill on the supplier's account and the desk's supplier payment (W1-11) pays it, so the drawer count stays right. A receipt can be marked paid by bank, posting the payment with it. A supplier payment by bank is its own document (`supplier_payments`, posted when made).
  - **A purchase return** goes out at the item's average; the supplier takes it back at the return's unit cost (offered from the receipt line's net cost); the difference goes to Purchase price variance (posting rules §5.2). Linked to a receipt, it can't return more than the line still has.
  - **Permissions** (owner answer 2): suppliers, receipts and returns with `pur.receive` (owner, manager, purchaser); payments by bank with `acc.payment.create` (owner, accountant). Return reasons (owner answer 3): damaged, wrong item, excess quantity, poor quality, price dispute, other with a note.
  - **Until go-live, purchases go into the legacy app** (owner answer 4); the purchasing screens say so, and anything entered here before then is removed by the pilot wipe.
- **Why:** the supplier's bill is what the shop checks against; exact values keep the stock ledger equal to the bills; one place handles cash.
- **Trade-off:** two steps for a cash purchase (receipt, then the desk), and a posted mistake is corrected by a return or a journal voucher, never an edit.
- **Owner review (2026-11-07):** a supplier is deactivated (only when nothing is owed) or, if never used anywhere, deleted (marked deleted); the forms open as dialogs; a receipt line takes the item's last purchase cost.
- **Status:** Accepted (with the W1-16 plan, owner answers 1–5)
- **W2-18 (owner, 2026-11-28): a supplier's bill is posted once.** A goods receipt can't be posted while another posted receipt of the same supplier has the same bill number, compared ignoring case and spaces (`billNoKey`; dashes and slashes still count). A draft with it still saves; another draft with it is only a warning; another supplier may use the same number. Post checks again under a lock per supplier (409 `bill_no_taken`). No database constraint: posted duplicates may already exist and posted receipts never change (rule 3). [Plan](modules/purchasing/plans/W2-18-bill-no-once.md).
- **W2-20 (owner, 2026-11-29): a new supplier's code is suggested,** `S0001`, `S0002`…, as a new customer's `C` code is (owner answer 4 to W1-22): one past the highest `S` number of any party, deleted and typed ones too. It can be changed before saving and never after; uniqueness across all parties is unchanged. [Plan](modules/purchasing/plans/W2-20-supplier-code.md).

### D-106 Item labels: the legacy 40 × 28 mm roll label, every piece of a receipt, a shop setting for the maker's barcode (2026-11-07)
- **Evidence:** the owner's photos and a legacy label PDF: a Zebra GX420t thermal-transfer printer with a roll of single 40 × 28 mm labels; on each label the shop's abbreviation (DCAC, Delux City Auto Corner) top left, the supplier's abbreviation top right, the item code as a Code 39 barcode with the code under it, and the item name on one line.
- **Decision:**
  - Labels print from the back office with the browser, one label per page of the roll, in the legacy layout. No A4 sheets (owner answer 1).
  - From a **posted goods receipt** (by its number, or its Print labels button): one label per piece received, the receipt's supplier abbreviation; an item sold in fractions gets one per line. A **relabel** of items picked on the items screen: one each, the last purchase supplier, else the default supplier. Every count and abbreviation can be changed before printing; nothing is stored about what was printed.
  - **The maker's barcode is a shop setting** ("label items that already carry the maker's barcode"). Off (a new shop's default, CAT-08), an item with a barcode other than its own code starts at 0. **Delux: on**, the shop labels every piece (owner answer 4).
  - The template (size, margin, shop abbreviation, the name, the maker's-barcode setting) lives in `tenants.settings.labels`, changed by the owner only (`admin.settings`, owner answer 5).
  - A code Code 39 can't carry is listed and not printed.
- **Why:** the shop keeps its labels and scanners as they are; another shop that relies on the maker's barcode doesn't waste labels; the browser prints the way the bill already does (D-055).
- **Trade-off:** the browser's print dialog must be set once per PC (the label printer, margins none, scale 100 %); printing straight to the Zebra without a dialog would need a local helper.
- **Status:** Accepted (with the W1-17 plan, owner answers 1–5). The name's cut and the relabel's abbreviation amended by D-142.

### D-107 Stock operations: the storekeeper drafts, the owner or manager posts; the owner approves large losses; receiving per route (2026-11-08)
- **Context:** W1-18 (INV-04, INV-05, INV-07). Delux's Godown is in the same building as the shop; other shops keep stock elsewhere.
- **Decision:**
  - **Transfers:**
    - The purchaser/storekeeper (`inv.transfer`) types a transfer as a draft. Only the owner or the manager (`inv.transfer.post`, new) posts it (owner answer 2).
    - Each route (from → to) is either "moves at once" (the default) or "needs receiving", an owner's setting (`transfer_routes`, owner answer 4).
    - On a route that needs receiving, posting **sends** the stock into the branch's **In transit** location (new location kind `transit`, never sellable, one per branch). **Receiving** moves what arrived into the destination.
    - A shortfall becomes a loss adjustment out of In transit (reason *lost*), under the same approval rule.
  - **Adjustments:**
    - Adjustments are the owner's and the manager's (`inv.adjust`).
    - When the losses at the average come to more than the shop's limit (`tenants.settings.inventory.adjustmentApprovalLimit`, default Rs 10,000), and the poster can't approve (`inv.adjust.approve`, new, the owner only), it waits: stock and books don't move.
    - The owner approves it (it posts) or sends it back to a draft with a note. Gains never wait (owner answer 3).
  - **Postings:**
    - A transfer step moves stock at the item's average with no journal (posting rules §5.4).
    - An adjustment posts its net value against `INVENTORY_ADJUSTMENT` (§5.3). Each step is its own posting (`stock_transfer`, `stock_transfer_receipt`, `stock_adjustment`) and replays in a rebuild.
  - The adjustment reasons are the owner's list: found, lost / missing, broken / damaged, theft, count correction, write-off (damaged goods, only out of Damaged), other with a note (owner answer 1).
- **Why:**
  - A transfer is recorded when the goods move, but stock changes only on a responsible person's post.
  - A mistyped loss can't reach the books unseen.
  - A setting per route can't be picked wrongly on each transfer.
  - The same code serves a shop whose store is down the road.
- **Trade-off:**
  - Drafts can pile up unposted; the transfers list shows them first, and Transfer needed shows what that costs the Shop.
  - A route that needs receiving leaves stock invisible to both ends until it is received; the On the way list shows how long.
- **Status:** Accepted (with the W1-18 plan, owner answers 1–4)

### D-108 Back-office accounting: the accountant keeps the books, reversal is the only correction, one lock date that only the owner moves back (2026-11-08)
- **Context:** W1-19 (ACC-04, ACC-05, ACC-06, part of ACC-07). The legacy app entered customer receipts as journal vouchers and had no period lock.
- **Decision:**
  - **Who:** an Accountant login plus the owner keep the books (customer receipts, expenses and transfers by bank or the safe, journal vouchers, locking months). The manager gets no accounting; until Delux has an accountant, the owner does it (owner answer 1).
  - **Documents:** a customer receipt by bank (`CR`), an expense from a bank or the safe (`EX`) and a transfer between banks, wallets, card settlement and the safe (`FT`) post when saved. A journal voucher (`JV`) is a draft, then posted, with **no approval step** (owner answer 2).
  - **A voucher can't touch the accounts the system keeps:** `INVENTORY`, `CASH_DRAWER`, `CASH_IN_TRANSIT`. The party is required on AR/AP lines and refused elsewhere.
  - **Corrections are reversals only:** Reverse on any posted back-office money document or voucher (supplier payments by bank included) writes a journal voucher that swaps its journal and reverses its party entries, at most once.
  - **Fees on transfers:** a transfer takes optional charges with an expense category, so a card settlement or a bank fee posts in one entry (owner answer 6; replaces D-057 point 3).
  - **Periods** are computed from `fiscal_year_start_month`, not stored; `tenants.lock_date` is the only record. The accountant or the owner moves it forward to the end of a month that is over, after a checklist of what still looks open; **only the owner moves it back**, with a reason, audited (`acc.period.reopen`, owner answer 5). The first lock fixes the start month (D-035).
  - **Back-office documents dated on or before the lock date are refused** (purchasing and stock included); counter documents still post on the first open date (posting rules §1.6).
  - **Account balances and the account ledger** come now, for the owner and the accountant (owner answer 3); the other financial reports stay in Wave 2.
  - **The accountant adds accounts and expense categories** (`acc.chart.edit`); banks and wallets stay a setup job (owner answer 4).
- **Why:** each kind of money movement posts the same way every time; the books, the stock ledger and the drawer can't drift apart through a voucher; a closed month stays closed unless the owner says otherwise.
- **Trade-off:** a typing mistake costs a reversal and a new entry instead of an edit; a voucher needs no second pair of eyes, so the owner relies on the list and the audit log.
- **Status:** Accepted (with the W1-19 plan, owner answers 1–6)
- **W2-21 (owner, 2026-11-29): each money document on its own page.** The Money page gave way to *Customer payments* (Sales), *Supplier payments* (Purchasing), *Expenses*, *Transfers* and *Journal vouchers* (Accounting), each with the cash desk's records of its kind, read only (D-129). The forms, reversal and the lock date are unchanged; a desk record is never reversed here. [Plan](modules/accounting/plans/W2-21-money-pages.md).

### D-109 Customers in the back office: managers add them, only the owner sets tier and credit, codes `C0001`, deactivate only at zero (2026-11-09)
- **Context:** W1-22 (POS-05, POS-07, CAT-04, PUR-01, ACC-03). A new shop had no way to get customers: only the legacy import and the e2e seed created them. W1-09 left them to the mapping file "until a back-office customer screen exists" (D-096).
- **Decision:**
  - **A back-office Customers screen** on the existing `parties` + `customer_accounts`: list and search with balances, add, edit, deactivate, delete one never used, and the customer's ledger, read only (owner answer 7; ageing stays in W1-20). No new table and no change to the pull: the W1-09 datasets and nudge carry every change to the counters.
  - **Who** (owner answers 1, 2): **`cust.edit`** (owner, manager, accountant) adds and edits customers; **`cust.terms.edit`** (owner only) sets the price tier and credit terms, as only the owner changes prices (D-104). Migration 0020 grants `cust.edit` to the Manager and Accountant roles made from the templates.
  - **A new customer** (owner answer 3) starts on the default tier with credit off; credit on needs a limit or *No limit* ticked on purpose; the offline cap starts at Rs 25,000 (PRD Q6), one constant in `packages/domain`. Phones are stored normalized (`normalizePhone`).
  - **Codes** (owner answer 4): suggested `C0001`, `C0002`…, editable, unique across parties ignoring case, never changed after saving; legacy codes are numeric, so they never collide.
  - **Deactivate only at a zero balance**; a customer who owes has their credit turned off instead. **Delete** only a customer never used anywhere, marked deleted; a party that is also a supplier loses only its customer account (owner answer 5).
  - **Before go-live** (owner answer 6), imported customers show a notice that the next import overwrites changes made here; new customers are never touched by an import.
  - **A supplier can be made a customer** too, on the same party (owner answer 8, PUR-01).
  - **No customer creation at the counter** for now (owner answer 9): the walk-in phone covers it until a later task.
- **Why:** a shop must be able to start selling on account without the importer; the money-at-risk fields stay with the owner; an open balance stays collectable at the desk.
- **Trade-off:** a manager's new customer can't buy on account until the owner sets their terms; until go-live, imported customers are still changed in the legacy app or the mapping file.
- **Status:** Accepted (with the W1-22 plan, owner answers 1–9). Amends D-096: the back office now sets credit terms; until go-live, imported customers' terms still come from the mapping file.

### D-110 Reports read the ledgers on request; exceptions are reviewed, never changed; Trace a bill and Send diagnostics for support (2026-11-10)
- **Context:** W1-20 (RPT-01, RPT-03, RPT-04, RPT-05, RPT-06, RPT-10, PLT-12). The facts are already on the server: sales, payments, overrides, voids, returns, exceptions, stock and cost, party ledgers, handovers, sync attempts and device health. Only the counter's diagnostic log never leaves it.
- **Decision:**
  - **Reports are read only and computed on request** from those tables, inside `withTenant`; nothing is stored. The register's totals and the ageing buckets are pure functions in `packages/domain`, golden-tested.
  - **Who** (owner answer 1): every report needs `reports.view` (owner, manager, purchaser, accountant); cost and value also need `cost.view`, left out by the API, not only the screen. **Trace a bill** needs `support.trace` (new: owner). Cashiers and salesmen see no reports.
  - **Dates** (owner answer 2): today by default, one branch, a range of up to 92 days, Download CSV on every report, no PDF.
  - **The sales register** (owner answer 3): every finalized bill, returns and exchanges netted; voided bills listed struck through and left out of the totals; totals by salesman, counter and tender.
  - **Ageing** (owner answer 4): by due date in five buckets (not yet due, 1–30, 31–60, 61–90, over 90 days overdue), credits applied to the oldest debit first; the totals equal Accounts receivable and Accounts payable.
  - **Exceptions** (owner answer 5): the owner or manager marks one reviewed or dismissed, with a note (`exceptions.review`, new), audited; the exception itself never changes. The open high-severity count shows on the home screen.
  - **Send diagnostics** (owner answer 6): a manager, after a PIN, sends the counter's last 5,000 log events and its health snapshot, device-signed; kept 30 days in `device_diagnostics` (new, forced RLS, not synced), shown on the device's page and in Trace a bill.
  - **Stock** (owner answer 7): on hand now, valued at average cost (an item without a cost counts 0, as posting does); stock at a past date waits for Wave 2.
- **Why:** one source of truth (rule 4), so a report can't disagree with the books; support can follow a bill from the counter to the books without asking the shop what happened.
- **Trade-off:** no stock at a past date, no PDF and no financial statements (trial balance, profit and loss, balance sheet, cash book: ACC-07, Wave 2) before go-live; reports on a long range are slower than stored summaries would be, hence the 92-day cap.
- **Status:** Accepted (with the W1-20 plan, owner answers 1–7).

### D-111 No void once money has reached the shop; a refund waits for its bill's payment; cash taken for a voided bill is given back at the desk (2026-11-11)
- **Context:** W1-23, found in the owner's staging checks of W1-12. An offline clash (`cash_received_for_void`, D-059) left *Cash in transit* below zero with no way to settle it; a bill paid by JazzCash was voided like an unpaid one, so the refund sent back left the shop with no record; and a bill not yet paid at the desk could be returned and its refund paid before the bill.
- **Decision:**
  - **A void is only for a bill whose money hasn't reached the shop** (widens D-099's *never after the cash handover* to every method). Before a void the counter checks each payment part: the desk's cash with the server (offline, or with no answer in 3 s, it asks *Has the customer already paid for this bill at the cash desk?*); a bank, wallet or card part always by asking, online too (*Has the shop's JazzCash account received Rs 400 for this bill?*), since the system can't see those accounts; on account asks nothing. Nothing arrived → void; everything arrived, or only the desk's cash still to come → a return; a bank, wallet or card part not received while another part arrived → stop until the customer completes it. One pure rule, `voidOrReturn`, golden-tested, used by the counter and the server; the void records each answer and who approved it (`SaleVoidV2`).
  - **Returns of unpaid bills:** on the bill's own day, a return of a cash bill not yet paid at the desk is sent to the void instead; and the desk never pays out a return's refund while its original bill is pending in its queue (*Collect … first*). Offline the desk can't link a refund slip to its bill (Code 39 carries only the return's number and amount), so it pays out, and the server flags `refund_before_payment`, settled by itself if the bill's handover arrives later.
  - **Cash taken for a voided bill is given back at the desk** (a cash movement of kind `void_cash`, `Dr CASH_IN_TRANSIT / Cr CASH_DRAWER`), with the owner's answers: the session's cashier with `cash.refund.pay` **and the PIN of a `pos.void` holder who is never the session's cashier** (1); always the full amount taken (2); the server then marks `cash_received_for_void` reviewed with a note naming the approver, which can be reopened (3); at any desk of the branch, on any later day, while the session is open, dated the day it happens (4).
- **Why:** a refund must be recorded where the money really went; a void only undoes a bill that never brought money in. The give-back is the only way *Cash in transit* and the drawer agree again after a clash, and the second PIN stops a cashier and a salesman together from voiding a paid bill and taking its cash.
- **Trade-off:** a void of a bill with a JazzCash, card or bank payment always asks a question; the voided bill's cash isn't used for its reissue in one step (the reissue is collected from the queue as usual); an early refund isn't blocked offline, only flagged after sync; handover confirmation stays **Required** for Delux (D-049).
- **Status:** Accepted (with the W1-23 plan, owner answers 1–4). Amends D-099.

### D-112 The shop's name and bill header are the owner's once the shop exists (2026-11-13)
- **Context:** W1-25, found after the Wave 1 release: production still said *Delux Autos* (the shop is *Delux City Auto Corner*) and the bill header was empty, and nothing after setup could change either. D-083's setup never overwrites a live shop, and reported every difference from the spec as drift.
- **Decision:**
  - **The owner sets them in the back office** (Shop → *Shop and bill*, `admin.settings`): the shop name (`tenants.name`), the branch's address, phone and up to 3 extra header lines (`branches.receipt_header.lines`), and the bill's policy line (the default print profile's `template_options.policyText`; empty = the default). Each line up to 60 characters, to fit the A5 bill (owner answer 2). One audited transaction; the counters and the cash desk pull and print it from their next sync.
  - **The header's order is one rule,** `billHeaderLines` in `packages/print` (address, phone, extra lines, then the profile's own `headerLines`), used by the counter, the cash desk and the back office's preview.
  - **Setup no longer reports these fields as drift.** A spec still gives a new shop its first name and header; after that they're the shop's. The branch's own name, the legal name and the rest of the print profile are still compared with the spec.
  - **Bills already printed don't change;** a reprint prints the header as it is now (the header isn't part of the bill's data, rule 3).
- **Why:** the name and header are what customers see on every bill, and the shop changes them (a new phone, a new line) without support or a release.
- **Trade-off:** the spec in git can differ from a live shop's name and header without anyone being told; the audit log is the record of what changed. The shop code (`delux`) and the POS origin never change (D-065).
- **Status:** Accepted (with the W1-25 plan, owner answers 1–3). Amends D-083.

### D-113 No go-live notices in the back office (2026-11-15)
- **Context:** until go-live the back office showed a notice on the catalog, imported customers, purchasing, stock and accounting screens: items and imported customers still change in the legacy app (the next import overwrites them, D-104, D-109), and purchases, stock movements and accounting entries made here are practice, removed by the pilot wipe (D-105, D-107, D-108). After the W1-26 release review the owner found the box repeated something they already know.
- **Decision:** **remove the notices from every screen, for everyone** (owner, 2026-11-15). The rules themselves don't change: the final import still overwrites the catalog and imported customers, and the pilot wipe still removes practice documents. The `live` flag stays in the lookups; no screen uses it now.
- **Why:** the owner runs the back office and knows the rules; the box took space on every screen.
- **Trade-off:** staff who use the back office during the pilot (1–31 Dec) aren't warned on screen. The owner tells them before the pilot (go-live checklist): items and imported customers still change in the legacy app, and back-office purchases, stock movements and accounting entries are practice until go-live.
- **Status:** Accepted (owner, 2026-11-15). Amends D-104, D-105, D-107, D-108 and D-109 (the notice parts only).

### D-114 The back-office frame: a side menu in groups that open and close, and a slim top bar (2026-11-14)
- **Context:** W1-28. Since W1-04 the back office followed the Tijara prototype's frame: a top bar with the brand, the signed-in name and Sign out, and a flat side menu with every group's heading and every entry always showing. One entry per task later, it held 28 links under 8 headings, two of them with one link each, and the setup screens spread over three groups. The owner asked for a minimal, modern frame and agreed the look from a mockup (2026-11-14).
- **Decision:**
  - **Seven rows:** Customers, Catalog, Purchasing, Stock, Accounting, Reports and **Settings** (Staff, Counters, Shop and bill, Stock settings; it replaces *People* and *Shop*). A group opens and closes; the current screen's group opens by itself. A group with one entry the person may open is a direct link.
  - **A full-height sidebar** with the brand on top, which **folds into a rail** of icons with flyouts; narrow windows always show the rail. Open groups and the fold are remembered in the browser only.
  - **The top bar** holds where you are (the menu's group and entry) and **a search for screens** (Ctrl K; screens only).
  - **The account sits at the foot of the sidebar** (avatar, name, username). Its menu opens beside the sidebar with **theme buttons** (System · Light · Dark; System only until the switcher, PLT-13) and **Sign out**.
  - **The first screen after sign-in** is still the first one the person may open, now in the new order: Customers for an owner or manager.
  - **Colours, fonts and building blocks stay** (D-066, D-067): the prototype's tokens, shadcn/ui on Radix, Lucide icons. Only the frame departs from the prototype.
- **Why:** the menu reads at a glance and keeps the working group in view; wide tables get room back from the rail; the search reaches any screen by name with groups closed.
- **Trade-off:** a screen in a closed group is one click further away than before. Each person's open groups and fold are per browser, not per user, and are lost when browser data is cleared. The shop's name is not in the frame yet (the API's `/auth/me` doesn't return it); it comes with the theme switcher (PLT-13), whose buttons are already in the account menu.
- **Status:** Accepted (owner, with the W1-28 plan, answers 1–3). Amends the W1-04 layout; its menu rule (owner answer 4: only screens that exist and that the person may open) is unchanged.

### D-115 A release merged in shop hours is queued on the server and switched by its own timer at 20:05 Karachi (2026-11-14)
- **Context:** W1-29. A production release merged between 10:00 and 20:00 waits for `deploy.yml`'s schedule (every hour 20:17–03:17, D-080). GitHub ran that schedule once or twice a night, never before 23:26 Karachi and as late as 08:06 (40 runs, 24 Oct–14 Nov). PR #172, merged 16:22 on 14 Nov, was still not deployed at 22:46 and was started by hand at 22:50.
- **Decision:**
  - **At merge time CI builds or reuses the images, loads them, and queues the release** on the server (`erp-deploy queue prod <tag>`, with the `infra/app` bundle). Nothing running changes.
  - **A systemd timer on the server** (`erp-release.timer`, 20:05 Karachi, retried hourly to 03:05) runs `erp-deploy release prod`: the same migrate → start → health check → rollback code as `deploy`, then the **public HTTPS check from the server**, rolling back if it fails. `release` does nothing between 10:00 and 20:00 itself, and the deploy key can't start it.
  - **A failed release isn't retried;** the newest queued release replaces an older one; any prod deploy clears what is waiting. Admins can `cancel` a waiting release on the server.
  - **Reporting:** Grafana alerts to Slack from a textfile metric (release failed or rolled back: critical; still waiting after 20:30: warning), and `deploy.yml`'s schedule becomes **one morning check (08:17) that never deploys** and fails if a release is waiting or the last one didn't end `ok`.
  - **Outside hours and "Run workflow" with force are unchanged:** CI deploys at once, with its check from the internet.
- **Alternatives:** more or denser GitHub schedules (GitHub drops them in busy hours); an external cron calling `workflow_dispatch`, or the server calling GitHub (a token stored outside GitHub, or on the server); a sleeping job or environment wait timer (6-hour limit; wait timers need a paid plan, D-087); keeping the old schedule as a second deployer (two clocks that may switch production).
- **Why:** the server's clock is exact; GitHub's schedule is best-effort. Everything slow or risky (build, upload) happens at merge time, and the switch at 20:05 runs code every staging deploy has already exercised.
- **Trade-off:** no GitHub run shows the 20:05 deploy; its result is in `releases.log`, Grafana and Slack, and the morning check emails if it failed. The check from the server can't see the Hetzner firewall or outside routes; the Grafana uptime checks (every 5 minutes, two probes) cover those. Production may now switch at 20:05 instead of 22:00 (D-075) or 20:17 (D-080).
- **Status:** Proposed (with the W1-29 plan). Supersedes the deferred-deploy schedule in D-075 and D-080; amends D-063 (how "a merge during hours waits until after closing" is done, not the window).

### D-116 Every remaining report is built before go-live, the modern way, in four tasks (2026-11-18)
- **Context:** the owner wants every report a modern ERP has, before go-live, and not only the Wave 1 ones (RPT-01 to RPT-06, RPT-10, built in W1-11 and W1-20). The legacy app's reports, shared as samples, answered what each one is for: its *Item Order Register* is the reorder list (at or below the minimum, order up to the maximum), its supplier *ageing* shows balances at past dates rather than overdue buckets, and its trial balance doesn't balance because the legacy books keep no stock account (its income statement works profit out from opening and closing stock). The rest of Wave 2 isn't started.
- **Decision:**
  - **Pull the reports forward from Wave 2, alone:** ACC-07 (trial balance, profit and loss, balance sheet, account ledger, cash book), RPT-07 to RPT-09, the list part of PUR-07 (the reorder list; POs stay in Wave 2), and new requirements RPT-11 to RPT-17 (day book and expenses, stock ledger, stock at a date and its movement, inventory analysis, sales over time, partner ledger and statement with the balance trend, control reports). The catalog is in [the reports module](modules/reports/README.md).
  - **Four tasks**, each with its own plan and PR (owner answer 1): W2-01 the report frame and the financial statements; W2-02 stock; W2-03 sales and purchase analysis; W2-04 customers, suppliers and control.
  - **All of it by go-live** (owner answer 2, against the recommendation of the 14 core reports first and the analysis extras in January). Inside each task the reports the shop uses today come first and the new analysis last.
  - **Modern, not legacy copies** (owner, 2026-11-18): one frame for every report (filters with presets, key figures, a sortable and searchable list, drill-down to the account, item, party and document, CSV and a print layout). The legacy samples (`legacy_reports/`, personal data, never committed) give meaning and numbers only.
  - **History** (owner answer 3): 2026 stays in the legacy app, kept read-only for look-ups for 3–6 months; no history import (D-100 stands). Every report starts from the opening balances of 1 Jan 2027.
  - **Dates** (owner answer 4): lists of documents or lines (registers, ledgers, the day book) up to 92 days, as D-110; summaries up to a year, with a comparison period; statements and stock at a date "as on" any date. Amends D-110's cap for summaries.
  - **Output** (owner answer 5): Download CSV and a print layout on every report; PDFs come from the browser's *Save as PDF*. No server-made PDF, no Excel file.
  - **Who** (owner answer 6): as D-110 and W1-19: financial reports need `reports.financial` (owner, accountant), the others `reports.view`, and cost, value and profit `cost.view`, left out by the API. Cashiers and salesmen see no reports.
  - **Our books won't match the legacy trial balance or income statement** and aren't compared with them: they reconcile item by item and party by party at cutover (W1-14).
- **Why:** the reports are how the owner runs the shop and checks the new system in its first month; they read the ledgers that already exist (D-110), so they need no new posting and don't touch the counter or sync.
- **Trade-off:** about 12 days of report work between 23 Nov and the go/no-go on 18 Dec, with little slack beside the pilot (from 1 Dec) and the cutover rehearsals. If time runs short the last items of each task (inventory analysis, sales over time, control reports) slip into January; nothing that the shop's books depend on does. The rest of Wave 2 (POs, repricing, cycle counts, custom roles, the theme switcher) waits.
- **Status:** Accepted (owner, 2026-11-18, answers 1–6); answer 2 **against recommendation**. Amends D-110 (the 92-day cap, for summaries) and PRD §6.8 and §8 (the reports' wave). The W2-01 plan was accepted the same day with every recommendation in its questions 1–7 (a Reports home, the multi-step profit and loss, comparisons with the previous period, a cash flow statement last in W2-04); issues [#176](https://github.com/fahadhussain2/Cloud-ERP-and-POS-System/issues/176) to [#179](https://github.com/fahadhussain2/Cloud-ERP-and-POS-System/issues/179). The W2-02 plan was accepted the same day: stock reports start from go-live with no legacy sales summary (its question 1, against recommendation; answer 3 stands), the books' value for stock everywhere, and questions 3–8 as recommended. The W2-03 plan was accepted on 2026-11-19, all six questions as recommended; its answer 4 widens answer 4 here for one report: **purchase and sale rates may cover up to a year**, since it lists the lines of one item or one party. W2-03 was built the same day. The W2-04 plan was accepted on 2026-11-19, questions 1–7 as recommended: **the partner ledger may also cover up to a year** (one party's documents), overdue means more than N days past due (30 by default) while customers have no terms, user activity is for the owner only (`admin.users`), and the cash flow is direct, month by month. Its question 8 **against recommendation**: the built reports (W1-11, W1-20) move onto the frame in W2-04 if time allows, after the cash flow; otherwise after go-live. W2-04 was built the same day; the move follows in its own PR.

### D-117 Back-office documents are dated by the shop's business date, never after it (2026-11-19)
- **Context:** the counters date a bill with the business date (local date with a 04:00 cut-off, GLOSSARY). The accounting forms already took that date from the API (W1-19), but the goods receipt, purchase return, supplier payment, transfer and adjustment forms took the browser's calendar date, and the API accepted any date for them. Between 00:00 and 04:00 Karachi a receipt was dated a day ahead of that night's bills, and stock "as on today" (W2-02) left it out until 04:00. Found during W2-02.
- **Decision:**
  - **Every back-office document form defaults to the shop's business date**, sent by the API in the purchasing and inventory lookups (`today`, from `shopDay`), as the accounting lookups already do; no form reads this browser's calendar (owner answer 1 to W2-05).
  - **A purchasing or stock document dated after the business date is refused on post** (`date_in_future`, with the business date), and the date fields go no later than it; drafts keep any date (owner answer 2). D-108 already said back-office documents are never in the future; now purchasing and stock check it too.
  - **The supplier's bill date** defaults to the business date too, with no new check: it is what the supplier's paper says (owner answer 3).
  - **The default is read when a screen opens**; a screen left open across 04:00 keeps its date, and the API checks again on post (owner answer 4).
  - **Report screens start on it too** (owner, 2026-11-19): the day reconciliation on the business day before, the cash variance on the 7 days up to it, the registers, exceptions and ageing on it, from `GET /api/shop/today`. On the report frame (W2-04 answer 8) their dates stay in the address but are never remembered, so they still start on it; a preset or another filter is remembered as on every report (W2-01 answer 6).
  - The lock date and the fiscal year are unchanged: a document typed after midnight lands in the same month and year as that night's counter bills.
- **Why:** one shop day for the counters and the back office, so stock, the books and the reports agree at any hour; a mistyped year can't post into the future.
- **Trade-off:** a draft dated ahead must be re-dated before it posts; the counters are not affected (they are never refused, rule 7).
- **Status:** Accepted (owner, 2026-11-19, the W2-05 plan's answers 1–4 as recommended). Amends D-108 (dates of purchasing and stock documents).

### D-118 An owner's dashboard is the back office's first screen, built from the reports' own figures (2026-11-20)
- **Context:** the back office has no home page: after sign-in it opens the first screen the person may open (D-114), and the owner checks the shop by opening several reports one by one. The owner asked for a modern, minimal dashboard with charts and agreed its design on a clickable prototype (2026-11-20), choosing layout A, *today first*, over an *attention first* layout.
- **Decision:**
  - **For the owner only:** a new permission, **`dashboard.view`**, that only the owner role holds (its `*`). The dashboard is the **first row of the menu and the owner's first screen** after sign-in. Everyone else keeps today's first screen; with custom roles (Wave 2) the permission can be given to others.
  - **A period switch** (Today · 7 days · 30 days) for sales and profit, compared with the same time before. Balances (cash, bank, what customers owe, what the shop owes suppliers, stock) always show **the position now**; expenses and net profit show **this month**.
  - **What it shows:**
    - **Five key figures in one row:** net sales, gross profit (margin beside the change), cash, bank and what customers owe. Each card has an icon, the figure and one change chip, plus a coloured strip on the left that the card's rounded corners clip.
    - **Cards, each opening its report with the same filters:**
      - the sales trend;
      - what needs attention;
      - busy hours;
      - top categories;
      - discounts, returns and voids;
      - where this month's gross profit went (a donut);
      - what customers owe us (no ageing; the biggest balances);
      - what the shop owes suppliers;
      - stock;
      - best-selling items;
      - salesmen.
  - **Every figure is the report's figure:** one read endpoint composes the report queries the reports already use (D-110). It adds no tables and no posting, and caches nothing.
  - **Charts stay ours:** the W2-03 SVG components plus a donut, with no chart library. Colours are theme tokens checked with the dataviz validator in both modes.
- **Alternatives:** a dashboard for every role with its own cards (the owner wants it for themself only); an *attention first* layout; sparklines on the key figures, ageing on what customers owe, and a payment-method split (each tried on the prototype and dropped by the owner).
- **Why:** the owner sees the day, the money and what needs them on one screen, and each figure opens the report that explains it. Since the figures come from the same queries, the dashboard can't disagree with the reports.
- **Trade-off:** one more endpoint that reads much of the shop's data on every load (timed in the plan). Other roles get nothing new until custom roles exist.
- **Status:** Accepted (owner, 2026-11-20): the design on the prototype, and the [W2-06 plan](modules/reports/plans/W2-06-owner-dashboard.md) with its questions 1–6 as recommended (cash = drawers, safe and cash in transit; bank = bank and wallet accounts; Today compared with the same weekday last week to the same time; *unusual* at 1.5 times and at least 3; the donut names the two biggest expenses and shows a loss in red; a counter needs attention after 10 minutes unseen with its session open; figures re-read every 5 minutes while visible). Issue [#198](https://github.com/fahadhussain2/Cloud-ERP-and-POS-System/issues/198). Amends D-114 (the first screen after sign-in, for the owner).

### D-119 The repository is public, so CI runs free on GitHub's machines (2026-11-21)
- **Context:** on 20 Nov 2026 GitHub stopped starting jobs: the free plan's 2,000 Actions minutes a month for private repositories were used up (1–20 Nov: about 1,845 minutes counted, 1,780 of them CI; about 2,770 a month at that pace). A CI run takes 14–18 runner-minutes, not the 4 W0-02 planned. Paid minutes are out (D-087).
- **Decision:** the owner made the repository **public** (2026-11-21). Standard GitHub-hosted runners are free and unlimited for public repositories; CI and deploys are unchanged.
- **Alternatives:**
  - **Runners on the owner's PC** ([plan](modules/devops/plans/ci-runner-on-pc.md)): built and tried in PRs #203 and #204, then dropped and reverted. GitHub ran jobs there while its own machines were blocked, but the laptop's CPU pushed timing-sensitive tests past their limits, and its connection (about 330–415 KB/s) broke downloads.
  - **Trimming CI** (reuse a pull request's checks after its merge): about 350 minutes a month saved, still over 2,000 at this pace.
  - **Waiting for each month's reset:** no CI or deploys for the rest of a busy month.
- **Why:** free, unlimited and fast, with no change to how CI works.
- **Trade-off:** the code, docs and full git history are readable by anyone. Before going public the history was checked for committed dumps, reports and `.env` files (none); a full secret scan of the history followed (result in the plan). Pull requests from forks need the owner's approval before their CI runs (GitHub's default for first-time contributors), and they never get the repository's secrets.
- **Status:** Accepted (owner, 2026-11-21). Supersedes the PC-runner plan; amends W0-02's minutes risk.

### D-120 Each back-office user's theme is kept on the server, System by default; paper always light (2026-11-21)
- **Context:** PLT-13 and D-067 asked for Light / Dark / System per user in the back office; the account menu showed the buttons, System only, since W1-28. The owner reviewed a prototype of both themes on 21 Nov.
- **Decision:**
  - Each person's choice is kept **on the server** in `erp.user_settings` (tenant RLS; **not synced, not audited**, so `erp.users` and the counters are untouched), returned by `/api/auth/me` and saved with `PUT /api/users/me/settings`. No row = **System**, for new and existing users.
  - A **copy in the browser** opens the page, and the sign-in screen, in the last theme chosen there before the server answers; the server's choice wins once the person is known.
  - The buttons stay **icons only** (System, Light, Dark), as drawn in W1-28, each named for screen readers and in its tooltip.
  - The dark token values apply **on screen only** (`@media screen`): a report printed or saved as PDF from a dark screen uses the light colours.
  - One new token, `--bad-ink`, for text on a solid red (the menu's count): white in light, dark in dark.
- **Alternatives:** the browser alone (people sharing the shop PC would share the last choice); Light as the default; an icon and a word on each button (prototype; owner chose icons only).
- **Why:** the choice follows the person to any computer, nobody's screen changes on the day it ships unless their computer is already dark, and paper never depends on the screen.
- **Trade-off:** one small table and one route; a new browser shows the copy's theme (or System) for a moment until the server answers.
- **Status:** Accepted (owner, 2026-11-21, PR #205). [Plan](modules/platform/plans/W2-07-theme-switcher-back-office.md). Amends D-067 (where the choice lives, printing). The counter's per-counter theme was W2-08, dropped by D-121.

### D-121 The counters stay Light: no theme switcher on the POS for now (2026-11-23)
- **Context:** PLT-13 and D-067 asked for a per-counter theme on the POS, set by a manager, default Light. W2-08's plan (PR #210) proposed it after the back office's switcher (D-120).
- **Decision:** **no theme switching on the counters or the cash desk for now.** The POS stays Light; nothing sets `data-theme` there. The back office keeps its switcher (D-120).
- **Alternatives:** a per-counter theme set by a manager in the back office (the plan); set on the counter by whoever is signed in; each person's own theme on the counter.
- **Why:** the owner sees no value in dark on the shop floor; Light suits it, and the work is better spent elsewhere before go-live.
- **Trade-off:** none today. The POS already draws with the shared tokens, so a switcher can be added later without a redesign.
- **Status:** Replaced by D-178 (2026-12-29). Accepted (owner, 2026-11-23). Amends D-067 and PLT-13 (the POS part). W2-08 is dropped: [its plan](modules/platform/plans/W2-08-theme-per-counter.md) is kept as a record.

### D-123 The pilot wipe removes every counter, as a soft delete (2026-11-24)
- **Context:** on staging the owner revoked the cash desk while it still had documents waiting, ran the wipe, and re-enabled the desk; it pushed its old pilot documents into the wiped books. The wipe revoked only active counters, and Re-enable can't tell a wipe's revocation from a mistake.
- **Decision:** **the wipe marks every counter deleted** (`devices.deleted_at`), active or already revoked, in its one transaction. A deleted counter can't sign in, sync or be re-enabled and is hidden from every screen; each PC is cleared and enrolled again. Codes keep counting (deleted counters included), so go-live counters follow the pilot's (C04, D02 after C01–C03, D01) and a pilot bill number on paper never matches a go-live bill.
- **Alternatives:** a hard delete (codes would restart at C01 and match pilot bills on paper; the audit log would point at nothing); refusing Re-enable for counters the wipe revoked (a new column, the old counters stay on screen).
- **Why:** the old PCs are locked out using checks that already exist, and history and bill numbers stay unambiguous.
- **Trade-off:** go-live counters aren't numbered from C01.
- **Status:** Accepted (owner, 2026-11-24). Amends D-101 (revoke becomes delete). [Plan](modules/migration/plans/W1-14-wipe-removes-counters.md).

### D-124 Stock sold before it arrived is settled to cost of goods sold when it comes in (2026-11-25)
- **Context:** a part sold while the shop has none (borrowed from another shop, or not yet received) is costed at the item's average, or at 0 when it was never bought. When the stock then comes in, nothing corrects that cost: Inventory keeps value with nothing on hand, and the bill's profit is overstated by the difference.
- **Decision:** stock that comes in while an item's tenant-wide on-hand is below zero **first covers the shortfall**. The difference between what the covering units cost and the average they were sold at (0 when none was known) is posted Dr COGS / Cr INVENTORY (or the reverse) in the same posting, as its own stock movement with no quantity. The average stays as it is while on-hand stays below zero and becomes the incoming cost when it reaches 0 or above. It applies to goods receipts, returned lines, voids and opening stock; the sale itself is never changed (rule 3). Sales and gross profit shows the corrections on their own line, by item, in the period the stock came in (owner answer 1); the dashboard's gross profit includes them (owner, 2026-11-25).
- **Alternatives:** leave it to journal vouchers (by hand, every time); re-cost the original sales (changes finalized postings and closed periods); value the shortfall separately per item (a new cost column for the same result).
- **Why:** borrowing between shops is routine; without this the books carry stock that isn't there and profit is overstated from the first week after go-live.
- **Trade-off:** a stock movement may now have value and no quantity; a partial delivery of an item never bought keeps it at no cost until the shortfall is covered.
- **Status:** Accepted (owner, 2026-11-25). Amends INV-02 and posting rules §5.1. [Plan](modules/accounting/plans/W2-09-sold-before-received.md).

### D-125 A bill's details in the back office, for anyone with reports.view; bill numbers open it (2026-11-26)
- **Context:** the back office couldn't show one bill with its items; the sales register lists bills and Trace a bill (owner only) shows a bill's story without its lines.
- **Decision:** a read-only **Bill details** page (`#/sales/bills/<number>`) shows a bill's header, lines, totals, payments, approvals and related documents. Anyone with `reports.view` may open it; cost, profit and margin come only with `cost.view`, left out by the API. **Every bill number in the back office opens it**; it links to Trace a bill for whoever has `support.trace`. *Print* prints the page on A4, headed with who printed it and when, never the counter's A5 bill. No bill view on the POS for now: Return / exchange and Reprint cover the counter (watch during the pilot).
- **Alternatives:** the owner only, like Trace; numbers keep opening Trace for the owner; an A5 office copy; a bill view on the POS too.
- **Why:** managers and the accountant answer price and customer questions without asking the counter; one bill page shows the same figures as Sales and gross profit.
- **Trade-off:** a bill's figures are now readable by every reports role (they already saw totals in the sales register).
- **Status:** Accepted (owner, 2026-11-26). [Plan](modules/reports/plans/W2-10-bill-details.md).

### D-126 Sales lists its documents: Bills and Returns, each opening the bill's details (2026-11-26)
- **Context:** W2-10 (D-125) put *Bill details* in the Sales menu as a box to type or scan a number. The owner: the menu should hold the documents themselves, as Purchasing lists its goods receipts and purchase returns.
- **Decision:** the Sales menu is **Customers · Bills · Returns**. *Bills* lists sales bills (voided ones marked, left out of the total), *Returns* lists returns and exchanges; both on the report frame, opening today, up to 92 days, searched on the server by number, customer or walk-in phone, with salesman as a filter. Columns are the owner's: Bills: number, date and time, customer, items, total, paid by, status; Returns: number, date and time, type, original bill, customer, items back, reason, refund or due, refund paid, status. Every row opens the bill's details page (D-125), which stays; its menu entry goes. No profit column for now.
- **Alternatives:** keep the lookup box; one list for every sales document; exchanges in both lists.
- **Why:** a list is where people start; the shop's documents are found the way the purchasing documents already are.
- **Trade-off:** none: the sales register stays under Reports as the day report.
- **Status:** Accepted (owner, 2026-11-26). Amends D-125 (the menu entry). [Plan](modules/reports/plans/W2-11-bills-returns-lists.md).

### D-127 The back office has its own controls; the POS keeps its look, pixel for pixel (2026-11-27)
- **Context:** the owner's review of the back office (2026-11-26 and 27): buttons and fields too big, row actions as words, no pointer cursor, dialogs running off the screen, problems shown far from their field. The POS uses the same shared pieces (`packages/ui`), and the owner wants **no change at all** on the POS.
- **Decision:** the back office gets its own controls in `apps/backoffice/src/ui`, composed from `packages/ui` without editing it: 36px buttons and fields (small 32px), labels above in normal case, its own dropdown (Radix select), a checkbox, icon row actions with a tooltip, a list toolbar, and a dialog: centred, at most 90% of the screen's height, the fields scrolling, and the D-053 bar fixed at the bottom right under a line. Owner answers: (1) no visible Esc / Enter hints in the back office (the keys still work and are announced); (2) focus is orange (the accent), set in the back office's own stylesheet; (3) short fixed lists get the dropdown, lists that can grow past about 15 a searchable picker; (5) **+** on Add, a Save icon on Save, ✕ on Cancel; (6) **problems show at their field** (every wrong field at once, focus on the first), **results and problems that aren't one field's in a toast** (top end; green fades, red stays until closed), replacing the page banners. The toasts are our own (Sonner gives no `status`/`alert` roles). A lint rule stops back-office screens from importing packages/ui's Button, Input, TextField, Checkbox, LABEL_CLASS or DialogActions; the screens not yet moved are listed in it until W2-15. **The POS is guarded** by `e2e/pos-look.spec.ts`: six counter screens compared pixel for pixel with pictures CI took before any change, and every restyle PR shows no change under `apps/pos` or `packages/ui`.
- **Alternatives:** restyle `packages/ui` (would change the counter); a back-office copy of the shadcn components (two sets to keep in step); toasts for every problem, field ones too (far from the field, gone before they're read); Sonner for the toasts.
- **Why:** the back office is used at a desk with a mouse and needs density; the counter is used at speed with a keyboard and big targets, and it already works.
- **Trade-off:** two looks for the same building blocks; a change to the POS's look now needs its screenshots re-taken from staging in a PR of its own.
- **Status:** Accepted (owner, 2026-11-27). Amends D-066 and D-053 for the back office. **Answer 6's red toasts amended by D-161** (2026-12-18): they close by themselves. [Plan](modules/platform/plans/W2-12-back-office-restyle.md).
- **W2-16 (owner, 2026-11-28):** a document typed line by line (a goods receipt, a purchase return) keeps its totals, Save draft and Post in a **bar at the bottom of the window** (the kit's `ActionBar`); **Post stays clickable** and, with problems, sends nothing, marks them at their fields and puts the cursor on the first, in place of a greyed-out button; a line's problems show under their own box once the box is left or on Save draft / Post; Delete draft asks first. Dark-mode fields keep their faint fill, now set by the kit itself. [Plan](modules/purchasing/plans/W2-16-goods-receipt-layout.md).
- **W2-17 (owner, 2026-11-28):** **Save draft marks nothing red**: it keeps the draft and its toast says what is left ("Draft saved. 2 to fix before posting."); the bar shows the same count, quietly on a saved draft and in red once Post is pressed. Red shows when a field is left and on Post. The one exception: a box that can't be stored (text that isn't a number, an amount over the D-128 limit) stops Save draft, which marks only those boxes. This replaces "every problem on Save draft" above. Save draft, Post and Delete run **one at a time** (the kit's `useOneAtATime` and `Button busy`), and a screen that fails shows an error screen with Reload in place of a blank page (the kit's `ScreenGuard`). [Plan](modules/purchasing/plans/W2-17-receipt-fixes.md).

### D-128 No amount on a goods receipt or a purchase return above Rs 1 crore (2026-11-28)
- **Context:** the owner's staging test of W2-16: a very large unit cost blanked the New goods receipt page (`DomainError: … is outside the safe range`), a bill discount too large to read silently counted as 0 so the bill "matched", and the API had no upper limit, so a draft could be saved that would not open again.
- **Decision:** **no amount above Rs 1,00,00,000** (owner answer 1 to W2-17) on a goods receipt or a purchase return: a unit cost, a discount, the bill total as printed, a line's amount (quantity × cost) or the document's total. The limit is `AMOUNT_LIMIT` in `packages/domain` (in the currency's major units; `amountLimit(minorUnits)` in minor units). `checkReceipt` and `checkReturn` take it as `maxAmount` and work amounts out in big integers, so anything over it is a problem at its field (`cost_too_large`, `line_too_large`, `total_too_large`), and a quantity over what `numeric(14,3)` holds is `qty_too_large`; nothing too large ever throws. The back office marks it under its box and won't save it; the API refuses a draft over it (400 `too_large`).
- **Alternatives:** the safe-integer range only (far beyond any real bill, so a typing slip passes as an amount); Rs 10 crore (proposed; the owner chose 1 crore); a setting per shop (not needed yet).
- **Why:** an auto-parts bill is far below Rs 1 crore, so anything above it is a typing mistake; catching it at the box is cheaper than a return or a voucher after posting (rule 3).
- **Trade-off:** one limit for every shop and both documents; a shop that really buys more than Rs 1 crore on one bill would need it raised (or made a setting) first. Other money forms (expenses, vouchers, payments, prices) keep their own checks.
- **Status:** Accepted (owner, 2026-11-28). [Plan](modules/purchasing/plans/W2-17-receipt-fixes.md).

### D-129 Each money document has its own page, with what the cash desk records; Money leaves the menu (2026-11-29)
- **Context:** the owner's staging test: a petrol expense paid out at the cash desk posted, but the Money page didn't list it; the page lists only the back office's own documents and has no date filter (the newest 300). The owner also asked for the New buttons on the right, then for a page per document with customer payments under Sales and supplier payments under Purchasing.
- **Decision:**
  - **Pages:** *Customer payments* (Sales, `#/sales/payments`), *Supplier payments* (Purchasing, `#/purchasing/payments`), and *Expenses*, *Transfers*, *Journal vouchers* (Accounting), each on the report frame: up to 92 days, opening on this month (owner answer 1), a search on the server, *From* (all / back office / cash desk), CSV and print, and its own New button at the top right. *Expenses* also filters by category. **Money leaves the menu;** its address opens *Customer payments*.
  - **Desk records listed:** each page except vouchers also lists the cash desk's records of its kind: collections (`erp.payments`) under customer payments; cash movements by kind, a shop expense under expenses, a supplier paid in cash under supplier payments, a bank deposit and cash to or from the safe under transfers. They are read only, marked *Cash desk* with the branch, the desk and the cashier, and show *Not posted yet* while they have no posting. A desk record's details page (owner answer 2) shows where, who, when and its journal, or the open exception that says why it isn't posted, with no Reverse.
  - **Totals:** drafts and reversed documents are listed and left out; a desk record not posted is counted, as the cash left the drawer.
  - **Left out:** cash given back for a voided bill (`void_cash`): it belongs to its bill.
  - **Permissions:** the pages open for whoever opened Money (`acc.receipt.create`, `acc.payment.create`, `acc.expense.create`, `acc.journal.post`, `acc.period.close`, `reports.financial`); each New button needs what its form needs.
- **Alternatives:**
  - one Money page with tabs per type;
  - all five pages under Accounting;
  - desk expenses only;
  - a separate *Cash desk payouts* report.
- **Why:** documents are found where the work belongs (taking money is selling, paying is buying), as the rest of the back office does; each kind gets the columns it needs; cash leaving the drawer can be read through, not only totalled.
- **Trade-off:** five menu entries where Money was one; the manual test rows that name Money are rewritten.
- **Status:** Accepted (owner, 2026-11-29). Amends D-108 (the Money page). [Plan](modules/accounting/plans/W2-21-money-pages.md).

### D-130 Approvals offer only who may approve; the owner may acknowledge their own drawer variance (2026-11-30)
- **Context:** the owner's test on a cash desk, signed in with the Owner, Manager and Cashier roles: closing the day short asked for a manager, but the list held only the salesmen, and the close couldn't go on. A price below the floor listed the salesmen too. Every approval dialog listed the whole staff list, while its PIN check let only some of them approve; and "never the session's own cashier" (PRD §4, D-098) applied to the owner too, so an owner working the desk could never have their variance acknowledged, on the counter or in the back office.
- **Decision:**
  - **Each approval offers only the people who may approve it** (price, credit, void, return, refund by transfer, drawer variance, cash given back for a voided bill, *Try again*, manager unlock). One rule per approval in `apps/pos/src/unlock/approve.ts` is used both by its list (`approversAmong`) and by its PIN check. The seller stays in the list when they may approve their own price (D-092). A person with a temporary PIN isn't offered.
  - **Nobody may approve:** the dialog says so in one line in place of the list. For a drawer variance, *Acknowledge later* is ticked and the close goes through; the variance waits for the back office.
  - **A new permission, `cash.variance.approve_own`:** acknowledge one's own session's variance. Only the Owner's template holds it (through `*`); nothing else does today. `canAcknowledgeVariance` in `packages/domain` (`cash.variance.approve`, and `cash.variance.approve_own` for one's own session) is the one rule for the counter's list and PIN check, `checkClose`, the server's `reviewSession` and the back office's acknowledgement (owner answer 1 to W2-22).
  - **Still with a PIN** on the counter (owner answer 2): the owner picks their own name and enters their PIN, as for every approval (D-092).
  - **The back office** shows *Acknowledge* only where the viewer may: the day reconciliation gives each session `mayAcknowledge` for the viewer. A manager's own session stays refused (403 `own_variance`).
- **Alternatives:**
  - skip the approval for anyone holding a manager role (the person who counted the drawer would sign off their own shortage);
  - list the cashier's own name for everyone (the same, with a click);
  - write "the Owner role" into the code in place of a permission.
- **Why:** a list that offers people who can't approve looks like the way on and isn't, and with nobody to pick the close felt stuck though *Acknowledge later* was there. The rule protects the owner from a cashier's or a manager's shortage; for the owner's own drawer it protects nothing, as the cash is theirs. A permission follows the shop's other owner-only rights (`inv.adjust.approve`, `support.trace`) and needs no migration.
- **Trade-off:** each approval dialog reads the staff's grants when it opens (offline, a handful of people). The owner's own variance carries the same name as cashier and acknowledger on the slip and in the reports, with no separate mark.
- **Status:** Accepted (owner, 2026-11-30, questions 1–4 as recommended). Amends D-092 and D-098, and PRD §4's Cashier row for the owner. [Plan](modules/cash-desk/plans/W2-22-variance-approver.md).

### D-131 Banks are added in the back office and chosen per payment; the legacy bank customers are retired (2026-12-02)
- **Context:** the owner asked how to take POS transfers into more than one account and how to add a bank. A method held one bank (`payment_methods.bank_account_id`, D-095: Bank transfer and Raast on HBL), banks came only from the setup script, and posting read the method's *current* bank, so changing it moved later-synced and rebuilt sales. The legacy dump has no HBL: Soneri and three Meezan accounts in three people's names, and the Meezan accounts are also customers. A transfer sale is billed on account to the bank customer and cleared by journal vouchers (Jul–Nov 2026: 2,650 bills, about 16% of all bills).
- **Decision:**
  - **Bank accounts page** (Accounting): add a bank (its ledger account under *Cash and bank* is made in the same transaction), rename, deactivate (refused with a balance or a method link). Permission `acc.chart.edit` (owner answer 3).
  - **A bank on each payment:** a method may have several banks (`payment_method_banks`, set on a Payment methods page); a sale payment, a return's refund and a desk collection carry an optional `bankAccountId`, stored on the server row; posting uses the row's bank, never the method's current one. The POS learns bank **names** only, never their ledger accounts.
  - **The cashier chooses** the bank for a multi-bank method (none preselected). A document without one (an old counter) posts to the method's first bank with exception `bank_missing`; a bank not linked posts there with `bank_not_linked`; never rejected (owner answer 6).
  - **At go-live** Bank transfer and Raast take all four banks: *Meezan 1*, *Meezan 2*, *Meezan 3*, *Soneri* (owner answers 2 and 4). HBL is deactivated (owner answer 1). No account numbers are stored (owner answer 5).
  - **Migration:** the three Meezan accounts get ledger accounts 1161–1163; the bank customers (0358, 0364, 0371, 0245) are not imported as customers, their legacy balance shows on the reconciliation's own line, and databases already loaded set them inactive.
- **Alternatives:**
  - copy the legacy workaround (banks as customers, cleared by vouchers): a daily manual step and receivables that aren't owed by anyone;
  - one bank per method, more methods (*Transfer Meezan 1*…): the method list grows with every bank and reports split methods that are the same thing;
  - keep reading the method's current bank: a bank change would move posted history.
- **Why:** the money lands in a bank at the sale, so the bank's ledger is right without vouchers; stamping the bank on the payment keeps rebuilt ledgers identical (rule 4).
- **Trade-off:** the cashier makes one more choice on about 1 bill in 6; the strict sync schemas mean the server ships before the counters (as always); the pilot's past HBL transfers are moved by hand with fund transfers.
- **Status:** Accepted (owner, 2026-12-02, questions 1–6 as recommended). Replaces D-095's "Raast and bank transfer on HBL". [Plan](modules/accounting/plans/W2-23-bank-accounts.md).
- **As built (part B):** `bank_missing` and `bank_not_linked` are recorded by the server only, never in a push result (a counter from before reads the result with the closed list of kinds and would refuse it). A posting context recorded before W2-23 has no account for a payment's bank, so a rebuild posts that payment to the method's account, as it did. The migration gives each stored payment the bank its posting used (else the method's bank of today).

### D-132 A read-only connector for the shop's own ChatGPT or Claude; no AI inside the app (2026-12-02)
- **Context:** PRD §9 lists AI agents for a later phase, and architecture §10 planned agents inside the product that write only proposals for a human to approve. On 2026-12-02 the owner asked for something different. There should be no agent in the app. People use their own ChatGPT or Claude, and the ERP gives those apps a connector. A first draft also let AI apps make changes (prices, stock, documents). The owner then chose **reading only**, with rich filters (date ranges, counters, price ranges and more), and dropped the harder write work. Details: [the AI connector spec](modules/ai-connector/spec.md).
- **Decision:**
  - **One remote MCP server** in the API, for every shop.
  - **The AI app reads as the signed-in person.** Each tool runs the back office's own `/api` GET routes in-process, with the same permissions, hiding of cost and date caps. The adapter adds no business rule (rule 2).
  - **About 55 read tools:** prices and availability, sales, stock, purchases, receivables, the financial statements and the control reports.
  - **One filter vocabulary across the tools.** Missing filters are added to the report routes themselves: counter, category and brand on sales, and price, sold-price and amount ranges.
  - **No tool changes anything.** The tool registry accepts read-only tools only, and the in-process principal reaches GET routes only.
  - **Skills** (prices and stock, sales analytics, stock analysis, finance, receivables) ship in one plugin for Claude and ChatGPT.
- **Alternatives:**
  - an assistant inside the back office (not wanted by the owner);
  - changes through the connector (the first draft; about 7 more days and the harder risks, so left for later, spec §18);
  - a separate app calling the public REST API with the token (the API would accept tokens issued for another resource, against RFC 8707);
  - a generic "call any endpoint" or SQL tool (rejected by both directories; it bypasses per-route permissions and the hiding of cost).
- **Why:**
  - It reuses what people already pay for and know.
  - The rules and figures come from one place.
  - Reading only means an AI app's mistake is a wrong answer, never wrong books.
- **Trade-off:**
  - People still make every change in the back office.
  - Data leaves for OpenAI or Anthropic under the person's account, so the connector is off until the owner turns it on.
- **Status:** Accepted (owner, 2026-12-03). Supersedes architecture §10's agent plan and schedules PRD §9's "AI agents" in this form.
- **As built (AIC-1, the first working version, 2026-12-03):** [plan](modules/ai-connector/plans/AIC-1-working-version.md).
  - **39 read tools**, each on existing GET routes. The routes' JSON is returned as it is.
  - **Money stays in integer minor units**, with the route's own `money` block, and quantities stay in thousandths. The
    tool descriptions and skills say so.
    - This departs from AIC-12's decimal strings: a conversion by field name would misread counts and quantities, and
      the views don't mark their money fields.
  - **New filters:**
    - the counter (`counterId`) on the sales reports and the bills list;
    - the bills' total between two amounts (`amountMin`/`amountMax`);
    - the Retail price between two amounts on the item search (`priceMin`/`priceMax`).

    The counters are in the sales choices.
  - **Left for later:**
    - grouping by counter;
    - the sold-price range;
    - filtering returns by counter.
  - **Nothing is pending on the server during a sign-in.**
    - `/oauth/authorize` checks the request and hands it to the connect page.
    - `/api/ai/connect` checks it all again before the password.
    - So the spec's two cross-tenant tables (`oauth_pending`, `oauth_client_documents`) aren't needed. Client documents
      are cached in memory.

### D-133 Connecting signs in with the back-office account, through our own OAuth 2.1 server (2026-12-02)
- **Context:** the MCP authorization spec (revision 2026-07-28) makes an MCP server an OAuth resource server. ChatGPT and Claude find the authorization server from its metadata and run the code flow with PKCE. The owner wants the same sign-in as the ERP.
- **Decision:**
  - **The API is the authorization server.**
    - Issuer: `https://app.zorbixtechnologies.com` (`/oauth/authorize`, `/oauth/token`, `/oauth/revoke`, RFC 8414 metadata).
    - Connect page: the back office's `/connect`.
  - **Always a fresh sign-in on the connect page:**
    - shop code, username and password, with D-081's Argon2id, lock, rate limit and audit (`channel: oauth`);
    - never a PIN;
    - never the back-office cookie (`SameSite=Strict`, not sent from ChatGPT or Claude).
  - **Consent** to read access follows the sign-in. There is one scope, `erp.read`.
  - **Clients by Client ID Metadata Documents only**, from allow-listed hosts (chatgpt.com, claude.ai, Claude Code's). No Dynamic Client Registration (deprecated in 2026-07-28).
  - **Protocol:**
    - PKCE S256 only;
    - `iss` on every authorization response (RFC 9207);
    - `resource` must be the MCP URL, which is the token's audience (RFC 8707);
    - public clients (`none`).
  - **Tokens:**
    - opaque, as D-081: `<tenant id>.<random>`, with only the SHA-256 stored and looked up under RLS;
    - access 1 hour;
    - refresh rotated on every use, and reusing a spent one ends the connection;
    - a connection ends after 30 days unused or 90 in all.
  - **A connection ends wherever back-office sessions end** (deactivation, password changes, losing `ai.connect`), or when the person or the owner disconnects it.
- **Alternatives:**
  - a hosted identity provider (a second user store or a bridge, a monthly cost, and shop data with another vendor);
  - a general OAuth library (a wide surface we don't need, with client metadata document support unclear);
  - JWT access tokens (no instant revocation);
  - Dynamic Client Registration (deprecated; an open registration endpoint);
  - reusing the back-office session (the cookie isn't sent cross-site, and standing access deserves a password).
- **Why:**
  - One account and one password per person.
  - The same lockout and audit as the back office.
  - Instant revocation.
  - A small surface: one grant type, public clients, two known client hosts.
- **Trade-off:**
  - We run a security-sensitive OAuth server ourselves. It is narrow and fully tested (spec §13).
  - Supporting another AI app means adding its host and testing it.
  - People sign in again every 90 days.
- **Status:** Accepted (owner, 2026-12-03; spec §15 questions 3 and 4 as recommended: access 1 h, 30/90 days, a password change ends connections).

### D-134 A connected AI app reads what the person may read, nothing more (2026-12-02)
- **Decision:**
  - **What a connection reads** = the shop's switch ∩ the new permission **`ai.connect`** ∩ the person's live role permissions ∩ each route's own checks (the hiding of cost, the date caps).
  - **Off by default per shop.** The owner turns it on and chooses who may connect through `ai.connect` in the roles.
  - **Read only, enforced twice:**
    - every tool is registered read-only (`readOnlyHint: true`), and the registry refuses any other;
    - the in-process principal reaches only the GET routes its tool declares.
  - **Every tool call is journaled** (`erp.ai_tool_calls`): person, AI app, tool, filters, outcome.
- **Why:**
  - The owner decides whether shop data goes to AI apps at all, and for whom.
  - A person can never see more through an AI app than in the back office.
  - With nothing writable, prompt injection can at worst produce a wrong answer.
- **Trade-off:** every change stays a back-office task. Adding changes later needs a new decision (spec §18).
- **Status:** Accepted (owner, 2026-12-03; `ai.connect` in the Owner, Manager, Accountant and Purchaser templates, spec §15 question 2).

### D-135 The connector's address never changes: `app.zorbixtechnologies.com/mcp` (2026-12-02, amended 2026-12-03)
- **Decision:**
  - The MCP endpoint and OAuth resource is `https://app.zorbixtechnologies.com/mcp` (staging: `staging-app.zorbixtechnologies.com/mcp`): the path `/mcp` on the back-office origin, served by the API, which is also the OAuth issuer.
  - Never on the POS origin (D-065). It reads no cookies; the back-office cookie (path `/api`, `SameSite=Strict`) is not sent to it.
  - Like the POS origin, **it must never change**.
- **Why:**
  - Every person's connection in ChatGPT and Claude, and their tokens, are keyed to this exact URL.
  - OpenAI doesn't allow a plugin's server origin to change between versions.
- **Alternatives:** its own subdomain `mcp.zorbixtechnologies.com` (the first proposal: one more DNS record and certificate per environment, and a second origin for the same API; the owner chose the existing origin, 2026-12-03).
- **Trade-off:** the path `/mcp` and the well-known OAuth paths on the back-office origin are reserved for the API; the back office may never use them as screens.
- **Status:** Accepted (owner, 2026-12-03). Amends D-065's table of addresses and architecture §9.0.

### D-136 An item has a page to read and an edit page with one Save; status changes only by Deactivate (2026-12-03)
- **Context:** the owner's review of the item screens (#256). The item screen was a form with four Save buttons, one per part (W1-15, D-104: "a price change doesn't wait for a name check"). Clicking an item opened that form, the status was a dropdown inside it, and New item asked for four fields. Each part's save moved the item's row version on and rebuilt the other parts, so their unsaved edits were lost without a word.
- **Decision:**
  - **A page to read:** clicking an item opens a read-only page. At the top: price, counter floor, stock by location and cost (by permission). Below: details, numbers, vehicles and price history.
  - **An edit page with one Save:**
    - six titled sections;
    - the whole item in one request and one transaction (`PUT /api/catalog/items/:id`), checked once against the row version;
    - every problem returned at once with its place, and shown at its field;
    - a stale save keeps what was typed;
    - leaving with unsaved changes asks first (owner answer 1);
    - Save returns to the item page (owner answer 2).
  - **New item = the same form**, with every field including numbers and vehicles, and *Create and add another*.
  - **Status only by Deactivate / Make active again** on the item page (`PUT /api/catalog/items/:id/status`). The dialog offers Dormant or Discontinued. Items are still never deleted (rule 3).
  - **A deactivated item keeps selling at the counter**, listed after active items, as today (owner, 2026-12-03). Nothing changes on the POS.
  - **The page's audience is unchanged:** whoever may edit items or prices (owner answer 3).
  - **Fewer buttons:** *+ Add* for a brand, origin or make sits inside its searched list. The four part routes are removed.
- **Alternatives:**
  - keep a save per part and fix the rebuild: still four buttons, and a half-saved item when one part is refused;
  - edit in place on the item page: easy to change something by accident while looking it up;
  - block deactivated items at the counter: the owner chose not to.
- **Why:**
  - Most visits are look-ups.
  - One Save is what people expect, and saving in one transaction can't leave the item half saved.
  - The reason for a save per part went away once problems show at their field (owner answer 6 to W2-12).
- **Trade-off:** a manager's save sends no prices, and a price refusal holds the whole save until it is fixed.
- **Status:** Accepted (owner, 2026-12-03, questions 1–3 as recommended). Supersedes W1-15's save per part and the status field in the item form (D-104). [Plan](modules/catalog/plans/W2-24-item-pages.md).
- **As built (2026-12-03):**
  - **Part A, the API:** one check, `itemSaveCheck` in `packages/domain`; `code_taken` and `barcode_taken` are placed problems in the same 400 answer; a save never fails on the item's code.
  - **Part B, the screens:** the form runs the same check before it sends; prices go only when changed and allowed; closing the tab with unsaved changes gets the browser's leave prompt.
  - **Removed:** the four part routes and their contracts.
  - [Plan, as built](modules/catalog/plans/W2-24-item-pages.md#as-built).

### D-137 An item's size is picked from the sizes in use, and stays text (2026-12-04)
- **Context:** the owner (2026-12-04, #262). The size (R/H, L/H, FRONT, SET…) is a free text box, so one size can be typed several ways, and search and reports then treat them as different. In the legacy app it was picked from a list (`INV_Size`). The real catalog uses 68 different sizes.
- **Decision:**
  - **The Size field is a dropdown, like Origin:** search the sizes already on the shop's items (only those in use), or *+ Add* a new one. It is labelled *Size*.
  - **It stays text in `items.variant`.** There is no sizes table, so the database, sync and the POS are unchanged (D-127).
  - **The import lists every legacy size** with its item count (`catalog/sizes.csv`). The owner's spelling fixes go in the mapping file (`sizeNames`), re-applied on every run; the importer never merges by itself (D-085).
- **Alternatives:**
  - keep free text: the variations keep coming;
  - a sizes table, as for origins: one fix renames a size everywhere, but it needs a migration, an import change and a POS change, for about 70 short values (owner: no major change).
- **Trade-off:** fixing a misspelled size after go-live means correcting it on each item.
- **Status:** Accepted (owner, 2026-12-04: option 1; the dropdown offers only sizes in use, question 1 as recommended). [Plan](modules/catalog/plans/W2-25-size-dropdown.md).
- **As built (2026-12-04):**
  - **The API:** `lookups.sizes`, the distinct trimmed sizes on the shop's items.
  - **The screens:** the Size box is the same picker as Origin; a new size goes with the item on Save, and an item keeps a size no other item has.
  - **The import:** the `sizeName` rule applies `sizeNames`. `catalog/sizes.csv` has one line per legacy spelling, unused sizes included.
  - [Plan, as built](modules/catalog/plans/W2-25-size-dropdown.md#as-built).

### D-138 Every back-office save says so, and the side menu opens one group at a time (2026-12-04)
- **Context:** the owner (2026-12-04, #265). Deactivating a bank account showed no message; about 25 other actions save just as silently, though W2-12 (owner answer 6) set a green toast for the result of an action. And the side menu's groups (D-114) can all be open together, so the menu grows past the screen.
- **Decision:**
  - **Every action that saves shows the green toast**, in words that name the thing and what happened. Where the result depends on the server (an adjustment that waits for approval), the words follow the server's answer.
  - **One menu group is open at a time.** Opening one closes the other, both with a short slide (about 0.2 s, none with *reduce motion*). Clicking the open group closes it; arriving at a screen opens its group and closes the rest. Only that group is remembered.
  - Back office only (D-127).
- **Alternatives:**
  - several groups open, as now: the menu runs past the screen;
  - open groups without a slide: the change of place is abrupt (owner asked for a mild animation).
- **Trade-off:** someone moving between two groups often opens one again each time.
- **Status:** Accepted (owner, 2026-12-04: a 0.2 s slide, the messages as drafted). Amends D-114 (groups that open and close). [Plan](modules/platform/plans/W2-26-saved-messages-and-menu.md).
- **As built (2026-12-04):**
  - **The messages:** 26 actions on 14 screens now call `notify.done`, in words that follow the server's answer (posted, on its way, waiting for the owner).
  - **The menu:** one group open, a 200 ms slide of its rows and opacity in CSS, none under *reduce motion*; a closed list stays in the page, invisible, inert and hidden from screen readers. One group is remembered.
  - [Plan, as built](modules/platform/plans/W2-26-saved-messages-and-menu.md#as-built).

### D-139 The printed bill shows each line's unit, and its discount when it has one (2026-12-04)
- **Context:** the owner (2026-12-04, #266). The bill's lines print the price charged as *Rate*, so a line discount is hidden inside it, and the unit isn't printed (POS spec §13).
- **Decision:**
  - **A Unit column after Qty** on every bill (the unit's code: PCS, SET, METER).
  - **A Disc column only on bills with a line discount.** A discounted line prints the list price as Rate, the discount in rupees and what is paid, so Qty × Rate − Disc = Amount. Other lines, lines above list and returned lines print as today, with no discount.
  - The totals don't change. Only the printed bill changes: not the counter's screens (D-127), sync or the server.
- **Alternatives:**
  - leave the bill as it is: the customer can't see a discount they were given;
  - the Disc column on every bill: most bills have none, and the column would sit empty;
  - the discount as a percentage: discounts are given as a lower price, so percentages come out odd.
- **Trade-off:** two bills can have different columns, with and without Disc.
- **Status:** Accepted (owner, 2026-12-04: Disc only when used, in rupees, no "You saved" line). Amends POS spec §13 (what the bill shows). [Plan](modules/pos/plans/W2-27-bill-unit-discount.md).
- **As built (2026-12-05):**
  - The counter keeps each line's unit code with the open bill (`billItem`, reissue, returns) and hands it to the print job; nothing new syncs.
  - The bill's Disc column shows when a sold line has a positive `lineDiscount` against a list price; that line prints the list price as Rate. Returned lines and lines above list print the price charged.
  - [Plan, as built](modules/pos/plans/W2-27-bill-unit-discount.md#as-built).

### D-140 A held bill can print a pick list for the parts to be fetched and fitted (2026-12-05)
- **Context:** the owner (2026-12-05, #271). A customer often has the parts fitted in his car on the spot and pays once they are all fitted. The salesman needs a printed list for the shopkeeper, who brings the parts. A held bill (POS-08) already waits without selling anything, but it can't be printed.
- **Decision:**
  - **The hold dialog gets *Print a pick list*.** It starts unticked on every hold (owner, 2026-12-05); ticked, the list prints after the hold is saved.
  - **The pick list is paper only:** the label (else the customer, else *Walk-in*), when, the counter, the salesman, and each part's rack, code, name with size, quantity and unit, sorted by rack, parts with no rack last. **No prices**, no bill number, no barcode, no document, nothing synced.
  - **The recall list shows *Pick list printed* with its time, and `Alt+K` prints it again.**
  - **Hold and recall don't change** (owner, 2026-12-05): only the person who held the bill recalls it, on the same counter, and it is deleted when its business day ends.
- **Alternatives:**
  - finalize first and collect at the cash desk after fitting: sells the parts before they are fitted, and a part that doesn't fit needs a void or a return;
  - recall from any counter or the cash desk, or keep held bills overnight: held bills would have to sync (owner: keep it simple);
  - a quotation or challan document: out of the MVP (PRD §9).
- **Trade-off:** the job must be billed on the counter that held it, by the same person, the same business day. Most items have no rack yet, so their lines print last as *no rack* until racks are set on the item page.
- **Status:** Accepted (owner, 2026-12-05: own recall only, expiry as today, no prices, unticked on every hold, the bill's printer and paper). Amends POS spec §17 (hold and recall), §11 (keys) and §13 (printing). [Plan](modules/pos/plans/W2-28-pick-list.md).
- **As built (W2-28):** local schema 16 adds `held_bills.pick_list_printed_at`; `print/PickListPrint.tsx` prints the list; the rack comes from the item's `bin_location` through `billItem` when it prints. `Alt+K` and its hint live in the recall list only: the counter's key bar doesn't change.
- **Amended by D-181 (W2-72):** the pick list has a barcode, which opens its held bill.
- **Amended by D-182 (W2-73):** it shows prices and an estimated total, unless the salesman unticks them.

### D-141 Back-office dates read day first: the shop's locale, and our own DD/MM/YYYY date box (2026-12-05)
- **Context:** the owner (2026-12-05, #274). Back-office dates showed month first (*12/5/2026*) wherever they followed the browser's language, and the 12 date fields are the browser's own date box, which shows *mm/dd/yyyy* when Chrome is in English (US). *05-Dec-2026* is fine; only month-first dates must go.
- **Decision:**
  - **Every date and time the back office shows is formatted in the shop's locale and time zone** (*05-Dec-2026*, *05-Dec-2026, 2:35 pm*), as the POS prints them (rule 10), never in the browser's language.
  - **Date fields are our own box, DD/MM/YYYY** (`ui/DateInput.tsx`), typed day first or picked from a month, not `<input type="date">`. What is stored and sent stays `YYYY-MM-DD`.
  - **An emptied date (owner, 2026-12-05):** on a screen that saves, it stays empty and Save asks for it; a document's date is never filled in silently. On a screen that only shows, empty means today. Only the journal voucher changes (it put today's date back).
  - Times stay 12-hour; chart months, stored dates in tables and CSV files don't change.
- **Alternatives:**
  - set Chrome's language to English (United Kingdom) on each PC: no code, but every new PC or phone must be set up again, or it shows mm/dd/yyyy (owner chose the box, 2026-12-05);
  - a date-picker library: a new dependency for one control; the back office writes its own controls (D-127).
- **Trade-off:** a date box and its month to keep, in place of the browser's.
- **Status:** Accepted (owner, 2026-12-05, PR #275: our own date box, Monday first, the emptied-date rule). Amends D-127 (the back office's own controls). [Plan](modules/platform/plans/W2-29-dates-and-dialog-picker.md).
- **As built (2026-12-05):**
  - `ui/dates.tsx` formats in the shop's locale and time zone, which `/api/auth/me` now returns (`locale`, `timeZone`).
  - `ui/DateInput.tsx` in the 12 fields; a day outside *min*/*max* is refused by the box itself.
  - The emptied-date rule needed more than the voucher: every saving screen now says *Enter the date.* and sends nothing.
  - Pop-ups (a picker's list, the month) share `ui/floating.ts`, so no container cuts them off.
  - [Plan, as built](modules/platform/plans/W2-29-dates-and-dialog-picker.md#as-built).

### D-142 Item labels: a long name shrinks or wraps instead of being cut; a relabel starts with no supplier abbreviation (2026-12-06)
- **Context:** the owner (2026-12-06, #279). D-106 copied the legacy label: the name on one line at 6 pt, a long one cut at both ends, so the start and end of a long name are lost. A relabel from the items page filled in the last or default supplier's abbreviation, which the owner doesn't want.
- **Decision:**
  - **The name fits the label:** 6 pt on one line when it fits; else smaller on one line, never below 5 pt; else two lines at 5 pt, the bars giving up the height (not their width); a name too long even for that ends with "…" on the second line.
  - **A relabel starts with an empty supplier abbreviation** and no warning; it can still be typed. A goods receipt's labels keep the receipt's supplier.
- **Alternatives:**
  - shrink only: a 50-character name would print at about 4 pt, too small to read;
  - two lines only, or cut at the end only: either loses readability or part of the name, when most long names fit on one line slightly smaller.
- **Trade-off:** some names print at 5 pt; it must be checked on the GX420t before go-live.
- **Status:** Accepted (owner, 2026-12-06, in chat). Amends D-106. [Plan](modules/catalog/plans/W2-30-label-name-and-relabel.md).

### D-143 A posted goods receipt is amended or cancelled by a new version; the books take only the difference (2026-12-06)
- **Context:** the owner (2026-12-06, #282). A posted receipt can't be edited (rule 3, D-105); one wrong line of 50 needs a purchase return plus a new receipt with a changed bill number, and a receipt posted by mistake can't be undone, because a return says the goods went back.
- **Decision:**
  - **Amend:** a draft copy of the posted receipt (GR000014-1, -2…), changed and posted with a reason. It replaces the version before it; only the current version can be amended. The date and location are kept; a payment made with the receipt stays.
  - **Cancel:** a version with no lines, posted at once with a reason; the bill number is freed.
  - **The books take only the difference, item by item** (posting rules §5.1a, new): more pieces come in as a receipt (§5.1, D-124); fewer go out at the old line's own cost; a new cost for pieces on hand moves the average, and the share for pieces already sold goes to cost of goods sold; the old bill is reversed and the new one posted on the supplier's account. Unchanged lines post nothing.
  - The original never changes; *Amended by* and *Cancelled* are read from the version that replaces it.
- **Alternatives:**
  - reverse the whole receipt and post the new one in full: the same result for the owner, but every correct line goes out and back in, and rounding can shift an average;
  - *Correct receipt*, posting the differences as a document of its own: less standard, and harder with several corrections;
  - edit the posted receipt, as QuickBooks does: later costs of goods sold would change, closed months with them, and the offline counters have already used the costs (rules 3 and 4);
  - the purchase return plus a new receipt, as today: no change, but the wrong bill number and a false return on the supplier's statement.
- **Trade-off:** a new posting and a new way out of stock (at a receipt's own cost); every report that lists receipts must count only the current version.
- **Status:** Accepted (plan merged 2026-12-06, #283) and built (W2-31); the owner's answers (2026-12-06): refuse when there isn't enough stock to take out; owner and manager only (`pur.receipt.amend`); a reason required; last cost and supplier follow the current version. Amends D-105 and W2-18 (a cancelled or replaced receipt doesn't hold its bill number). [Plan](modules/purchasing/plans/W2-31-amend-cancel-receipt.md).

### D-144 A posted purchase return is amended or cancelled by a new version; the books take only the difference (2026-12-07)
- **Context:** the owner (2026-12-07, #289). A posted return can't be edited (rule 3, D-105). Undoing a wrong one takes a fake goods receipt, and a wrong return blocks amending or cancelling its receipt (D-143). D-143 had left returns out of scope.
- **Decision:**
  - **Amend:** a draft copy of the posted return (PR000007-1, -2…), changed and posted with a reason. It replaces the version before it, and only the current version can be amended. The date, the location and the receipt it came from are kept.
  - **Cancel:** a version with no lines, posted at once with a reason.
  - **The books take only the difference, item by item** (posting rules §5.2a, new):
    - fewer pieces returned come back in at the cost they went out at;
    - more go out at the average, as a return does;
    - the old debit note is reversed and the new one posted;
    - what is left over goes to purchase price variance;
    - unchanged lines post nothing, and a cancellation is the original's entry turned around.
  - **Only current returns count:** against a receipt's lines and in the reports, so a cancelled return no longer blocks fixing its receipt.
- **Alternatives:**
  - a fake goods receipt to bring the pieces back, as today: a made-up bill number and a purchase that never happened;
  - reverse the whole return and post the new one in full: every correct line comes back in and goes out again, and the average can shift;
  - bring the pieces back at today's average: the books would not end as if the return had been right.
- **Trade-off:** a second amendment posting, beside D-143's. Every report that lists returns must count only the current version.
- **Status:** Accepted (plan merged 2026-12-07, #290) and built (W2-34); the owner's answers (2026-12-07): owner and manager only (`pur.return.amend`); allowed when the debit note was already settled; a reason required; returning more than the location holds posts as a normal return does, flagged (answer 4, reversed by D-145: refused). Amends D-143 (*Out of scope*: amending a purchase return; a receipt's returns count only current versions). [Plan](modules/purchasing/plans/W2-34-amend-cancel-return.md).

### D-145 A purchase return never sends back more than its location holds, new or amended (2026-12-07)
- **Context:** the owner, testing W2-34 (2026-12-07): an item with 15 in stock, a return of 15 (stock 0), then the return amended to 20. Stock showed -5. D-144 answer 4 had let it post, flagged; new returns behaved the same (W1-16).
- **Decision:** refuse, new returns and amendments alike. A return can send back no more of an item than its location can give it: what it holds now, plus, for an amendment, what the version it replaces sent back (that comes back in first). The lines of one item count together. The draft shows *In stock: 15* under the quantity and marks more than that as it is typed (`checkReturn`'s `not_on_hand`); Post is refused with the same problem; the message says to correct the stock first (an adjustment). Saving a draft is still allowed.
- **Alternatives:** post and flag (D-144 answer 4; the stock goes below 0 and the books show goods sent back that the shop didn't hold); warn but allow (the same result one click later).
- **Trade-off:** a return of goods that really went back waits for the stock to be corrected first. The posting itself still never refuses (rule 7): a sale between the check and the posting can still take the location below 0, flagged `negative_stock`.
- **Status:** Accepted (owner, 2026-12-07, in chat: "Refuse them") and built (#292, after W2-34). Reverses D-144 answer 4; changes W1-16 (a new return over on-hand posted, flagged). Posting rules §5.2 and §5.2a note it. [Plan](modules/purchasing/plans/W2-34-amend-cancel-return.md).

### D-146 The bill's barcode is Code 128, its narrowest bar 10 mil, so the whole code fits the scanner (2026-12-07)
- **Context:** after W2-19 the cash-desk scanner still didn't read a printed bill. The owner printed a test sheet of the same bill code drawn ten ways and scanned each (2026-12-07). Codes longer than about 80 mm didn't read (the bill today, Code 39 at 13.3 mil, is 95–110 mm), nor did bars of 7.5 mil (about the bill before W2-19). Code 39 at 8.7–10 mil up to 75 mm read, and Code 128 at 8.7, 10 and 13.3 mil (51–78 mm) read.
- **Decision:** the bill code is drawn as **Code 128** (code set C for runs of 4 or more digits), its narrowest bar **10 mil (0.254 mm)**, 11 mm tall, a quiet zone of 10 modules. About 53–62 mm for any bill. Its text is unchanged (`<bill number> <cash due in whole rupees>`), so the cash desk, returns and voids read it as before. `code_type: barcode` means Code 128 for every tenant. Item labels stay Code 39 (D-106).
- **Alternatives:** Code 39 at 10 mil (75 mm for an ordinary bill, about 82 mm for a 7-digit cash due: back in the range that failed); Code 39 with thinner bars (the fault before W2-19).
- **Trade-off:** a second barcode drawer in `packages/print`. Code 128 needs no scanner setting changed; every scanner reads it by default.
- **Status:** Accepted (owner chose this option in chat, 2026-12-07; plan merged, #294) and built (W2-35, #293). Changes D-055 (the bill's Code 39) and W2-19's bar size. To confirm at the shop: a staging bill printed on the HP P1005 and scanned into the cash desk (W1-01). [Plan](modules/pos/plans/W2-35-bill-code-128.md).

### D-147 A shop that never went live can be deleted, every row of it, after the pilot wipe (2026-12-08)
- **Context:** the owner restarts the pilot on 9 Dec under a new shop code, `dcac`. A shop's code can't change, and the pilot wipe (D-101, D-123) removed `delux`'s books and counters on production but by design kept its catalog, parties, staff and settings. There was no way to remove the rest.
- **Decision:** `erp-tenant delete-shop <env> <shop>` (W2-36), confirmed by typing `delete <shop>`, removes **every row of the shop from every table** of schema `erp`, its audit log, login-directory entry and `tenants` row included, as `erp_owner` in one transaction, so its code is free again. The tables are read from the database (every table with `tenant_id`), deleted children first in the order of their foreign keys. Refused once the shop is live, while any document, ledger or non-zero balance is left, or while any counter isn't removed: the pilot wipe runs first and keeps its guards (rule 9). The triggers that refuse deletes are switched off for that transaction only. Migration 0031 adds the directory's delete policy for its own shop; `erp_app` still can't delete from it.
- **Alternatives:** a hard-coded table list (a new table would be left behind); one command without the wipe first (a typo would cost a shop's books in one step); `ON DELETE CASCADE` foreign keys (any delete of a shop would cascade silently); keeping `delux` (the owner wants the new code).
- **Why:** a throwaway shop leaves nothing behind, and test shops on staging can be cleared the same way.
- **Trade-off:** the shop's audit log goes with it (its rows must point at a shop that exists); the command's printed counts are the record. Backups keep the shop until they age out. Switching the triggers off locks each table until the commit: run it after shop hours.
- **Status:** Accepted (owner, 2026-12-08, in chat, #296). One exception to rules 3 and 4, like D-101, for shops that never went live. Built (#297) and run on production 2026-12-08: `delux` deleted; the pilot restarts on `dcac`. [Plan](modules/platform/plans/W2-36-delete-shop.md).

### D-148 Items with no stock at the opening still get their legacy cost, by cost lines in the opening (2026-12-09)
- **Context:** on `dcac` after the `dec08` opening (9 Dec), the owner found items with no cost on the items page (e.g. ABEA004). The opening had a line only for items in stock, so the 4,129 items at 0 had no average cost, last cost, last supplier or cost floor, while the migration doc (§3, §5) keeps a legacy cost for every item. A sale of one below 0 posted at cost 0.
- **Decision:** the opening gets a **`cost` line** for each item with no stock line whose legacy cost is known (the D-103 rule: valuation rate, last purchase, opening rate unless above Retail, cost price). It has no quantity and no value: it sets the item's average cost, and its last purchase, **only when the item has no average and nothing on hand** (an item already sold below 0 at no cost waits for its first receipt, whose D-124 correction charges those sales), so the floor follows (CAT-06) and the journal is unchanged. Items with no legacy cost are listed in `zero-stock-no-cost.csv`. For a shop whose opening is already posted, `legacy:opening --costs-only` writes a second, cost-only opening (`<label>-costs`) for the items still without a cost. Migration 0032 allows the new line kind.
- **Alternatives:** last cost only (no cost on the items page, no floor, sales below 0 still at 0); writing `item_costs` directly (not from a document, so a rebuild would lose it and `posting-check` would flag it, rule 4); waiting for go-live (the pilot sells these items without a cost or a floor).
- **Trade-off:** pilot sales of such an item made before the cost-only opening keep cost 0 (posted documents don't change, rule 3).
- **Status:** Accepted (owner, 2026-12-09, in chat, with the plan's three recommendations: average and last cost, `dcac` now with `--costs-only`, the items with no legacy cost left without and listed). [Plan](modules/migration/plans/W2-38-zero-stock-costs.md).

### D-149 Labour Charges on a bill are the fitter's money: a liability per fitter, paid at the cash desk every day (2026-12-10)
- **Context:** the staff demo (9 Dec). Fitters outside the shop fit parts in customers' cars, and the customer wants the fitting on the bill. The shop collects it and pays each fitter at the end of the day. The new system had no way to bill it: selling it as an item would count the fitter's money as shop sales and profit, and nothing tracked what each fitter is owed.
- **Decision:**
  - **Labour Charges** lines on the bill: a fitter (from a dropdown of the shop's fitters) and an amount, nothing else. Inside the bill's subtotal and total; never reduced by the bill discount; no floor or price approval; a bill of Labour Charges only is allowed. The fitter's name is printed on the bill.
  - **Fitters** are parties with a fitter account (like suppliers), kept on the party ledger under a new role, `fitter`.
  - **The books:** each line `Cr LABOUR_PAYABLE (fitter)` on a new liability, **2150 Labour payable (fitters)**; never `SALES`, COGS or stock. The desk pays a fitter with a new cash-out kind, **Fitter payment** (`Dr LABOUR_PAYABLE (fitter) / Cr CASH_DRAWER`). A void reverses it like every line.
  - **Payable the same day:** Labour Charges on bills whose cash is in, and at once on bills on account or by bank. The desk refuses paying a fitter more than that.
  - **A limit:** any salesman adds Labour Charges; one above the shop's limit (Rs 10,000 to start, set by the owner on a new *Sales settings* screen) needs a manager's PIN.
  - **Returns:** not refunded unless a manager includes them (`labour_refund`, PIN and reason); the refund comes off the fitter's account.
- **Alternatives:**
  - a "labour" item sold like a part: the fitter's money in sales and profit, no balance per fitter, and the bill discount and floors would apply to it;
  - an expense when the fitter is paid, with the labour as sales: profit overstated each day by what the fitters earn, and nothing tracks what is owed;
  - a job list with usual prices (first mockup): the owner wants it simpler (10 Dec).
- **Trade-off:** a new line type through the counter, sync, posting and returns, and every report that sums bills has to keep Labour Charges apart from sales.
- **Status:** Accepted (plan merged 2026-12-10, #306; owner's answers 9–10 Dec in chat, with the mockup: overpaying refused, every salesman adds, owner and manager edit fitters, start at zero, PIN above Rs 10,000 set on a new *Sales settings* screen). [Plan](modules/pos/plans/W2-39-labour-charges.md).

### D-150 Bill details shows the bill as the counter printed it, with the back office's facts beside it (2026-12-10)
- **Context:** the owner, 10 Dec: the back office's bill page (W2-10, D-125) shows a bill as cards, not as the bill the customer holds.
- **Decision:**
  - The page draws the bill as the counter's printed sheet: the shop's name and header lines, *SALE BILL*, *RETURN* or *EXCHANGE*, the bill's facts, the lines in the print's columns (# · Code · Description · Qty · Unit · Rate · Disc · Amount, by D-139's rule), the bill code and policy line, the totals and payments, and *VOID* across a voided bill.
  - Cost and profit, the cash handover, approvals and the bill's history sit beside the sheet. With `cost.view`, a switch (*As printed* / *With cost and profit*) adds Cost and Profit columns to the sheet.
  - The header lines and policy are those set now for the bill's branch and counter. The bill code's bars show on screen only.
  - **Print is unchanged (D-125):** the page on A4, headed with who printed it and when, with no bars.
- **Alternatives:** keep the cards; print the counter's own bill from the back office (a separate task if wanted).
- **Why:** the page reads like the paper in the customer's hand, and the office's facts stay apart from what the customer got.
- **Status:** Accepted (owner, 2026-12-10, in chat; plan #311): the bars on screen only, and each line's location left off the sheet. [Plan](modules/reports/plans/W2-40-bill-sheet.md).

### D-151 A posted goods receipt and purchase return show as documents; a staff member is saved with one Save (2026-12-11)
- **Context:** the owner, 10–11 Dec: once posted, a goods receipt and a purchase return still look like their draft forms, greyed out; a staff member's page needs two Saves for details and roles. The customer and supplier pages stay as they are (owner, 11 Dec).
- **Decision:**
  - A **posted** goods receipt or purchase return (current, replaced, cancelled, or a cancellation) is drawn as a document: the shop's head, *GOODS RECEIPT* or *PURCHASE RETURN*, the supplier and receipt boxes, the lines, the totals, signature lines, and a stamp on a version no longer current. The supplier's account before and after, the stock moved and the history sit beside it. A draft keeps its form (W2-16).
  - A staff member's details and roles save with **one Save**, all or nothing: `PATCH /api/users/:id` takes the roles too, in one transaction. A bar lists the unsaved changes, and leaving with changes asks first. Password and PIN stay instant actions.
- **Alternatives:** keep the greyed forms; two calls behind one button, which could save half.
- **Why:** posted paper reads as paper, as Bill details does (D-150); one Save can't be half done or forgotten.
- **Status:** Accepted (owner, 2026-12-11, in chat; plan #313): *Print* prints the document alone on A4 with its signature lines; a version no longer current still shows the supplier's account, marked *Not current*. [Plan](modules/purchasing/plans/W2-41-documents-and-staff-save.md).

### D-152 Every list and report page has one filter row, one search, and its figures at the foot (2026-12-11)
- **Context:** the owner, 11 Dec, on the Bills list: the figures card in the middle adds little, the filters take a lot of space, and the search box needs a better place (Bills has two). All three come from the shared report frame (D-116), so they change every page on it; the owner saw all of them drawn and chose all pages.
- **Decision:**
  - On every page drawn with the report frame (40 pages), the filters are **one slim row of buttons** that show their values; Period, From and To are **one Dates button**; a set filter is orange with an ×, and *Clear filters* clears all but the dates.
  - **One search box, first in the row:** the server's search where there is one (Bills, Returns, the money lists, Stock and value), otherwise it searches the rows shown; the tables' own boxes go.
  - **The key figures move to a totals row at the foot of the list**, sticky while scrolling and printed once; a page without a list shows them as a bar at its end.
  - Only on Bills, the Salesman filter is removed for now (the API keeps it).
- **Alternatives:** change the Bills page alone (the other pages would differ from it); keep the figures card and only compact the filters.
- **Why:** the list gets the space, every page works the same way, and the figures sit where a total is read: under the column it adds up.
- **Status:** Accepted (owner, 2026-12-11, in chat; plan #315): the six statement pages keep their search, as the one box in the row; Sales over time and Day reconciliation have none. [Plan](modules/reports/plans/W2-42-list-filter-row.md).

### D-153 The back office shows grey placeholders the shape of the page while loading, dims old rows while updating, and says when a load fails (2026-12-11)
- **Context:** the owner, 11 Dec: the loading UI "does not seem perfect". About 40 screens show "Loading…" in place of the page (which then jumps), a fast answer flashes it, a report blanks out on every filter change while the other lists keep stale rows with no sign, the back office opens on a blank "Loading…" page, and three screens get failures wrong (Items says "No items" on a server error, Bill details says "not found", and a dropped connection loads forever).
- **Decision:**
  - **First load:** what doesn't need the data (title, filters, search, column headings, labels) draws at once; only the data waits, as soft grey shapes where it will go, pulsing gently (still under *reduce motion*). CSV, Print and a document's actions are off until it is there.
  - **Loading again:** the old rows stay, dimmed and not clickable, with a thin orange bar and *Updating…*.
  - **Timing:** nothing grey for the first 250 ms; once shown, at least 300 ms. Only the newest request counts.
  - **A failed load** says "*Page* could not be loaded" with **Try again**, keeps the filters, and never shows as an empty list. A dropped connection is a failure.
  - **Opening the back office** draws its own frame in grey.
  - One hook (`useLoad`) and a few pieces in the back office's kit do it for every screen; no data-fetching library. The POS doesn't change (D-127).
- **Alternatives:** a spinner or "Loading…" text, as today; a sweeping shimmer in place of the pulse; grey rows on every filter change in place of dimming; a centred logo when the back office opens; a data-fetching library (TanStack Query) with caching between visits, more than one shop's back office needs now and a change to every screen's code.
- **Why:** the page keeps its shape, so nothing jumps; a quick answer just appears; an update is visible without losing what was there; and a failure is never mistaken for "nothing found".
- **Status:** Accepted (owner, 2026-12-11; plan #318). The mockup's four questions (the 250 ms wait, the pulse, dimming on a filter change, the frame at opening) as drawn, owner in chat. [Plan](modules/platform/plans/W2-44-loading-states.md).

### D-154 The goods receipts and purchase returns lists move onto the report frame (2026-12-11)
- **Context:** the owner, 11 Dec: *Goods receipts* and *Purchase returns* have no search or filters. They are not on the report frame, so D-152 didn't reach them, and they show only the latest 200 documents, so older ones can't be found from the list.
- **Decision:** both lists are drawn with the report frame, as Bills is: one Dates button (from *This month*, up to 92 days), *Supplier* and *Status* (Any, Draft, Posted, Cancelled), one server search (the document number, the supplier's bill number, the supplier's name), the count and total at the foot, CSV and Print. Drafts are listed first whatever the dates. The 200 cap goes.
- **Alternatives:** a search box on today's lists (still capped at 200, and unlike every other list); a Supplier filter alone.
- **Why:** every list in the back office works the same way, and any document can be found again.
- **Status:** Accepted (owner, 2026-12-11, in chat: "Yes, go ahead", the choices as proposed). [Plan](modules/platform/plans/W2-44-loading-states.md#part-d-the-goods-receipts-and-purchase-returns-lists-on-the-report-frame-owner-2026-12-11), part D.

### D-155 Back-office sessions last 48 hours unused and 7 days at most; an ended session goes back to sign-in (2026-12-08, numbered after the merge with staging)
- **Context:** D-081 ends a back-office session after 2 hours without a request and 12 hours after sign-in, so people sign in at least daily. And the back office only asked who was signed in when the page loaded: a session that ended under an open screen made every call fail with `401` while the screen still looked signed in.
- **Decision:**
  - **A session ends 48 hours after its last request, and 7 days after sign-in at most.** `expires_at` is that sliding end, moved with `last_seen_at` (at most every 5 minutes); the lookup keeps one condition, `expires_at > now`.
  - **The cookie slides with it:** whenever the end moves, the same cookie is sent again with a `Max-Age` to the new end. The token never changes, so there is nothing to refresh and concurrent requests can't race.
  - Sign-out, password changes and resets, deactivation and the shop wipe still end sessions at once: the session is looked up on every request, as before.
  - **In the back office, a call refused `401 unauthenticated` returns to the sign-in screen** with *"Your session ended"*, and signing in again returns to the screen the person was on. Keyed on the error code, since `wrong_password` and `login_failed` are 401s too.
- **Alternatives:** JWT access tokens with rotating refresh tokens (access can't be revoked until it expires, and rotation needs a guard against concurrent refreshes); no cap at all (a stolen cookie lives while it is used every 48 hours); 30 days.
- **Why:** a back office opened every day or two stays signed in, while revocation stays immediate and a session still ends within a week.
- **Trade-off:** a shop PC left signed in stays usable by anyone for up to 48 hours instead of 2; people sign out, or the PC locks its screen.
- **Status:** Accepted (owner, 2026-12-08, in chat). Amends D-081's session limits. [Plan](modules/platform/plans/session-48h-idle-and-401.md).

### D-156 Back-office tables have a tinted heading row and lines to the edges; CSV and Print are icons at the end of the filter row; the page is white (2026-12-12)
- **Context:** the owner, 12 Dec, on the table view: the heading row is white like the rows, the row lines stop 6 px short of the table's box, Download CSV and Print are word buttons at the top of the page, and the page behind everything is grey. The owner chose from a mockup, then asked for the plan with the recommended answers.
- **Decision:**
  - **Every back-office table** (the 40 report-frame pages and the 25 other screens with tables) has a **heading row with a light grey fill** (`--head-tint`), semibold names and a stronger line under it. The fill is for the screen only.
  - **The heading's fill and the row lines run to the box's edges**; the text stays where it is (14 px in).
  - **Download CSV and Print are outline icon buttons at the right end of the search and filters row**, named by a tooltip and for screen readers. The search and the filters stay where they are. A page with no such row keeps them at the top right of the page head.
  - **The back office's page is white** (in dark, the panel colour). Boxes keep their borders. The sign-in and connect pages stay as they are.
  - The back office's own table pieces and box (`apps/backoffice/src/ui`) do it, with a lint rule against `packages/ui`'s; the POS doesn't change (D-127).
  - **Lists keep scrolling, with no pages** (W2-11).
- **Alternatives:** keeping the grey page with the other changes; a blue or warm heading fill; moving the filters to the right with the icons; the icons in the page head; pages or *Show more* under a list; changing the report pages only.
- **Why:** the heading reads as a heading, the table reads as one block from edge to edge, the list's actions sit beside the list they act on, and every table in the back office looks the same.
- **Status:** Accepted (owner, 2026-12-12; plan #325). [Plan](modules/platform/plans/W2-45-table-view.md).

### D-157 The counter has a Stock position screen; every role sees the cost price there, hidden until C (2026-12-12)
- **Context:** the legacy system's *Stock position* screen, where a salesman reads an item's stock, price and cost price, mostly to know how far to bargain. On 2026-11-15 (W1-27) the owner said *no cost on the counter*; on 2026-12-12 the owner asked for the legacy screen back, chose from a mockup and answered four questions.
- **Decision:**
  - **`Alt+I` opens Stock position** on the counter: its own search box, opened with the counter's search text, the counter's own search, and a table: Code · Item · Rack · **Stock in hand** (the Shop's quantity only) · **Sale price** (always the default tier, Retail) · **Cost price**. `Enter` adds the selected item to the bill; `Esc` closes.
  - **The cost price is the last purchase price**, not the average cost.
  - **Every role sees it**, through a new counter-only permission `pos.cost.view` in every role template and on every existing role. **It is hidden until `C`** and hides again after 10 seconds.
  - **It is kept on every counter** (a synced `item_cost_prices`, kept by posting with `item_costs.last_cost`), so it works offline.
  - **The back office's `cost.view` doesn't change:** the average cost, profit and stock value stay with the owner, manager, purchaser and accountant, and never leave the server.
  - This **supersedes W1-27's "no cost on the counter"** for the cost price only. The floor and the average stay off this screen.
- **Alternatives:** a panel for one item; no cost for salesmen (the floor only); the average cost; both costs; the cost fetched from the server when asked (online only); the cost in the shop's letter code; the Godown, Mechanic, Wholesale and Floor as columns; Stock in hand as Shop and Godown together.
- **Why:** salesmen bargain with the cost in mind, as they do today; one table compares similar parts at a glance; hidden until a key keeps it off the customer's side of the screen; kept on the counter, it works when the internet doesn't.
- **Status:** Accepted (owner, 2026-12-12; plan #331, its three questions as recommended: `Alt+I`, only *Last bought* under the table, the cost price kept on every counter). [Plan](modules/pos/plans/W2-48-stock-position.md).

### D-158 The counter finds any counter's bill of the last 90 days, shows it as an invoice and prints a marked copy (2026-12-15)
- **Context:** a customer comes back about a bill made on another counter. `Alt+P` Reprint lists only this counter's bills; `F3` finds the branch's bills only to build a return; the back office's Bill details (D-150) needs a back-office sign-in. On 2026-12-15 the owner asked for a lookup on the counter, chose from a mockup and answered four questions.
- **Decision:**
  - **`Alt+P` opens Find bill**, replacing the Reprint list: one search (`F3`'s: number, scanned code, date, phone, customer) over the branch's bills of the last 90 days and this counter's own; with nothing typed, today's bills of every counter. **Anyone unlocked**, no PIN.
  - **A bill opens read only as an invoice** filling the window: header, *Bill to* with the customer's phone and balance (shown to every role), a status stamp, ruled lines, totals bottom right. No amount in words.
  - **Another counter's bill comes whole from the server** through a device read of the back office's bill answer **without cost**, for the device's own branch; offline, the counter shows the summary it keeps.
  - **`P` prints a copy as today's bill**, with the REPRINT band naming the counter it was printed on; each copy goes to the audit log, as today. A copy of another counter's bill needs the server.
- **Alternatives:** keep Reprint on `Alt+P` and add a key; view only, no copy; copies offline from the summary; the copy as an A4 invoice; the server's balance; older bills; other branches.
- **Why:** the customer is served at the counter they walk up to; the lookup works offline from data every counter already has; a copy is always the bill the customer got, and marked as a copy.
- **Status:** Accepted (owner, 2026-12-15; plan #336, its three questions as recommended: `Alt+P` replaces Reprint, the balance as `F4` shows it, every copy's band names the printing counter). [Plan](modules/pos/plans/W2-49-find-bill.md).

### D-159 A bill is corrected in the back office by a new version; the books, the stock and the cash desk take only the difference (2026-12-16)
- **Context:** salesmen put a wrong item, quantity, bank, payment split or customer on a bill. After the desk has the cash, Void is refused (D-099) and a Return reads as goods coming back; case 3 (half bank, then all cash) is stopped at the counter, and a wrong bank needs a journal voucher. On 2026-12-16 the owner asked for a quick fix by the owner or a manager, chose the back office over the counter on a mockup, and answered its questions.
- **Decision:**
  - **Amends D-002:** a printed bill is still never changed. The owner or a manager (`sales.bill.correct`) **corrects** it in the back office: a new version **C02-S000412-1** (then -2) replaces it, and the old one is marked *Not current*, as receipts and returns are amended (D-143, D-144).
  - **Anything on the bill may change:** lines, Labour Charges (also after the fitter was paid: it comes off his next pay), the payment, the customer (prices follow the counter's tier rule; an amount on account moves).
  - **The books take only the difference** (posting rules §4.6, source `sale_correction`), dated the correction's own business date: pieces removed come back at their own cost, added ones go out at the average, revenue moves in Sales (a removed line was never sold), and cash goes through cash-in-transit and the desk's queue.
  - **The payment opens as it was paid;** a bank or wallet row removed, lowered or moved asks whether the bank received it (required, kept with the name). *Yes* opens a give-back: cash at the desk, or by transfer from the owner with its reference.
  - **Which bills:** sales up to `correction_window_days` old (90), with no return, not voided, and **only once the desk has the cash** (or with no cash part). Before that, the counter's Void stays the way.
  - **The desk** settles the difference as a queue row tagged *Correction* and prints the corrected bill; **Fitter pays back** is a new desk entry for a fitter who owes the shop.
- **Alternatives:** an edit inside a dialog (9 Dec mockup); the correction in the counter's cart (dropped 16 Dec); a return plus a new bill (today's detour); correcting while the cash still waits (later, not now); asking no bank question (a wrong guess either loses money or leaves a bank ledger wrong).
- **Why:** the owner fixes a mistake in one page without accounting knowledge; the original stays as printed, both versions and the reason are kept; the ledgers stay append-only, balanced and rebuildable, and closed days and months never change.
- **Status:** Accepted (owner, 2026-12-16; plan #341, as written: over a credit limit follows the counter's `pos.credit.over_limit`). [Plan](modules/pos/plans/W2-50-correct-a-bill.md).

### D-160 The back office pays suppliers and takes customer receipts in cash from the safe; never from the drawer (2026-12-16)
- **Context:** W2-51. A supplier payment, a customer receipt and a goods receipt paid with the bill could name only a bank; expenses and transfers already offered the safe (D-108). The owner pays suppliers from the safe and asked for cash there.
- **Decision:**
  - **Amends D-105 and D-108:** a supplier payment (`SP`), a customer receipt (`CR`) and a goods receipt paid with the bill may be paid from, or received into, **the safe** (`CASH_SAFE`) as well as a bank. A null bank on a payment or receipt means the safe, as on an expense; a goods receipt has `paid_from_safe`.
  - **Never the drawer:** the back office still never posts to `CASH_DRAWER` (D-108). A supplier paid from the drawer is the desk's cash-out (W1-11).
  - **The safe below zero is a warning, not a refusal:** any back-office document paying out of the safe (expenses and transfers too) is confirmed once when the safe's ledger balance on its date would go below zero.
  - Permissions are unchanged (`acc.payment.create`, `acc.receipt.create`).
- **Alternatives:** the drawer as well (would break the blind count, D-098); a journal voucher for each safe payment (today's detour); refusing a payment that takes the safe below zero (the ledger can trail the real safe).
- **Why:** cash paid at the office comes from the safe, and the books should say so in one step; the drawer stays equal to its count.
- **Status:** Accepted (owner, 2026-12-16, with the W2-51 plan). [Plan](modules/accounting/plans/W2-51-pay-from-safe.md).

### D-161 Red toasts in the back office close by themselves after a few seconds (2026-12-18)
- **Context:** D-127 (owner answer 6) kept a red toast (a problem that isn't one field's) until it was closed. On Correct a bill (W2-52) the whole bill's problems became red toasts, and the owner found them staying forever.
- **Decision:** **amends D-127's answer 6:** every red toast in the back office closes by itself after **6 seconds**; the × still closes it sooner. Green toasts still close after 4 s. Problems with a field still show at the field and stay until fixed. The counter is unchanged.
- **Alternatives:** Correct a bill only (the first version of this change; the owner then said "All screens"); the same 4 s as a green toast (a problem gets a little longer to be read).
- **Why:** a toast that stays piles up with each press and has to be closed by hand; the problem that matters stays at its field.
- **Status:** Accepted (owner, 2026-12-18, in chat: "All screens"). [Plan](modules/pos/plans/correct-bill-toast-fades.md).

### D-163 Correct a bill shows and changes discounts, on one sheet (2026-12-19)
- **Context:** W2-52 built Correct a bill as four cards. A line's discount could only be made by lowering its rate, and the bill discount wasn't shown: the page sent the old one back. The owner asked for a page that doesn't look like cards, and for discounts on each item and on the whole bill.
- **Decision:**
  - **One sheet:** a white page with the correction on one sheet. The bill's facts (sold, counter, price list, salesman) are in one line under the heading; Customer, What was wrong and Note are in one row; LINES, then PAYMENT beside the totals. Small outlined add buttons, as on Create goods receipt; **Add a line** adds an empty line.
  - **A line's discount** is a Disc column: the rupees below the list price the line was sold against. Typing it sets the rate (whole rupees, D-056: one that doesn't split evenly over the quantity is refused, not rounded). The request still carries only the rate.
  - **The bill discount** is a box in the totals. The server refuses one above the lines, and one whose share takes a line below its floor needs `pos.price.below_floor`, as a price does on this page (W2-50). An unchanged discount isn't judged again. There's no discount-limit check here, for prices or the bill discount, as W2-50 built it.
- **Alternatives:** a facts block beside the fields like an invoice (R3 A1); the facts in a side column on a flat page (R3 B); a discount in percent; a discount-limit check for managers (none today on this page).
- **Why:** the page reads like the bill being corrected, and a discount is called a discount, as on the printed bill (Disc column, W2-27).
- **Status:** Accepted (owner, 2026-12-19, with the W2-53 plan). [Plan](modules/pos/plans/W2-53-correct-a-bill-sheet.md).

### D-164 A return or exchange is corrected in the back office by a new version; the books, the stock and the cash desk take only the difference (2026-12-21)
- **Context:** W2-54. After Correct a bill (D-159, D-163) the owner asked whether a return can be corrected too. Today a wrong return is fixed only by the counter's Void, the same day and before the refund is paid out; after that by a second return, a new sale, a stock move or a journal voucher, each reading as something it isn't.
- **Decision:**
  - **Amends D-159's scope:** the owner or a manager (`sales.return.correct`, answer 2) corrects a return or exchange (answer 1) in the back office: a new version **D05-S000007-1** replaces it, the old one is marked *Not current*, as bills, receipts and purchase returns are (D-143, D-144, D-159). A whole return can be cancelled (answer 5).
  - **What may change:** the returned pieces and lines of the same original bill, each line's condition and reason, the Labour Charges refunded, an exchange's sold lines, and how the refund was given. **Not** the original bill or the customer (D-100).
  - **The books take only the difference** (posting rules §4.7, source `return_correction`), dated the correction's own business date: more pieces come back at the original line's cost (D-044), fewer leave at the cost they came in at, a condition change moves stock between the Shop and Damaged at the same cost, and `SALES_RETURNS` moves by the refund's difference. A refund is always `refundFor`, never typed.
  - **"Returned so far" counts only current versions** on the server, the counters and the reports.
  - **Which returns:** up to `return_window_days` old (30, answer 3), not voided, not replaced, and **only once the desk has paid the refund out** (or with no cash part). Before that, the counter's Void stays the way.
  - **The money:** a transfer refund removed, lowered or moved asks whether the bank sent it (required, kept with the name). The difference goes to the desk's queue as a *Correction* row, a payout or a collection. Too much refunded to a customer allowed credit may go on their account (answer 4).
- **Alternatives:** keeping today's detours (a second return, a new sale, a journal voucher); correcting on the counter; correcting while the refund still waits at the desk; letting the original bill or the customer change.
- **Why:** the same one-page fix the owner has for bills, with the printed return kept as it was, both versions and the reason kept, and the ledgers append-only, balanced and rebuildable.
- **Status:** Accepted (owner, 2026-12-21, with the W2-54 plan as written: the five answers as recommended). [Plan](modules/pos/plans/W2-54-correct-a-return.md).

### D-165 A return or exchange is voided like a bill while its refund is still at the desk; the server takes the void (2026-12-21)
- **Context:** found while planning W2-54. The POS spec (§18, §19) says a return can be voided before its payout, and the counter offers it (`Alt+V` lists today's `S` documents). But the void's schema took no amount below zero, so the server refused the void as `bad_schema`: the counter took the return as voided while the server kept it, and its refund stayed in the desk's queue. No pilot void was affected (none from 10 to 21 Dec).
- **Decision:**
  - **The server takes a void of a return or exchange** (`SaleVoidV1`/`V2` take a negative `saleTotal` and `saleCashDue`). It posts as any void (posting rules §4.4): the return's entry swapped, its pieces back out at the cost they came back at, flagged below zero.
  - **Amends D-099 and D-111 for refunds, the other way round:** a cash refund is known from the desk (paid out: no void), and offline the counter asks *Has the cash desk already paid out the refund for this return?* (`refund_paid` when Yes). A refund sent by bank, wallet or card left the shop at the counter: `refund_sent`, no void. A refund credited to the account asks nothing. Before, a void of a return asked nothing.
  - **A refund paid out for a voided return all the same** (offline, either order) is accepted and flagged `refund_paid_for_void` (high), recorded only (a desk from before would refuse an unknown kind in its push result).
  - **A voided return took nothing:** what a bill's line has been returned by, on the server, counts only returns that aren't voided (the counter already did).
- **Alternatives:** the counter stops offering Void on a return (then a wrong return is paid out first and corrected later, W2-54).
- **Why:** the counter and the server must agree on what a void is, and a refund is only undone while its money is still in the shop, as D-111 says for a bill.
- **Status:** Accepted (owner, 2026-12-21, in chat: "Server accepts voids"). The refund question and `refund_sent` follow D-111; for review on the fix's PR.

### D-166 Categories are added and renamed in the back office by whoever edits items; the margin stays the owner's (2026-12-22)
- **Context:** W2-55. The W1-15 plan gave the Categories screen "name, parent and the floor margin", but only the margin was built, and nobody noticed: every category came from the legacy import. After go-live nothing is imported, so a new kind of product would have had no category.
- **Decision:**
  - **Adding and renaming need `cat.item.edit`** (owner, manager, purchaser), as items and brands do; no new permission. **The floor margin stays the owner's** (`cat.price.edit`, D-104). A category added without a margin starts at **5 %** (PRD Q2), one constant in `packages/domain`.
  - **The code never changes** once added, as item codes start with it (`ABEA` → `ABEA001`): letters, digits and dashes, up to 10. **Two categories can't have one name**, whatever its letter case and spaces.
  - **One window** adds and edits, on the Categories screen and from the item form's search (*Add category "…"*). The margin moved from a box in every row into it.
  - **No delete:** a wrong name is corrected, and the new name shows in past reports too.
- **Alternatives:** only the owner adds categories; a delete for unused ones; the margin box kept in every row; a parent category (the shop's list is flat).
- **Why:** whoever enters a new product must be able to finish it; prices, and the floor under them, stay one person's decision.
- **Trade-off:** until go-live, an import gives a category that is also in legacy its legacy name and the 5 % margin back; one added only here stays. On the go-live checklist.
- **Status:** Accepted (owner, 2026-12-22, with the mockup, its four choices and the W2-55 plan). [Plan](modules/catalog/plans/W2-55-add-and-rename-categories.md).

### D-167 An item not bought since July gets the legacy cost price as its last cost (2026-12-22)
- **Context:** W2-56. On the counter's Stock position (D-157) most items showed no cost price. The opening took the last cost only from the purchases in the legacy dump, which start on 1 July 2026: 5,714 of 20,252 items. The migration doc mapped the legacy `CostPrice` to it, but the importer used that only as a fallback for the average (D-103).
- **Decision:** the opening gives an item, as its last cost, its last purchase in the dump, else the legacy **cost price**, else its opening cost. The last two have **no supplier and no date**. A cost line sets the last cost of an item that has none, even when it already has an average (D-148 set both or neither); a purchase in this system is never replaced, and the next receipt replaces a legacy price. `--costs-only` covers every item with no last cost, so `dcac` gets them now, from a second opening with no stock, money or journal entry.
- **Alternatives:** the average cost for every such item (the cost price is what salesmen see today, and where both a purchase and a cost price exist they are equal for 5,697 of 5,714); writing `item_costs` directly (a rebuild would lose it, rule 4); go-live only (the counters use the screen today); the 48 items with no cost price left blank.
- **Trade-off:** a legacy price can be old, and nothing on the counter says so; the goods receipt's "10 % above the last purchase" warning shows more often.
- **Status:** Accepted (owner, 2026-12-22, in chat, with the plan's two recommendations). [Plan](modules/migration/plans/W2-56-legacy-cost-price.md).

### D-168 The counter finds items by the letters of their code (2026-12-23)
- **Context:** W2-57. The counter took text as the start of a code only when it had a digit (W1-03, a rule made for part numbers), so `CLCD` found nothing though 120 codes start with it. All 20,252 codes are 4 letters, then digits, and the letters are the category.
- **Decision:** a new last rank, 5: a word of **4 or more letters** may also match by starting the item's **own code**. It combines with other words (`CLCD sony`). Ranks 1–4 keep their items and their order; rank 5 comes after them, active items first, then by code. At most 50 results, as before.
- **Alternatives:** letters in rank 3 (would put codes above names: `HORN`, `PLUG`); 3 letters (mixes several groups); the letters alone, without other words (119 of the 268 groups have more than 50 items); more than 50 results.
- **Trade-off:** `CLCD` and `Enter` now adds the first item of the list, as `belt` and `Enter` already does; until now it did nothing.
- **Status:** Accepted (owner, 2026-12-23, in chat). [Plan](modules/pos/plans/W2-57-search-code-letters.md).

### D-169 The counter gets a new look on today's layout; prices and discounts are typed on the line (2026-12-24)
- **Context:** W2-59. The owner found the counter's screen too busy, turned down three new layouts and kept today's, then refined it on 31 mockup boards (22 to 24 Dec) and accepted them.
- **Decision:**
  - **The POS look changes**, which D-127 had frozen. The change stays in `apps/pos`: the counter has its own colours, `packages/ui` isn't edited and the back office stays as it is. The look pictures stay as the guard and are re-taken with each part. The counters stay Light (D-121).
  - **The line:** price and discount are linked boxes, with one stored price. The discount is for the whole line, in rupees or percent. One that doesn't split into whole rupees takes the price down to the next whole rupee and shows the real discount; the back office's *Correct a bill* still refuses it (D-163). List and floor prices leave the line; a price approval still shows them.
  - **Keys (D-053):** every key keeps its meaning. The bottom bar has *More* (`F1`, new), *Return*, *Recall* and *Stock position*; the other keys show on their own buttons or in *More*. Every pop-up still ends with *Cancel (Esc)* and a main button named after its action (`Enter`), and it never changes size.
  - **One approval pop-up**, in one step, for every approval; `Esc` goes back to the pop-up it came from. Who may approve doesn't change (D-130).
  - **Recall** over an open bill swaps with one `Enter` (D-140). **Reissue** holds an open bill first. **Split** gives the rest to the first part nobody typed in.
  - **Stock position** goes from 13 columns to 8 (D-157) and **Find bill** loses its counter and lines columns (D-158). What they show and to whom doesn't change.
  - **Building:** the six parts collect on one branch, `w2-59-counter`, and reach `staging` in one pull request, so January's fixes are released without them (an addition to D-080). It goes live after the first full week of January has closed.
- **Alternatives:**
  - the three layouts shown on 23 Dec: a side panel for payment and customer, today's screen only tidied, buttons first;
  - releasing before go-live: 8 days left, the final import in them, and staff trained on today's counter;
  - releasing part by part: old and new pop-ups side by side, and urgent fixes would carry unfinished parts;
  - restyling `packages/ui`: it would change the back office.
- **Why:** less to read and fewer pop-ups for the sale done hundreds of times a day, without giving up the layout and the keys the staff know.
- **Trade-off:** a branch that lives for some weeks and must be kept in step with `staging`; the pale table heads the owner chose are under the usual contrast (about 2.5 : 1); a line discount can round here but not in the back office.
- **Status:** Accepted (owner, in chat): the look on 2026-12-24; the plan with its five questions as recommended (the rounding, the cash desk, the timing, all at once, recent customers) on 2026-12-25. Amends D-053, D-127, D-140, D-157 and D-158, and D-163 for the counter. [Plan](modules/pos/plans/W2-59-counter-redesign.md).

### D-170 The shop opens on the new counter (2026-12-25)
- **Context:** D-169 kept the new counter (W2-59) back until the first full week of January had closed. All six parts were built and green on 25 Dec, a week before the opening.
- **Decision:**
  - **The new counter goes out in the release before the opening**, together with the two fixes of today's counter (W2-61, W2-62). The shop opens on it on 1 Jan 2027.
  - **The owner tries it first.** It goes to the staging site from its open pull request (the `deploy:staging` label), and is merged into `staging` only after the owner's word. Until then `staging` holds the two fixes alone, so they can still be released without it.
- **Alternatives:**
  - after the first full week of January, as decided the same day (D-169): the staff would learn today's counter and change to another one a week or two later;
  - the two fixes first and the new counter some days later: two releases in the last week instead of one.
- **Why:** the owner wants the shop to start on the counter it will keep.
- **Trade-off:** a week, with the rehearsals in it, to try the new counter and show it to the staff. Going back stays possible: both counters keep the same local database and bill format, so one release brings today's counter back and no bill is lost.
- **Status:** Accepted (owner, in chat, 2026-12-25). Amends the timing in D-169.

### D-171 The counter's worker refuses to delete its database files (2026-12-25)
- **Context:** W2-63. The storage library deletes the counter's whole database when it can't open it. Current Chrome refuses that while another window holds the files; Chrome 109, on the shop's Windows 7 PCs, lets it through. Counters lost their setup in the pilot; from go-live, unsynced bills would go with it (rule 9).
- **Decision:** the worker that owns the database refuses every delete in the browser's file storage, except the library's own empty check file. When the files can't be opened, the counter stops with its message and everything stays.
- **Alternatives:**
  - patching the library (`pnpm patch`): the release build would have to change days before the opening, and the patch be made again for each version;
  - a lock that allows only one window: the page from before the release doesn't know it, and a delete for another reason would still go through;
  - another storage for SQLite: a new way of storing bills a week before the opening.
- **Why:** old Chrome then behaves as today's does, which kept the setup in every test.
- **Trade-off:** it replaces a browser function inside this one worker. A test runs the real library, so a new version that deletes in another way is caught.
- **Status:** Accepted (owner, in chat, 2026-12-25). [Plan](modules/pos/plans/W2-63-storage-kept.md).

### D-172 Find bill and Void are buttons of the bottom bar (2026-12-25)
- **Context:** W2-64. D-169 put *Find bill* and *Void* under More, beside *Price tier* and *Counter health*. After trying the new counter, the owner wants both in sight.
- **Decision:** the bottom bar has six buttons: *More*, *Return*, *Recall*, *Stock position*, *Find bill* and *Void*. More keeps *Price tier* and *Counter health*. *Clear* shows its key and is red, as the one button beside the bill that can't be undone.
- **Alternatives:** More as it was, with the two actions known only by their keys: a new salesman doesn't find them.
- **Why:** both are used every day.
- **Trade-off:** half the room for messages beside the buttons, so the longest nine are worded shorter.
- **Status:** Accepted (owner, in chat, 2026-12-25); the red of *Clear* is a proposal the owner is asked about. Amends D-169. [Plan](modules/pos/plans/W2-64-counter-buttons.md).

### D-173 A counter loads a new version by itself, only when nobody is unlocked (2026-12-25)
- **Context:** W2-65. An open counter never got a new version: the browser looks for one only as a page loads, and `F5` is blocked. And only an open bill held one back (POS spec §8), so once a counter looks regularly, it would load the page again in the middle of a return, a customer payment, a drawer count or a print.
- **Decision:**
  - The counter looks every hour, when the connection comes back and when it locks.
  - The new version loads only when nobody is unlocked, half a minute after the last key or click. Not during the setup.
  - The page that loads again waits up to 10 seconds for the old one to let go of the database's files, before it says that the database can't be opened.
- **Alternatives:**
  - leaving it: each fix needs every POS window closed and opened by hand, unless the shop closes them every night;
  - keeping *no open bill* and adding each pop-up to it: one forgotten is a payment or a count lost;
  - the library's own way of starting again (`forceReinitIfPreviouslyFailed`): it failed 8 of 8 times;
  - the server telling the counters: an hour is soon enough, as releases go out after 20:00.
- **Why:** a counter locks after 3 minutes without use and at closing time, so its turn comes every day, and nobody can be in the middle of something on the staff list.
- **Trade-off:** a counter in use without a break stays on the old version until it locks; the server accepts the previous one. Going back to an older release reaches the open counters too: if the newer one changed the counter's own database, they stop until a repaired release is out (runbooks).
- **Status:** Accepted (owner, in chat, 2026-12-25). Amends D-089. [Plan](modules/pos/plans/W2-65-counter-updates.md).

### D-174 The cash desk gets one list and one amount; what is selected is orange (2026-12-26)
- **Context:** W2-66. The new counter (D-169) left the cash desk in its old look, which the owner finds too busy. On the counter the selection is blue, a returned item can't be taken off the bill, and *Counter health* is a list of technical lines.
- **Decision:**
  - The desk shows one list of waiting bills, a box per salesman, with refunds and voided bills in it, and the selected bill's one amount beside it. Its figures move to *Today's cash*, its fitters to *Cash out*, and the complete bill can be viewed.
  - *Cash out* and *Receive payment* are one screen each. The optional *Reference* (cash out) and *Note* (customer payment) go; the slip's number goes in the note.
  - At the close, what stays in the drawer starts as the float the session opened with (it was everything counted, D-098).
  - What is selected is orange on the POS only. The back office keeps its blue.
  - A returned item can be deleted from the open bill, and an approval given for the return stays: less comes back, at the prices the manager saw.
  - It goes live with the opening if the owner's check on staging is finished by 29 Dec, else after the first full week of January. The small counter part can go out before. This is an exception to the PRD's freeze (bug fixes only from 19 Dec), as D-170 was.
- **Alternatives:**
  - *receive* and *pay out* as two lists: refused by the owner, one person's bills would be in two places;
  - tabs for bills, fitters and voided bills: drawn first, still too busy;
  - a new approval after each delete: a manager called for a smaller refund.
- **Why:** the desk's work is one bill at a time; everything else is looked at now and then.
- **Trade-off:** voided bills and fitters have no panel of their own any more, so a tag and a number on *Cash out* have to be enough.
- **Status:** Accepted (owner, in chat, 2026-12-26). Amends D-097, D-098, D-111, D-149 and D-169. [Plan](modules/cash-desk/plans/W2-66-cash-desk-and-counter.md).

### D-175 The lock screen gets the shop's own look, and the counter opens out of it (2026-12-27)
- **Context:** W2-67. The staff see the lock screen all day, and it still looked as before the new counter (D-169). A manager went through three screens to unlock someone.
- **Decision:**
  - A white background with a brake disc, the time and date, and the staff as square tiles with initials, five in a row.
  - Choosing a name blurs the background, and the counter opens out of the same blur. The blur is a picture of its own: a live one is too slow for the shop's PCs.
  - Whoever used the counter last is chosen. Typing works anywhere, so the short-code box goes, and so does the line that every bill is recorded under the person who unlocked.
  - A locked person is shown as locked at once, and a manager unlocks them on one card.
  - What a scanner types there is never tried as a PIN.
  - It is merged to `staging` when it is done (owner, 27 Dec), not from 11 January as proposed. The next release carries it.
- **Alternatives:** the dark version, wallpapers that follow the time of day, avatars, a plain white background: all drawn, and passed over by the owner.
- **Why:** the steps stay the same (name, PIN, `Enter`), and every rule of the PIN stays as it was.
- **Trade-off:** the disc suits an auto parts shop; another trade needs a picture of its own later. Profile pictures are a feature of their own.
- **Status:** Accepted (owner, in chat, 2026-12-27). Amends D-169 for the lock screen. [Plan](modules/pos/plans/W2-67-lock-screen.md).

### D-176 Fitters are a tab at the cash desk, and Cash out chooses by drop-downs (2026-12-27)
- **Context:** W2-68. Since D-174 the fitters are inside *Cash out*: the cashier opens a pop-up to see who can be paid, and it doesn't show which bill a fitter still waits for. With six buttons and a row for every fitter, the owner finds the pop-up too busy.
- **Decision:**
  - Under the scan box are two tabs, *Bills* `B` and *Fitters* `F`, each with its number. The number on *Cash out* goes. A scan or a bill's digits bring the bills back.
  - A fitter shows on the right with one amount and today's jobs by bill. *Pay fitter* opens *Cash out* filled in; nothing is paid before the `Enter` there.
  - *Cash out* has two drop-downs, what for and who or what, beside the amount and the note. The six buttons, their number keys and the fitters' rows go.
  - No rule of money changes: `fittersToPay`, `checkCashMovement` and the voucher stay.
  - It is merged to `staging` when it is done (owner, 27 Dec), not from 11 January as proposed. The next release carries it.
- **Alternatives:** *Fitter payment* taken out of *Cash out* once the tab exists: refused by the owner, both ways stay; a key to change the amount on the tab: the box in *Cash out* does it.
- **Why:** who can be paid, and for which bill, is looked at while a fitter stands at the desk; that needs a place of its own, not a pop-up.
- **Trade-off:** two tabs again, after D-174 refused three as too busy; refunds and voided bills stay in the bills' list. The desk changes again days before the opening.
- **Status:** Accepted (owner, in chat, 2026-12-27). Amends D-149 and D-174. [Plan](modules/cash-desk/plans/W2-68-fitters-tab.md).

### D-177 Payment methods are shown or hidden in the back office, and the payment buttons have one row (2026-12-27)
- **Context:** W2-69. The payment buttons take two rows under the bill, and the shop doesn't use *Raast* and *Card* as buttons of their own. The owner wants the room for the bill, and asked whether to remove the two methods or to be able to hide them.
- **Decision:**
  - *Accounting → Payment methods* has a switch for each method, *At the counter*. *Cash* and *On account* are always on; the server refuses to hide them too.
  - Hiding is only for new payments. What was paid keeps its method, its name and its bank, in reprints, corrections, the bills list and the reports.
  - A bill from a counter that hadn't heard of the change yet is accepted and posted as usual (rule 7).
  - A method without a bank can't be switched on: its payments couldn't be posted.
  - The payment buttons have one row, with *Split* at its end. Only when all seven methods are on does *Split payment* keep a row of its own.
- **Alternatives:** deleting Raast and Card, refused because saved bills point to them and a shop may get a card machine later; a switch on the counter itself, refused because it takes room and any salesman could hide a method by mistake.
- **Why:** the active flag was there and the counters already obeyed it; only the switch was missing.
- **Trade-off:** a customer who pays by Raast is recorded as a bank transfer, so the reports no longer show Raast apart.
- **Status:** Accepted (owner, in chat, 2026-12-27). Amends D-012, D-053 and D-169. [Plan](modules/pos/plans/W2-69-payment-methods-shown.md).

### D-178 The POS gets a light and dark switch in its top bar, kept per counter (2026-12-29)
- **Context:** W2-70. D-121 kept the POS light. The owner now wants to choose, and reviewed a mockup of the counter in dark on 29 December.
- **Decision:**
  - A switch with a sun and a moon in the top bar, on the counter and the cash desk. Any person may press it.
  - Each counter remembers its own theme, in its browser: not synced, no new column. It starts in **Light**.
  - The lock screen, the setup and stop screens and everything printed stay light.
  - No *System* choice, and no shortcut key.
- **Alternatives:** a manager's setting in the back office (W2-08), refused because it needs a new column and sync for one press; a theme per person, refused because the light in the shop belongs to the place; `Alt+N`, refused by the owner.
- **Why:** it changes only how one screen looks, and one press puts it back.
- **Trade-off:** the lock screen is bright after a dark counter; a dark one needs pictures of its own. The switch is the one thing on the counter without a key (POS-03).
- **Status:** Accepted (owner, in chat, 2026-12-29). Replaces D-121; amends D-067, PLT-13 and POS-03. [Plan](modules/platform/plans/W2-70-pos-dark-theme.md).

### D-179 Stock position sorts by its headings, over everything found (2026-12-29)
- **Context:** the owner wants to sort the Stock position table and asked whether by a *Sort by* box or by the columns. Three ways were drawn: the headings, one box, and a box with a direction button (the owner's idea).
- **Decision:**
  - A press on a heading sorts, the next reverses, the third goes back to the best match. In the table `←` `→` choose the column and `S` reverses.
  - The order covers every item found, before the cut to 50; the count then says *50 of 312 items*.
  - A new search text always goes back to the best match.
  - The cost price can be sorted only while it is shown.
- **Alternatives:** the *Sort by* boxes, passed over because they need two presses and always take room; sorting only the 50 shown, refused because "lowest price" would be wrong without saying so; keeping the order for the next search, refused because `Enter` adds the first row.
- **Why:** the arrow stands on the column being read, nothing is added to the screen until it is used, and the back office's reports already sort this way.
- **Trade-off:** a heading doesn't look like a button; a faint mark on each and the keys in the bar have to show it.
- **Status:** Accepted (owner, in chat, 2026-12-29). Adds to D-157 and D-169. [Plan](modules/pos/plans/stock-position-sort.md).

### D-180 Held bills are on every counter and in the back office; only an owner deletes one (2026-12-29)
- **Context:** a held bill lived only on the counter that made it, was seen only by whoever held it, and was deleted at 04:00. Since held bills print pick lists (D-140), parts could leave the shelf for a bill that then disappeared, with no PIN and no record.
- **Decision:**
  - A held bill **syncs to every counter of the branch and to the back office**, and nothing deletes it by itself. The limit of 20 per counter goes.
  - **Only an owner deletes one**, with or without a pick list: the permission `pos.held.delete`, in no role template (the Owner's `*` covers it). The server checks it: a delete by anyone else is kept, flagged `held_delete_not_permitted`, and the bill stays held.
  - **One counter at a time:** the server agrees to each opening. Without the internet a counter opens only what it held itself. A bill that is open on a counter with no contact for 3 minutes is taken over with an owner's PIN.
  - **What came off is recorded**, not forbidden: between a recall and the next hold or the sale, with who and when. The last line can't be taken off.
  - **Clear puts a recalled bill back** as it was when it was recalled; `F8` keeps the changes.
  - **The sale counts for whoever held the bill** in the sales reports. The printed bill and the cash desk name the person who finished it, who carries the cash.
  - **How:** each thing that happens to a held bill is a signed document of a new family **`P`** (`C03-P000012`), and the bill's state is worked out from all its steps by one function in `packages/domain`, so it is the same whatever arrives first. The sale document doesn't change.
- **Alternatives:** sending the held bill as one row that changes (refused: two counters could overwrite each other, and nothing would say who did what); a *Held bills* tab at the cash desk (owner: no); a back-office list that refreshes by itself (owner: a *Refresh* button instead); building it after the opening week (owner: release it as soon as it has passed on staging).
- **Trade-off:** a salesman who never holds, hands parts over and presses Clear is not covered; the shop's rule is that no part leaves the shelf without a pick list or a bill. Two counters can still bill one held bill when one of them is offline: both sales are kept and the second is flagged `held_billed_twice`.
- **Status:** Accepted (owner, in chat, 2026-12-29). Amends D-099 (held bills stay on the counter, per person, until the day closes) and D-140. [Plan](modules/pos/plans/W2-71-held-bills-everywhere.md).

### D-181 The pick list has a barcode that opens its held bill (2026-12-30)
- **Context:** a held bill is on every counter (D-180), but the salesman still looks for it in the recall list, where many are only *Walk-in*, while the customer stands there with its pick list in his hand. D-140 kept the pick list without a barcode.
- **Decision:**
  - The pick list gets a barcode. Scanned in the counter's search box, or in the *Recall* pop-up, it opens the held bill as it is now, by the same rules as *Recall*. At the cash desk it is refused as a held bill, not a finished one.
  - The barcode holds **the number of the step that printed the list** (`C03-P000128`), so a list printed again has a new number and every paper of the bill works. A counter finds its own numbers itself and asks the server for the others. Nothing new is stored.
  - **Still no prices and no total** (owner, 2026-12-30): the paper goes through many hands and must not look like a bill.
- **Alternatives:** one number per held bill in its synced row (refused: a migration on the server and on every counter, for the same result); a code made from the bill's id (refused: nobody can read it out or type it).
- **Trade-off:** without the internet a list printed on another counter can't be looked up; a counter may not open such a bill then anyway.
- **Status:** Accepted (owner, in chat, 2026-12-30). Amends D-140. [Plan](modules/pos/plans/W2-72-pick-list-barcode.md).

### D-182 The pick list shows prices and an estimated total (2026-12-30)
- **Context:** D-140 and D-181 kept every price off the pick list, because the paper goes through many hands and must not look like a bill. The client asks for prices, labour charges, discounts, subtotal and total on it.
- **Decision:**
  - The pick list prints *Rate*, *Disc* and *Amount* per part, Labour Charges, *Subtotal*, *Discount* and **Estimated total**, by the bill's own rules and from one function in `packages/domain`.
  - *Not a bill · no payment taken* is larger, in a box, and stands again under the total.
  - **Show prices** is a tick box when holding, ticked. Without it the list prints as before. `Alt+K` prints it the way it was chosen.
  - **A price that still needs a manager's approval doesn't print:** the list then prints without prices.
  - **The back office's held bill** shows and prints the same figures, discounts included. It stays an office copy, without boxes, lines to sign or a barcode.
- **Alternatives:** prices on every list (refused: the shopkeeper's copy doesn't need them); a separate *Estimate* print (refused: two papers for one job, and only one would have the barcode).
- **Trade-off:** a paper with a total can still be taken for a bill by someone who doesn't read it; the cash desk refuses its barcode.
- **Status:** Accepted (owner, in chat, 2026-12-30). Amends D-140 and D-181. [Plan](modules/pos/plans/W2-73-pick-list-prices.md).

### D-183 The back office prints the counter's bill (2026-12-31)
- **Context:** *Print* on Bill details printed the whole page on A4, with cost, profit, the cash handover and the history (D-125, D-150). The owner wants the bill alone, the same as the counter prints.
- **Decision:**
  - *Print* gives the counter's bill: one template in `packages/print`, used by the POS and the back office, on the paper of the shop's print setting (A5 landscape at Delux), with the barcode.
  - It is marked **REPRINT** with who, when and *printed in the back office*, and **each copy goes to the audit log**, as a counter's copies do (D-093, D-158).
  - **Cost and profit never print with it;** they stay on the screen.
  - The old version of a corrected bill prints *NOT CURRENT* with the number that replaced it, and no barcode.
- **Alternatives:** the back office's own copy of the template (refused: the two would drift apart); an A4 office print beside it (refused: the browser's own menu still prints the page).
- **Trade-off:** a print cancelled in the print window is logged as a copy, because a page can't see the cancel.
- **Status:** Accepted (owner, in chat, 2026-12-31). Amends D-125 and D-150. [Plan](modules/reports/plans/W2-74-bill-print-and-on-hand.md).

### D-184 A bill can carry a note, printed under its lines (2026-12-31)
- **Context:** the salesman can't write anything on a bill, so it goes on the paper by hand and is gone with it. *Correct a bill* has a box called *Note*, but it says why the bill was corrected and never prints.
- **Decision:**
  - A bill, a return and an exchange can carry **one note, optional, up to 200 characters**, written beside the totals at the counter. It goes with the bill through hold, recall, void and reissue, and is part of the document once the bill is paid.
  - It prints as *Note:* under the lines, on every copy. It doesn't print on the pick list.
  - It never stops a sale: the counter tidies it (spaces, line breaks, control characters, length) and never refuses it.
  - **A correction in the back office can change it,** also when nothing else changes. The correction's own explanation is now called **Details** and still never prints; **Note** is the bill's own, on *Correct a bill* and *Correct a return*.
- **Alternatives:** a row of its own above the totals (refused by the owner: it takes lines from the cart); a button that opens a window (refused: nobody sees that a note is there); one field for both notes (refused: the shop's own reason for a correction would print on the customer's paper).
- **Trade-off:** a server on the version before refuses a bill that has a note; it waits on its counter until the newer version is back.
- **Status:** Accepted (owner, in chat, 2026-12-31). [Plan](modules/pos/plans/W2-75-bill-note.md).

### D-185 Find bill has periods and sorting, and stays open behind a return (2027-01-01)
- **Context:** Find bill could only search. Yesterday's bills needed a typed date, a week or a month couldn't be seen, and a list stopped at 200 bills without saying so. Return closed it, so after *Cancel* the bill had to be found again. Each print made the pop-up look as if it closed and opened.
- **Decision:**
  - Six **period buttons**: Today, Yesterday, This week, This month, Last month, 90 days. It opens on Today. A bill number, a scanned bill or a date is always looked for in all 90 days; a name or phone in the chosen period.
  - **The headings sort** the whole period, and the order stays when the period or the text changes (Stock position drops it there, D-179). The 200-bill limit goes.
  - **A corrected bill is listed once, on the day it was sold,** with the time of the sale, and has a grey *Corrected* tag. Its number column holds only the number; a green dot marks this counter's own bills.
  - **Return opens over Find bill,** which closes only when the return is on the bill. With a bill open at the counter, Find bill stays and says why no return can start.
  - **While it prints, the counter's screen is made invisible instead of being taken away,** so nothing on it moves.
- **Alternatives:** a dropdown for the periods (one press more, and it hides which period is on); buttons on the empty screen (refused by the owner); a corrected bill on both days, as the list did (a bill with today's time under *Yesterday*); printing from a hidden frame (a second page to style and load, for what one CSS rule does).
- **Trade-off:** the periods reach back 90 days only, which is what a counter keeps. Older bills are in the back office.
- **Status:** Accepted (owner, in chat, 2027-01-01). [Plan](modules/pos/plans/W2-76-find-bill-periods.md).

### D-186 Find bill also finds bills by an item on them; a return from such a bill needs a manager's PIN (2027-01-02)
- **Context:** a customer with a part and no bill, and no phone or name on the bill, could only be helped by opening the day's bills one by one.
- **Decision:**
  - Find bill's search box also takes **an item**: its name, code, size, part number or barcode. Text that fits no bill lists the items sold in the period; text that fits both lists the bills, with one row above them for the items. A scanned bill, a whole bill number and a date never look for items.
  - An item opens **every bill with it** in the period, with its quantity and price on each. A chip above the table names it until it is left.
  - **A return started while the chip shows needs a manager's PIN,** always: from whoever may approve a return without a receipt (`pos.return.no_receipt`). It is recorded as an approval kind of its own, `item_found_return`, and the back office names it *Return, bill found by item*.
  - Looking at a bill and printing a copy need no PIN, and a return of a bill found by its number, date, name or phone is as before.
- **Alternatives:** no PIN (refused by the owner: a part without a bill could be matched to another customer's bill, past the PIN of a return without a receipt); the existing `no_receipt_return` kind (the report would say that there was no bill).
- **Trade-off:** someone can note a bill's number from an item's list and search by that number, which asks for no PIN; the server can't tell either. A server on the version before refuses a return with this approval; it waits on its counter until the newer version is back.
- **Status:** Accepted (owner, in chat, 2027-01-02). [Plan](modules/pos/plans/W2-77-find-bill-by-item.md).

### D-187 A payment's reference is optional, for money in and money out (2027-01-02)
- **Context:** every payment but cash and on account needed its reference (D-012): at the counter, at the cash desk, in *Correct a bill* and *Correct a return*, and on a refund by transfer. The owner asked for it to be optional everywhere. Posting never reads it, and it is free text that nothing checks against the bank.
- **Decision:** the box stays on every screen, marked *(optional)*. The bank is still asked where a method has several (D-131), and a refund by transfer and money sent back in a correction still need the same approval or permission.
- **Alternatives:** still required for money sent out (advised first; the owner chose one rule for staff, and the PIN is the real protection); a switch per method on the *Payment methods* page.
- **Trade-off:** a payment without a reference is looked up on the bank's statement by its amount and date, which is harder when two are the same on one day.
- **Status:** Accepted (owner, in chat, 2027-01-02). Amends D-012. [Plan](modules/pos/plans/W2-78-reference-optional.md).

### D-188 A discount is only what somebody typed as one; the approval still looks at what is paid (2027-01-02)
- **Context:** a line's discount is its list price less its price (D-139, D-169), so a lower price printed and counted as a discount nobody had typed. The owner wants the two apart.
- **Decision:**
  - **Price and discount are two boxes that don't change each other.** The discount comes off the price in the price box. *Disc* prints only for a typed discount; a lower price prints as the *Rate*.
  - **The approval doesn't change:** what is paid after both, against the list price, the seller's limit and the floor.
  - **The reports** show *Lower prices* beside *Discounts given*; together they are the figure of before.
  - **A changed quantity** keeps the price of a piece, so a typed discount follows it, as before.
  - Bills from before stay as they are and print as they printed.
- **Alternatives:** approvals for typed discounts only (a salesman could pass his limit by calling it a price); only the paper changed (the boxes would still fill each other); a lower price in no report.
- **Trade-off:** the customer no longer sees on paper that a lowered price was below the list price.
- **Status:** Accepted by the owner (2 Jan 2027). Amends D-139, D-163, D-169 and D-182. [Plan](modules/pos/plans/W2-79-price-and-discount-apart.md).

### D-189 On a bill line `D` is the item's discount and `Shift+D` the bill's (2027-01-02)
- **Context:** the line's discount had no key, and `D` opened the bill's (D-092). In a line's box every letter went to the search as the start of a scan (D-169), so `Q` after `P` left the line. On the lines, a scan that starts with `Q`, `P` or `D` lost its first letter.
- **Decision:**
  - `Q`, `P` and `D` go to the quantity, the price and the discount, from the line and from one box to another, and keep what was typed. `Shift+D` opens the bill discount.
  - A scan is told by its speed there too, as in the note (D-184), and goes to the search whole.
  - The cursor stays in the search after an item is added.
- **Alternatives:** `D` kept for the bill and another letter for the item (the headings' own first letters are easier to learn); `Tab` alone (two or three presses, and nothing shows it); the cursor in the new line's quantity after adding (an extra key for every item that needs no change).
- **Trade-off:** staff relearn one key; a scanner slower than 50 ms a key would still lose a first letter.
- **Status:** Accepted (owner, in chat, 2027-01-02: *use D for items*). Amends D-092 and D-169. [Plan](modules/pos/plans/W2-80-line-keys.md).
