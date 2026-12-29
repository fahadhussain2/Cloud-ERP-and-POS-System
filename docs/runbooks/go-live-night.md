# Runbook: the night of 31 December (the final run)

**What it does:** the shop closes on the legacy app on Thu 31 Dec 2026 and opens on the new system on Fri 1 Jan 2027. The pilot's bills are wiped, the last legacy figures are loaded, the counters are set up again and the books up to 31 Dec are locked (D-101, [migration doc](../05-LEGACY-MIGRATION.md) §4 and §9).

**Who:** the owner, at this PC. Claude reads the output with you, but never sees a password. One more person helps with the counters.

**Shell:** Git Bash, from the repo root (`cd "/d/Zorbix Products/Cloud-ERP-and-POS-System"`), as in [Load the masters](load-masters-production.md). That page explains the tunnel and the password; this one is the order of the night.

**In every command**, `final` is the label of tonight's dump and `dcac` the shop. The importer's default shop is `delux`, so **never leave out `--tenant dcac`**.

## Rehearse it first (27 to 29 Dec)

- **On production, for real:** steps 1 to 8 with that evening's dump and its own label (e.g. `dec28`), `--as-of` that day and `--date` the next one. The pilot then goes on from the fresh figures. **Not step 9** (*go-live*): it can't be undone.
- **Note the time of each step** in the table at the end. Together they must take under an hour, without the dump and the counters.
- **Already tried on this PC** with the `dec14` dump in a throwaway database: the results are at the end.

## Before 31 Dec

- [ ] The release with the recall fix (W2-60) is on production.
- [ ] **The release with the new counter** (W2-59, D-170) and the fixes W2-61, W2-62 and W2-63 (a counter never deletes its own database) is on production, some days before the 31st. Before it, every counter shows nothing waiting (Settings → Counters). After it, open each counter once: it still has its setup, and it shows the new screen.
- [ ] **The release where counters get new versions by themselves** (W2-65) is on production, if it is released before the opening. Close and open the POS window once more on every counter: the version before it doesn't look for a new one. Counter health (`Alt+S`) then shows the new version.
- [ ] **The new counter tried on a shop PC** (Windows 7, Chrome 109): the page fits the screen, and typing and scanning keep up.
- [ ] **The staff have seen the new counter** and sold, returned and held a bill on it.
- [ ] One restore drill since the real data went in, logged in [restore drills](../modules/devops/restore-drills.md). At most one per UTC day, so not on the 31st.
- [ ] Category names corrected in the legacy app too: the import brings its names back (D-166).
- [ ] The mechanics (`partyTiers`) and credit limits (`partyCredit`) in `tools/legacy-import/mapping/dcac.json`, if you want them loaded (D-085).
- [ ] Everyone who sells has a login and a PIN, tried on a counter.
- [ ] Bank statements can be opened on the night: Soneri, HBL, Meezan 1 to 3, JazzCash and Easypaisa.
- [ ] No release to `main` on the 31st, unless it repairs something.

## The night

### 1. Close the legacy app

1. The last sale and the last purchase are entered in the legacy app.
2. **Then** the legacy day close, and nothing after it. In December the legacy app dated bills entered after its day close as the next day. Tonight that is 1 Jan, outside its period (07-2026 ends on 31 Dec).
3. **Don't open a new period in the legacy app** before the dump is taken: it starts a new database, and the dump must come from the one used in December.
4. Print or save three legacy reports as on 31 Dec: *Item Wise Closing Stock*, *Customer Outstanding*, *Supplier Outstanding*.
5. Count the drawer.

### 2. The counters have nothing waiting

- Every pilot counter is online, and the back office → Settings → Counters shows **Nothing waiting** for each.
- A counter that still has bills: leave it on and online until it shows 0. The wipe refuses while any counter has some.
- **Held bills go with the wipe** (W2-71): nothing in *Recall* (`Shift+F8`) survives it. Bill what can be billed before the last sale. For the rest, print back office → Sales → **Held bills**, and each one's page: those jobs are held again on 1 Jan.
- Close the POS on every counter.

