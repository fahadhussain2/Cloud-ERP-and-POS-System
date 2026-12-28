# Go-live checklist (Delux, 1 Jan 2027)

Open items that must be settled before, or soon after, go-live. Each line names where it was decided. Tick it in a PR when it's done.

## Before go-live

- [x] **Raast and bank-transfer payments:** both post to HBL for now (W1-08 owner answer 1, D-095). Changing the bank later is an edit to `infra/db/tenants/delux.json` and a setup re-run.
- [x] **Re-run the Delux setup on production** after W1-08 is released (done 2026-11-12 with the Wave 1 release, #148; posting-check clean): it adds 1190 *Posting suspense*, marks the default tax code and maps Raast and bank transfer to HBL (`sudo erp-tenant setup prod delux`), then `sudo erp-tenant posting-check prod delux`.
- [ ] **Tell the staff before the pilot (1 Dec)** (D-113, the screens no longer say it): until go-live, items, prices and imported customers still change in the legacy app (the final import overwrites them), and purchases, transfers, adjustments and accounting entries in the new back office are practice, removed by the pilot wipe; the legacy app still gets them all.
- [ ] **From go-live, purchases are entered only in the new back office** (D-105): supplier bills as goods receipts, returns, bank payments; cash for a supplier is paid at the desk. Until then in the legacy app.
- [ ] **From go-live, items and prices change only in the new back office** (D-104): until then in the legacy app, since the final import overwrites the catalog. Tell the staff on the go-live day.
- [ ] **Category names corrected before go-live** (W2-55, D-166): correct them in the legacy app too. The final import gives a category that is also in legacy its legacy name and the 5 % margin back; one added only in the new back office stays. After the final import, set any margin that isn't 5 % again.
- [ ] **Credit limits:** migrated credit customers start with no limit (D-085). Set limits from the `parties/credit-customers.csv` report.
- [ ] **Mechanic tier:** mark which customers are mechanics (`partyTiers` in `tools/legacy-import/mapping/dcac.json`) and re-run the import (W0-13 owner review).
- [x] **Bill header:** the legacy database has only the shop name. Since the W1-25 release (PR #158) the owner sets the real name (*Delux City Auto Corner*), address, phone and any extra lines in the production back office (Shop → *Shop and bill*, D-112). Set on production 2026-11-13 and printed on a production counter. Later changes are made on the same screen; counters print them from their next pull.
- [ ] **The 2026 dump:** a current dump in its own folder under `sql_dump/`, before the rehearsals (PRD Q11, W0-12). Then re-run rehearsal 1 on it: `legacy:stage`, `legacy:import`, `legacy:opening` (W1-14 owner answer 2).
- [x] **Legacy stock document types and the quantity rule:** settled by rehearsal 2 (D-102): every item matched the legacy Closing Stock report of 5 Nov 2026.
- [ ] **On each dump day:** run the legacy Item Wise Closing Stock report for the same day as the dump, after closing, and put it per item into `out/<label>/legacy-closing.csv`; `closing-compare.csv` must be empty (D-102), and `cost-compare.csv` reviewed: only `report_zero`, opening rates above Retail and a few rupees of rounding are expected (D-103).
- [x] **The masters on production** (W1-14 owner answer 3): first loaded 2026-11-13 from `nov2026` (the dump of 5 Nov) with `docs/runbooks/load-masters-production.md`: 20,163 items with their identifiers, vehicle tags and prices, 377 parties, the legacy expense accounts; posting-check clean. Newer dumps load the same way until go-live (D-104); the review list's fixes (price 0, cost above price, credit terms) come with them.
- [ ] **The pilot opening (by ~28 Nov):** a dump taken after a day close in the last days of November, its masters and opening loaded into production over an SSH tunnel, `posting-check prod dcac` (W1-14 owner answers 2, 3).
- [ ] **The legacy report totals** on each dump day: Closing Stock quantity and value, Customer and Supplier Outstanding into `legacy-totals.json` (W1-14 owner answer 4).
- [ ] **Top 20 customer and supplier balances signed off** from the reconciliation report (migration doc §8).
- [ ] **The pilot restarts on `dcac` (9 Dec, D-147):** `delux` was wiped and then deleted on production (8 Dec, W2-36). Next: `dcac` set up from `infra/db/tenants/dcac.json` (`ssh -t … sudo erp-tenant setup prod dcac`), its masters and opening loaded with `--tenant dcac`, `posting-check prod dcac`, the back-office settings set again (bill header, label template, stock settings, bank accounts, staff and PINs), every counter cleared and enrolled.
- [ ] **Items with no stock on `dcac` (W2-38, D-148):** after its release, `legacy:opening --tenant dcac --label dec08 --as-of 2026-12-09 --date 2026-12-09 --costs-only`, dry run, draft, `--post` (runbook: load masters, the cost-only opening), then `posting-check prod dcac`. The final run needs nothing extra: its opening has the cost lines.
- [x] **Cost prices on the counter for `dcac` (W2-56, D-167):** posted 2026-12-22 (`dec14-costs`): 14,354 of 14,354 items have a last cost, 184 with none to give; the counter shows them (owner). The run: after its release, `legacy:opening --tenant dcac --label dec14 --as-of 2026-12-15 --date 2026-12-15 --costs-only`, dry run, draft, `--post` (runbook: load masters), then `posting-check prod dcac`. **W2-56 must be released before the final run**, whose opening then has them.
- [ ] **The final run (31 Dec, after the legacy day close):** step by step in [the night of 31 December](runbooks/go-live-night.md), tried on a throwaway database 2026-12-25. In short: every counter's outbox at 0 on the device health page; a production backup; `ssh -t … sudo erp-tenant wipe-pilot prod dcac`; the wipe removes every counter (D-123): clear each PC's site data and enrol it again (new codes, e.g. C04); stage, import and `legacy:opening --post` the final dump with the counted drawer and bank statements; the reconciliation signed; `sudo erp-tenant go-live prod dcac 2026-12-31`; `posting-check prod dcac` (D-101). Rehearse it on production 27 to 29 Dec, all but `go-live`.

- [ ] **Bill print test at the shop** (speed and barcode scan) by mid-November, with real bills once checkout exists (W1-01, deferred; the printer is an HP LaserJet P1005, so lower risk than the dot-matrix assumption).
- [ ] **Label template on production** (W1-17, D-106): the owner opens Catalog → Print labels → Label template and sets the shop abbreviation **DCAC** and **Label items that already carry the maker's barcode: on** (40 × 28 mm, 1 mm margin, the name printed).
- [ ] **Label print test on the Zebra** (W1-17): on the PC that prints labels, print a posted receipt's labels (print dialog: the Zebra, Margins: None, Scale: 100 %); scan three at a counter (the item comes up) and compare with a legacy label side by side.
- [ ] **Stock settings on production** (W1-18, D-107): the owner opens Stock → Stock settings and checks that the approval limit is **Rs 10,000** and that **no route needs receiving** (the Godown is in the same building).
- [ ] **Staff roles for stock** (W1-18): the storekeeper has the Purchaser role (drafts transfers); only the owner and the manager post transfers and adjustments.
- [ ] **Who keeps the books** (W1-19, D-108): if Delux has an accountant, they get their own login with the Accountant role; otherwise the owner keeps the books. The manager has no accounting.
- [ ] **Expense categories and bank charges** (W1-19): the accountant checks Accounting → Expense categories against the legacy expense heads, and adds a *Bank charges* category (on its own expense account) for card settlement and bank fees.
- [ ] **Hide Raast and Card on production** (W2-69, D-177): after its release, the owner switches them off in Accounting → Payment methods, and tells the staff that a Raast payment is taken as *Bank*. Until then the counters keep two rows of payment buttons.
- [ ] **The first lock** (W1-19): after go-live the books are locked up to 31 Dec 2026 (the go-live mark); Accounting → Periods shows it, and the first month to lock is January 2027, once it is checked.

## After go-live

- [ ] **Catalog clean-up** from the import reports (W0-13 owner review): 258 items at price 0, 14 with cost above price, 7 duplicate names, PartNo values kept as specs (5,566).

## Not doing

- ~~**Backblaze B2 card**~~: no paid services (D-087). Backups stay within B2's free tier.