### 3. The dump and its files

Script the December database in SSMS as before, into its own folder under `sql_dump/`. Then:

```bash
export PATH="/c/Program Files/nodejs:$PATH"
```
```bash
pnpm db:up
```
```bash
pnpm legacy:stage --label final --dump ../../sql_dump/<folder>
```

In `tools/legacy-import/out/final/` (never in git):

- `opening-inputs.json`: the counted drawer and each statement's balance, in rupees:
  ```json
  {
    "accounts": {
      "1110": "<drawer>",
      "1150": "<Soneri>",
      "1160": "<HBL>",
      "1161": "<Meezan 1>",
      "1162": "<Meezan 2>",
      "1163": "<Meezan 3>",
      "1170": "<JazzCash>",
      "1171": "<Easypaisa>"
    }
  }
  ```
- `legacy-totals.json`: `closingStockQty`, `closingStockValue`, `customerOutstanding`, `supplierOutstanding`, from the three reports.
- `legacy-closing.csv`: the stock report per item (`item,qty,rate`). Without it the comparison per item waits.

### 4. A backup

```bash
ssh admin@204.168.217.64 sudo erp-db backup
```
```bash
date -u
```

**Write that time down.** Production can be restored to that minute.

### 5. The tunnel, the password and a dry run

Open the tunnel, read the password and set the target (steps 2 and 3 of [Load the masters](load-masters-production.md)). Then:

```bash
pnpm legacy:import --tenant dcac --label final --dry-run
```
```bash
pnpm legacy:opening --tenant dcac --label final --as-of 2026-12-31 --date 2027-01-01 --dry-run
```

**Check before going on:**

| Look at | It must say |
|---|---|
| The import | *retired* 0 everywhere, or items you know were removed |
| `out/final/reports/opening/periods.csv` | period 07-2026, and the last date of every table is 31 Dec at most. A row on 1 Jan: use `--as-of 2027-01-01` here and in step 8 |
| *Stock per item = legacy Closing Stock report* | *pass*, and `closing-compare.csv` is empty |
| *customers* and *suppliers* on the screen | the totals of the legacy reports, with the bank customers apart (W2-23) |
| Items not found in the shop | only items made in the legacy app since the last import; step 7 brings them |

> **This is the last point where nothing has changed.** If a figure is wrong and you can't explain it, stop here. The shop opens on the legacy app tomorrow and you try again another night.

### 6. The wipe

```bash
ssh -t admin@204.168.217.64 sudo erp-tenant wipe-pilot prod dcac
```

It asks for the shop code again. It removes the pilot's bills, held bills, desk documents, postings and ledgers, and every counter. Items, customers, suppliers, staff, PINs and settings stay.

- *refused: unsynced documents on C04*: go back to step 2 for that counter.
- *refused: the shop is live*: stop and call Claude. Step 9 was already run.

### 7. The masters

```bash
pnpm legacy:import --tenant dcac --label final
```

The same counts as its dry run. If it stops halfway, run it again.

### 8. The opening

First the draft, then the reports, then the posting:

```bash
pnpm legacy:opening --tenant dcac --label final --as-of 2026-12-31 --date 2027-01-01
```

Open `tools/legacy-import/out/final/reports/opening/reconciliation.html` and check the drawer and bank figures in `opening-trial-balance.csv`. A wrong input: correct the file and run the same command again; it replaces the draft.

```bash
pnpm legacy:opening --tenant dcac --label final --as-of 2026-12-31 --date 2027-01-01 --post
```
```bash
ssh admin@204.168.217.64 sudo erp-tenant posting-check prod dcac
```

**Sign it off:** every check says *pass*, except two that always differ:

- *Stock quantities agree with legacy running balances*: the legacy running balance isn't reliable (D-102).
- *Stock value* and *Unit cost per item* against the report: only `report_zero`, opening rates above Retail and a few rupees of rounding in `cost-compare.csv` (D-103).

Read the top 20 customers and suppliers in `opening/parties/`.

> **Until step 9 the run can be repeated:** wipe again (step 6), correct, load again (steps 7 and 8). A posted opening can't be corrected any other way.

### 9. Go live

**Only once step 8 is signed off.** After this no wipe is possible, and the books up to 31 Dec are locked.

```bash
ssh admin@204.168.217.64 sudo erp-tenant go-live prod dcac 2026-12-31
```
```bash
ssh admin@204.168.217.64 sudo erp-tenant posting-check prod dcac
```

Close the tunnel (`Ctrl+C`) and forget the password:

```bash
unset PGPASSWORD LEGACY_TARGET_URL
```

### 10. The counters

For each PC, the cash desk too:

1. Clear the site data of `pos.zorbixtechnologies.com` in its browser. Its bills were at 0 in step 2.
2. Back office → Settings → Counters → *Create a one-time code* (*Sales counter* or *Cash desk*). Type it on the PC within the hour.
3. Wait until the catalog has loaded. The counter gets a new code; the pilot's codes aren't used again (D-123).
4. Unlock with a PIN and search three items: name, price and stock are right.
5. `Alt+S`: storage is permanent, nothing is waiting.

**Make no test bill.** It would be a real bill in the real books, and until 04:00 it would carry the date of 31 Dec, which is locked.

## The morning of 1 January

- [ ] Counters online, and the cash desk's session opened with the counted drawer.
- [ ] **The first real bill with you beside it:** it prints, its barcode scans at the desk, the money is received.
- [ ] That bill shows in the back office under Sales → Bills, and the stock of its item went down.
- [ ] Settings → Counters: nothing waiting, no gaps.
- [ ] Tell the staff: items, prices and purchases are entered only in the new back office from today (D-104, D-105).
- [ ] The legacy app stays installed, **to look things up only**.
- [ ] In the evening: `posting-check prod dcac`, the drawer close, and Sales → Day reconciliation.

## Going back

| When | What to do |
|---|---|
| **Before step 6** | Nothing has changed. Open on the legacy app. |
| **Between steps 6 and 9** | Open on the legacy app. The pilot is gone but it was never official; its counters are set up again after the next run. |
| **After step 9, before the first bill** | Open on the legacy app and call Claude: production is restored to the time of step 4 (infra README → *Database and backups*). |
| **On 1 January, a failure that stops selling** | Return to the legacy app and enter the day's bills from the printed ones (PRD §8). The counters keep their bills: don't clear them. |
| **A fault of the new counter that gets in the way** | Not the legacy app: call Claude. One release brings the earlier counter back (D-170), and the counters keep their bills. |

A single counter that fails is not a reason to go back: sell on another one. If only the internet fails, the counters go on selling and sync later.

## Times and results

| Step | This PC (25 Dec, `dec14`) | Rehearsal on production | 31 Dec |
|---|--:|--:|--:|
| 3 Stage the dump | not timed | | |
| 4 Backup | – | | |
| 5 Dry runs | 8 s + 4 s | | |
| 6 Wipe | 6 s | | |
| 7 Masters | 6 s (25 s into an empty shop) | | |
| 8 Opening: draft, posting, check | 5 s + 9 s + 30 s | | |
| 9 Go live, check | 4 s + 30 s | | |
| 10 Each counter | – | | |

**What the run on this PC showed** (a throwaway database set up like production, with the owner's database role; the `dec14` dump taken as 31 Dec):

- The wipe removed the pilot's posted opening and kept the masters: the import after it had nothing to change.
- The opening was posted as of 31 Dec, dated 1 Jan 2027: 16,171 stock lines, 34 customers, 39 suppliers. All checks passed except the legacy running balances, which always differ. The four against the legacy reports waited, because the totals file wasn't there.
- `posting-check` before and after *go-live*: *the ledgers match their documents*.
- After *go-live* a wipe was refused: *the shop is live*.

**It didn't cover** the pilot's bills and counters (that database had none), the backup, the tunnel, or enrolling a PC. The rehearsal on production covers those.
