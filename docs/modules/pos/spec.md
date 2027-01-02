# POS counter: spec

| | |
|---|---|
| **Status** | Accepted v1 (with the W1-02 plan, D-089): local database, storage safeguards, device setup, unlock (2026-10-25). Search (§9) and the status bar at the top (§7): accepted with the W1-03 plan (2026-10-26). The bill (§10) and the keyboard map (§11): with the W1-05 plan and owner answers (2026-10-27). Payment and finalize (§12), printing and reprint (§13): with the W1-06 plan and owner answers (2026-10-27). Push, offline warnings, the revoked counter and device health (§4, §7, §12, §14): with the W1-07 plan and owner answers (2026-10-28), D-094. Customers and credit (§15): with the W1-09 plan and owner answers (2026-10-31), D-096. The cash desk device (§16): with the W1-10 plan and owner answers (2026-11-01), D-097. Hold and recall (§17), void and reissue (§18): with the W1-12 plan and owner answers (2026-11-03). Return and exchange (§19) and the refund pad (§12): with the W1-13 plan and owner answers (2026-11-03), D-100. The counter's new look (§7, §9–§12): with the W2-59 plan and owner answers (2026-12-25), D-169, part by part on the `w2-59-counter` branch until all of it goes out together. |
| **Refs** | POS-01, POS-14, PLT-01, PLT-03, PLT-04; architecture §4.1–§4.4, §8; data model §12; sync spec; CLAUDE.md rules 6, 9, 10; D-009, D-010, D-039, D-082 |

The PRD and architecture describe what the counter does. This spec fixes how its foundations behave, precisely enough to build and test. **v1** covers what W1-02 builds; checkout, the payment pad and the keyboard map come in later versions.

## 1. Local database

- **SQLite WASM** (`@sqlite.org/sqlite-wasm`) in **one dedicated Web Worker**, stored on OPFS with the `opfs-sahpool` VFS (D-039). Only the worker touches the database; the UI sends it typed requests and gets typed results.
- **One database per origin** (`pos.zorbixtechnologies.com`, D-065): file `erp-pos.sqlite3`.
- **Tables** (data model §12):

| Table | Holds |
|---|---|
| `meta` | `schema_version`, `device_id`, `tenant_id`, `branch_id`, `device_code`, `created_at` |
| `sync_state` | the pull cursor (opaque, sync spec §2), last pull, push and contact times, `pushed_through:<family>`, server clock offset (W1-07) |
| `local_series` | the next sequence per document family (used from W1-05) |
| `outbox` | documents waiting to be pushed (W1-06), and refused ones quarantined (W1-07) |
| `local_documents` | this counter's documents for 30 days, with their signature for re-push after a server restore (W1-06, W1-07) |
| pulled tables | `tenant`, `branch`, `users`, `roles`, `user_roles` with the sync spec's columns (§3) |
| `pin_state` | per user on this counter: wrong tries in a row, locked since |
| `diagnostic_log` | ring buffer of the last ~5,000 events (architecture §11.3) |

- **The device's signing key is not in SQLite:** it's a non-extractable WebCrypto key in IndexedDB (D-082). The device token is kept in memory and refreshed with the key (W0-10 challenge flow).

## 2. Schema changes

- **Numbered migrations**, each a list of SQL statements, applied in order **inside one transaction**, raising `schema_version`. A failing migration rolls back and leaves the previous schema; the counter then stops (§3).
- **Never drop or rebuild the database while the outbox has rows** (rule 9). "Rebuild from the server" exists only as a manager action and is refused while the outbox isn't empty.
- **The worker refuses to delete the database's files** (W2-63, D-171, `db/pool.ts`). When they can't be opened (a second window, or a reload while the old page is still busy), the storage library would delete them all, and Chrome 109 lets it.
- An app version that finds a **newer** schema than it knows (an older app after a rollback) refuses to open the database and asks for the update, instead of guessing.

## 3. Storage safeguards (blocking)

Checked at every start, before unlock. Each failure shows a full-screen stop with what it means and who to call; **selling is impossible until it's fixed** (D-010).

| Check | Stop message (i18n key) |
|---|---|
| `navigator.storage.persist()` granted | storage not permanent: Chrome may clear it |
| OPFS and the SQLite worker start | storage unavailable: also for a second window, since one window at a time can hold the database. The worker first tries for 10 seconds, so a page that loads again while the old one still lets go of the files doesn't stop (W2-65). Closing the other window and *Check again* finds everything there (W2-63) |
| `PRAGMA quick_check` = `ok` | local database damaged |
| `schema_version` known and migrations applied | app update needed / database too new |
| the outbox table readable | unsynced bills can't be read: don't clear this PC, call the manager |

Every check result is written to `diagnostic_log`.

## 4. Device setup (enrollment)

1. A manager creates a **one-time code** in the back office (*Counters*), for a branch and a kind (counter, cash desk), valid 15 minutes (W0-10).
2. On the new PC, the POS shows *Set up this counter*: the manager types the code.
3. The counter creates its key pair (non-extractable), enrolls with the code and its public key, gets its device code (e.g. `C03`), tenant and branch, stores them in `meta`, then pulls (sync spec).
4. An enrolled counter never shows setup again.
5. **Revoked** (W1-07, owner answer 3): when a pull or push hears `device_revoked` (sync spec §1), the counter stops selling with *This counter was removed* and how many bills it still holds: *don't clear this PC, call the manager*. Nothing is deleted (rule 9). A manager **re-enables** it in the back office (*Counters*); *Check again* reloads, and its bills sync. Re-enrolling the same PC as a new counter while keeping its bills is not built.

## 5. Unlock

- **Screen** (W2-67, D-175): the shop's time and date, and the active staff (names from the pulled `users`) as tiles with their initials, five in a row. Whoever used the counter last is chosen; after the page loads, nobody. Picked by click, or by the arrows and `Enter`. **Typing works anywhere:** a short code picks its person at once (one that another code goes on from waits for `Enter`), and the first letters of a name leave only the matching tiles bright. What was typed is forgotten after 10 seconds.
- **Then the PIN** (4–6 digits, shown as dots), with one line: *Enter your PIN*, *Your open bill is waiting* or *Enter the PIN your manager gave you*. `Esc` goes back to the names; *Number pad* is for the mouse.
- **A scan at the lock screen uses up no try:** what isn't 4 to 6 digits, or was typed as fast as a scanner types, is cleared and never checked.
- **The movement:** the background blurs once somebody is chosen, and the counter comes forward out of the blur in under a second. It has the keys from the start; what lies over it takes no click. Nothing of the counter is on the page before the right PIN. With Windows' animations off, nothing moves.
- **Check:** locally, in the worker, against the user's PBKDF2 verifier (W0-10, `verifyPin`). The UI stays responsive.
- **Lockout:** 5 wrong PINs in a row lock that user **on this counter** (`pin_state`, survives reloads). A right PIN resets the count.
- **Manager unlock (W1-04), offline:** a locked person is shown as locked as soon as they are chosen, on a card with the managers who may unlock them (W2-67). A manager picks their own name (or types their short code) and enters **their own** PIN. The counter checks it against their verifier and that they hold **`admin.devices`** for this counter's branch (the people who give temporary PINs, D-089). Wrong manager PINs count towards the manager's own lock; a right PIN from someone without the permission, or with a temporary PIN not yet replaced, is refused. The locked person then unlocks with their own PIN. Each lock and manager unlock is kept in `pin_events` for the server's audit log (pushed with W1-07).
- **Remote unlock:** a new temporary PIN from the back office clears the person's lock on every counter at its next pull (owner answer 3 to W1-04).
- **Removed while selling:** if a pull brings the unlocked person back disabled, deleted or without a PIN, the counter locks at once.
- **Disabled or deleted users** aren't listed and can't unlock.
- **Temporary PIN** (`pin_must_change`): the person enters it, then must choose their own PIN (twice). This needs the internet (sync spec §5). The rules are ticked while typing. Offline, the counter says that saving needs the internet and doesn't unlock.
- **Who's selling:** the unlocked user is shown in the status bar and recorded on every document (from W1-05).

## 6. Auto-lock

- After **3 minutes** without a key press or click, the counter locks and returns to the staff list (owner answer, W1-02). The counter is gone at once; the lock screen fades in (W2-67). An open bill isn't lost: it's kept for the same user (§10).
- At the tenant's **closing time** (Delux 20:00, PLT-01), idle counters lock; a counter in the middle of a bill locks right after it.
- **Not** after each bill.

## 7. The top bar

Always visible along the **top** of every screen, edge to edge (W1-03 owner answer 1; its look W2-59, D-169); the bottom bar is §11. It starts with the shop's initials and name and the **counter code**, and under the name what the PC is: a cash desk says *Cash desk* (W2-66); the *Lock* button (`Alt+L`) at its end shows while someone is unlocked.
- **Connection:** *Online*, or *Offline since HH:MM* (red after 30 minutes). It changes as soon as the browser loses the network; when the network comes back, the counter pulls at once and retries for about 30 seconds until a pull succeeds, then shows *Online*.
- **Unsynced:** *N pending* (outbox rows), amber while there are any, with the time of the **last sync** beside it; on hover, both in words.
- **Who is unlocked.** On the lock screen nobody is named and the bar has no line under it (W2-67); the connection, the unsynced bills and every warning stay.
- **Needs attention** (W1-07): *N bills need attention* (red) while the server has refused bills (§14).
- The sync figures are a button that opens the counter's health (§14), like `Alt+S`.
- **Light or dark** (W2-70, D-178): a switch with a sun and a moon, there while someone is unlocked; the lit one is on. A press changes the whole screen at once and leaves the keys where they are. Each counter keeps its own, Light at first, after a lock, a restart, a new version and offline. The lock screen, the setup and what is printed are always light.
- **Offline warnings** (SYN-06, owner answer 1 to W1-07), counted from the **last contact**, the last successful push or pull (`sync_state.last_contact_at`, so a reload doesn't reset it): after the tenant's `offline_warning_hours` (8) a banner under the bar, *This counter has not reached the server for 9 hours. Bills are safe here and will sync when the internet is back*; after `offline_strong_warning_hours` (48) in red, *…for 2 days. Bills are safe here, but tell the manager now.* Checked every minute. **Selling is never blocked.** Nothing shows before a counter's first contact.
- All text through i18n keys, laid out with CSS logical properties (rule 10).

## 8. App updates

- The service worker caches the app shell, so the POS starts offline.
- **The counter looks for a new version by itself** (W2-65): every hour, when the connection comes back and when it locks (at most every 5 minutes). The browser looks only as a page loads, and a counter's page stays open for days. A look that fails shows nothing.
- **A new version loads only when nobody is unlocked** (D-173): on the staff list, a stop screen or *This counter was removed*, with Counter health closed, and 30 seconds after the last key or click. A page nobody has touched yet doesn't wait, so a counter opened in the morning gets it at once. Never during the setup: its one-time code works once.
- So a bill, a return, a payment, a drawer count or a print is never interrupted, and the auto-lock (§6) gives every counter its turn each day. A second window waits for its own turn.
- The counter's log says when it loaded a new version, and from which (`app.new_version`).
- The server accepts pushes from the previous version (architecture §4.2).

## 9. Search (W1-03)

POS-02, CAT-02. One search box (`F2`) on the counter screen; it works the same online and offline.

**Where it runs:** an in-memory index inside the database worker, loaded from the local catalog tables at start and patched after each pull page. The UI sends `search(text)` on every key press and ignores answers to older requests.

**What matches** (identifiers are compared after `normalizeIdentifier`: upper case, without spaces, `-`, `/`, `.`):

| Rank | Match | Example |
|---|---|---|
| 1 | The whole text equals an item's code or a barcode | a scanned label `ABEA001` |
| 2 | The whole text equals an OEM, alternate or supplier number | `17801-0Y040` or `178010y040` |
| 3 | An identifier starts with the text (only when it has a digit and at least 4 characters) | `17801` |
| 4 | Every word starts a word of the item's name, variant, spec, brand, origin, category, vehicle make or model; a 4-digit year matches a vehicle tag whose range includes it | `brake pads corolla 2012`, `brak pad` |
| 5 | As rank 4, but a word of 4 or more letters starts the item's own code (W2-57, D-168) | `clcd`, `clcd sony` |

- **A mark is one word** (owner, 2 Jan 2027): one or two letters on each side of a slash, as in `F/R` (front right), `L/H` or `H/B`. It matches only an item whose name or variant has the same mark, with the slash or joined (`FR`), and is found without its slash too (`side mirror lh`). When no item has it beside the other words, its letters start words like any others. Anything longer or with a digit (`4PK/855`) is split as before. Golden cases: `search/side-marks.json`.
- Within a rank: active items first, then dormant and discontinued; then shorter names; then code. In rank 5 the names' length doesn't count: by code.
- **At most 50 results.** Empty text shows a short hint instead of results. Find bill (§21) uses the same ranks for every item found, without that limit (`matched` in `search/search-index.ts`, W2-77), since few of them were sold.
- A **scan** (characters typed faster than a person types, ending in Enter) adds the item it matches to the bill at once, even before the results are shown (§10).

**Each result shows** one row in columns: code; name, with the variant and spec, the first OEM number, the vehicle tag (*Corolla 2009–2014*) and the bin location under it; *Stock*; and the price in the bill's tier (§10; the default tier until another is chosen). Dormant and discontinued items carry a chip. **Stock (W1-27, W2-59):** the Shop's quantity in one column, *Shop 8 · Godown 4* on hover. The Shop's 0 is amber when the Godown has some, below zero is red, none anywhere is grey. It is the pulled balance less this counter's own bills the balance can't include yet (the §15 rule): a sale comes off the Shop at once, offline too; a voided one gives it back; a resellable return adds; a held bill doesn't count. Every salesman sees it; it is information only and never refuses a sale (INV-03). No cost or floor in the results; the last purchase price is on the Stock position only (§20, D-157).

**Keys:** `F2` search · `↑ ↓` select · `Esc` clear · `Alt+L` lock. `Enter` adds the selected item to the bill (§10), and so does **one click** on a result (W2-59; the second click of a double click adds nothing more). The keys stay in the search box after a click, and a pop-up closed with `Esc` gives them back to it. The full map is §11.

**Before the first catalog load finishes**, the counter shows *Loading the catalog… N items* instead of the search.

## 10. The bill (W1-05)

POS-04, PLT-07, D-004. The rules are pure functions in `packages/domain` (`bill.ts`, golden cases in `golden/bill-*.json`); the counter computes with them and the server re-checks synced bills with the same functions (W1-07), recording exceptions, never rejecting (D-011).

**A line** holds the item, the quantity, the **list price** (the bill tier's price when it was added; the default tier's if the item has none in this tier), the **floor** when it was added, and the **unit price** the salesman gives. A later pull doesn't change an open bill.

**Quantity:** more than 0 and at most 9,999; whole numbers unless the item's unit allows fractions (LITRE, METER, FOOT), up to 3 decimals. Adding an item that is already on the bill adds to its line, if nothing is typed on that line (still at list price, no discount, no approval); otherwise it starts a new line. An item without a list price (none in any tier, or 0) is added only with a typed price.

**Amounts:** line amount = quantity × unit price (rounded half away from zero to the paisa). The **bill discount** is an amount (or a percent of the lines, rounded down to whole rupees); it is split over the lines in proportion to their amounts by largest remainder, and may not exceed them. Total = lines − bill discount. Prices and discounts are typed in **whole rupees** (D-056); cash rounding is in §12.

**A line's price and its discount stand apart** (W2-79, D-188; golden cases `line-boxes.json`). A lower price is a price, not a discount: the *Discount* box stays empty. A discount is only what somebody typed as one: rupees off the whole line, or a percent off one piece (`10%`), and it comes off **the price in the price box**, which stays. Typing one box never changes the other; an emptied discount leaves the price in its box.

- **What is stored:** the line's `unitPrice` is what is paid for a piece, as always. `rate` is its price before the discount, kept only where the list price doesn't say it already; `linePrice` reads it. The discount is quantity × (`linePrice` − `unitPrice`). A bill held before W2-79 has no `rate`, so it reads as it did, until a box is typed again.
- **Whole rupees** (W2-59, D-169, `discountedPrice`, `discounted-price.json`): a piece is paid in whole rupees, so rupees that don't split over the pieces take a little more off: Rs 100 off 3 pieces at Rs 500 is Rs 466 each, and the discount shows Rs 102 (owner answer 3).
- **The quantity changes:** the price and the discount of a piece stay, so the discount follows: Rs 100 off 2 pieces is Rs 150 off 3 (owner answer 2).
- **Refused:** a discount above the line's price, and a price below the discount already on the line. A line without a price, or at 0, has nothing to discount; an item without a list price has its typed price to discount.
- **Another price list** (`changeTier`): a line with nothing typed takes the new list price; the others keep their price and their discount.
- **The approval still looks at what is paid,** after both, as the table below says.

**From box to box** (W2-80, D-189): moving on keeps what was typed, as `Enter` does, but asks for no approval: the line shows *Needs approval*, and no payment starts without one. A value that breaks a rule stays in its box, with the cursor and the reason. **A scan** may start with `Q`, `P` or `D`, and only the time between its keys tells it from a person (`SCAN_MS`, 50 ms, each key's own time): the letter works at once, and when the next key is that close the search takes every key of the scan and the boxes stay as they were. What a letter opens in a pop-up (`Shift+D`; `Q` on a returned item) waits those 50 ms.

**What a price needs**, per line, after its share of the bill discount (compared as line totals, never as rounded unit prices):

| Line amount | Needs |
|---|---|
| at or above list (paid above list shows a chip) | nothing |
| below list, within the seller's `maxDiscountBp`, at or above the floor | nothing |
| below list beyond the seller's limit, at or above the floor | approval `below_list`: someone with `pos.override.approve` whose own `maxDiscountBp` covers the discount |
| below the floor, or no list price | approval `below_floor`: someone with `pos.price.below_floor` |

**When the floor is unknown, it is the list price** (owner answer 1). The item's floor is its own `floor_price`, else its **floor from cost** (`item_floors`, pulled with the catalog since W1-14: average × (1 + the category's margin, 5% by default)), else unknown. The floor is never shown on the counter.

**Approval on the same screen** (PLT-07; one step since W2-59 part D): *Manager approval* shows why it is needed and who asks, the item, list and floor with the **price asked** in large figures (for a bill discount: the subtotal and the discount), the **reason** (the first is chosen), the names and the PIN together. The reasons: *Customer bargain, Old or slow stock, Matching a market price, Regular customer*, or *Other* with a note, asked beside it (owner answer 3). **Nobody is chosen beforehand**, because a wrong PIN counts towards that person's lock: a click, the arrows and `Enter`, or their typed short code picks the name; then they enter **their own PIN**. Somebody locked is greyed out. The PIN is checked offline like the manager unlock (§5): wrong PINs count towards the approver's own lock; a locked approver, a temporary PIN not yet replaced, or someone without the permission in this branch is refused. **The seller may approve their own price** if they hold the permission, with their PIN and a reason (owner answer 2). The pop-up ends with *Back (Esc)*, which returns to what asked for it as it was, and *Approve (Enter)* (D-053). It is the same for credit (§15), Labour Charges, a void (§18), a return and a refund by transfer (§19), and cash given back at the desk, each with its own figures and reasons.

**Only who may approve is offered** (W2-22, D-130), here and in every approval on the counter (credit, void, return, refund by transfer, *Try again*, manager unlock): the list holds the people the approval's PIN check would let approve (`approversAmong` with its rule in `unlock/approve.ts`), with their grants on this counter, offline; a temporary PIN isn't offered. Past the seller's limit, that means a limit that covers this discount. Nobody: one line, *No one with a PIN on this counter may approve this.*, in place of the list.

**An approval is kept on the bill** with its kind, the line (or the bill, for a bill discount), who asked, who approved, the reason, the note, the time and what it approved (a line's list, floor and price; or the bill discount and the lines it covered). It holds while the line's price stays at or above the approved price; lowering it or changing the tier asks again. A bill-discount approval holds while the discount stays at or below the approved one and the lines are unchanged. W1-06 writes the approvals as `overrides` with the document.

**Price tier:** the bill starts on the default tier (Retail); `F7` picks another: a click or its number (1–9) uses it at once, `↑ ↓` move and `Enter` uses the chosen one (W2-59). Lines still at list move to the new tier's price; bargained lines keep their price and are checked again. Choosing a customer sets their tier the same way, and back to walk-in returns to the default tier (§15).

**The open bill is kept on the counter** (`open_bills`, one per person, never pushed) and saved after every change. When the counter locks or the page reloads, it waits for the same person's next unlock; another person starts with their own. `Alt+C` clears it after a confirm. An app update waits while someone is unlocked with lines on their bill (§8).

**The bill panel** (W2-59, D-169), from the top: who the bill is for (§15), the lines, the small buttons, the totals and the payment (§12). Only the lines scroll; nothing else moves, whatever is on the bill.

- **The lines:** number, name (two lines at most) with the code under it, *Qty* with − and +, *Price*, *Discount*, amount and a bin. Every line has the same height. Under a price that isn't the normal one stands the normal price, crossed out, and under a discount its percent of the line at its price; the list price and the floor aren't shown otherwise. Beside the code: *Needs approval* (a button: it opens the approval again; the price box is red), *Approved by Tariq · Customer bargain*, or *Above list* (what is paid is above it). Labour Charges show their fitter and amount, and only the bin.
- **Typing on a line:** `Q`, `P` or the first click selects the whole value, so the first key replaces it. The amount and the totals follow while typing; the other box doesn't (W2-79). `Enter` keeps the value and opens the approval it needs, if any; `Esc` leaves it as it was; `Tab` goes on: quantity, price, discount, search. Leaving with the mouse keeps it too, without opening an approval. A value that breaks a rule stays in the box with the reason in the bottom bar; if the cursor leaves the box, the old value comes back. **Every action first keeps what is being typed**, so `F9` right after a price takes that price, and it doesn't start while the value can't be kept; a lock keeps it as well.
- **A scan never lands in a box** (`counter/box-keys.ts`): a letter, 8 or more digits, or a sign inside a run of keys less than 50 ms apart goes to the search, with the keys of the scan before it, and the box keeps what was typed before the scan.
- **Adding an item** brings its line into view and lights it for a moment, and again when it joins a line that is there; the cursor stays in the search.
- **The totals** are always there, Rs 0 on an empty bill: *Subtotal* with the number of lines, *Line discounts* (only what was typed as one; another price is in the subtotal, W2-79, `shownTotals`), *Bill discount* with its approval, and **Total** in large figures. A bill with a return shows only the rows that apply, and *Returned*.
- **The note** (W2-75, D-184) stands beside the totals, always there and as high as they are, so it takes nothing from the lines on any of the shop's screens (`counter/NoteBox.tsx`). A field to fill in or leave: up to 200 characters in one paragraph, in the text's own direction (Urdu too). `Alt+N` or a click; `Enter` or `Tab` keeps it and goes back to the search, `Esc` puts back what it said before. Every change is kept at once, so `F9` in the middle of typing takes what is there. From 160 characters on it says how many are left. `billNote` in `packages/domain` tidies it when the bill is held or paid and never refuses it: a note can't stop a sale (golden cases `bill-note.json`). It prints on the bill (§13), goes with a held bill (§17) and into a reissue (§18), and is empty again after the bill is paid, held or cleared. Paid, it changes only by a correction in the back office. It is never written to the diagnostic log: it may name a person or an address.
- **A scan in the note** goes on the bill, and the note is as it was before the scan. A note has letters and digits of its own, so only the speed tells a scan there: four or more keys and their `Enter`, each less than 50 ms after the last.

Small buttons under the lines, *% Discount* `D`, *+ Labour* `Alt+B`, *Hold* `F8` and *Clear* (`Alt+C`), off while there is nothing for them to act on; and an empty bill says how to start one, or shows the bill just printed (§12).

## 11. Keyboard map (W1-05)

POS-03, D-053.

**The bottom bar** (W2-59, D-169; W2-64, D-172) has six buttons, each with its key: *More* `F1`, *Return* `F3`, *Recall* `Shift+F8` with how many bills are held, *Stock position* `Alt+I`, *Find bill* `Alt+P` and *Void* `Alt+V`. **More** opens over them, moving nothing: *Price tier* and *Counter health*, and the keys of the bill lines. `Esc` closes it and does nothing else; any other key closes it and does its own work, so a scan still arrives; so does a click elsewhere. Every other key works without being shown. A button pressed with the mouse never takes the keys from the search or the bill lines.

**What is selected is orange** (W2-66, D-174): a pale fill in every list and pop-up, with a strip at its start on a found item and a bill line. The back office keeps its blue.

**Pop-ups** (W2-59 part C, `apps/pos/src/popup/`) share one frame: a title, what it is about in large figures, its fields, and one bar with *Cancel (Esc)* and a main button named after its action, which does what `Enter` does (D-053).

- **A pop-up never moves or changes size** while somebody types, a message comes or more rows show, and it fits 1366 × 690.
- It starts on its first field; without one, on its main button.
- **What is wrong** is said beside the field's label, in red, when `Enter` is pressed; the cursor goes to that field. Typing takes it away.
- **A main button that isn't ready looks off but still answers**: a press says what is missing.
- **An approval or a question opens over the pop-up that asked for it** (On account, Labour charges, Void, Return, Refund by transfer); `Esc` gives that one back as it was, and never closes both.
- Amounts are grouped as they are typed (*12,000*).

**Messages** show beside the buttons, over any pop-up, and move nothing: green for what a key did (*Bill held: Blue Suzuki*), for 4 seconds; red for what it could not do, until the next key or click (not within its first 0.8 seconds, so the rest of a scan doesn't take it away). *This counter could not save the bill* stays until it can.

| Where | Keys |
|---|---|
| **Lock screen** (§5, W2-67) | `← → ↑ ↓` along the tiles · `Enter` pick, then unlock · a short code or the first letters of a name, typed anywhere · `Esc` back · `Alt+S` counter health |
| **Search** (`F2`) | `↑ ↓` result · `Enter` add · `2*` or `1.5*` before the text sets the quantity · `Esc` clear · `Tab` to the bill lines |
| **Bill lines** (`Tab`) | `↑ ↓` line · `+ −` quantity · `Q` the quantity · `P` the price · `D` the line's discount · `Shift+D` the bill's discount (W2-80, D-189) · `Del` remove · `Esc` back to search; any other letter types into the search. The arrows go up into the returned items too, where `Del` deletes one and `Q` opens *Change* on it (W2-66, §19) |
| **A box on a line** (`Q`, `P`, `D` or a click, W2-59, §10) | `Q`, `P`, `D` another box of the line and `↑ ↓` the same box of the line above or below, with what was typed kept (W2-80) · `Enter` keep, back to the lines · `Esc` leave it as it was · `Tab` next: quantity, price, discount, search · `Shift+D` the bill's discount · a scan goes to the search |
| **The walk-in's phone** (a click, §15) | `Enter`, `Esc` or `Tab` back to the search; a scan goes to the search |
| **The note** (`Alt+N` or a click, W2-75, §10) | `Enter` or `Tab` keep, back to the search · `Esc` as it was before · a scan goes on the bill |
| **Anywhere** | `F1` More · `F2` search · `F3` return / exchange (W1-13) · `F4` customer (W1-09) · `F7` price tier · `F8` hold · `Shift+F8` recall · `Alt+V` void (W1-12) · `F9` cash (on a return: refund cash at the desk, or finalize an even exchange) · `Shift+F9` split payment · `Alt+N` the note on the bill (W2-75, §10) · `Alt+P` Find bill (W2-49, §21) · `Alt+I` Stock position (W2-48, §20) · `Alt+C` clear the bill (a recalled one: put it back, W2-71) · `Alt+L` lock · `Alt+S` counter health (W1-07, also on the staff list) |
| **Dialogs** | `Enter` the main button (a dialog without a field starts on it, W2-61) · `Esc` cancel · `Tab` next field · `Space` ticks a tick box |
| **A list of choices** (the banks, the price tiers; W2-59) | `1`–`9` pick · `↑ ↓` move · `Enter` go on |
| **Split payment** | `← →` along the methods · `Space` or `Enter` turns one on or off |
| **Recall list** (`Shift+F8`, §17) | type to find · `↑ ↓` select · `Enter` or a click recalls · `Del` delete, with an owner's PIN (W2-71) · `Alt+K` print its pick list (W2-28) |
| **Manager approval** (§10) | `← →` along the names, `Enter` picks · a typed short code picks its person · then the PIN and `Enter` · `Esc` back |
| **Stock position** (`Alt+I`, §20) | `↑ ↓` select (and into the table) · `C` show or hide the cost price, in the table only · `Enter` add to the bill · `F2` back to its search box · `Esc` close |
| **Find bill** (`Alt+P`, §21) | `Alt+1`…`Alt+6` the period · `↑ ↓` select (and into the list) · `← →` sort by the column beside, `S` reverse it, in the list only · `Enter` open · `F3` return · `P` print a copy, in the list only · `F2` back to its search box · `Backspace` leave the chosen item, in the list or the empty search box (W2-77) · `Esc` close |
| **Cash desk** (W1-10, W1-11, cash desk spec) | `Enter` confirm · `E` correct the cash received · `↑ ↓` select · `B` the bills · `F` the fitters · `Alt+O` open the session · `Alt+R` receive a customer's payment · `Alt+M` cash out · `Alt+X` count and close · `Alt+Q` to selling and back · `Alt+L` lock |

`F1`, `F3`, `F5`, `F7` and `F9` never reach the browser on the counter (no help page, find bar, reload or caret browsing mid-bill). `F6` and `Alt+D` are not used: Chrome keeps them for the address bar. **The light and dark switch (§7) has no key**, the one exception to *a key for everything* (POS-03; owner, D-178).

## 12. Payment and finalize (W1-06)

POS-06, POS-13, POS-15, POS-17, PRD W1 and W3, D-047, D-053. The rules are in `packages/domain`; the counter and, from W1-07, the server use the same functions.

**Total and rounding** (POS-15, owner answer 4): the bill's total is `roundCash(lines − bill discount, tenant.cash_rounding_increment)`, half away from zero, **for every bill whatever the tender**. The difference is the document's `rounding`. The bill panel shows a *Rounding* row only when it isn't zero; with whole-rupee prices that happens only with fractional quantities (1.5 m × Rs 333 = Rs 499.50 → Rs 500, rounding +0.50). Every payment amount is a multiple of the increment.

**The payment pad** sits under the total and never moves (POS-17), in **one row** (W2-69, D-177): *Cash `F9`* (large, accent colour), one button per other active payment method in its `sort` order (*Bank* for Bank transfer, *Raast*, *JazzCash*, *Easypaisa*, *Card*), *On account* and *Split* (`Shift+F9`; its whole name and key are in its tooltip). With all seven methods on, *Split payment `Shift+F9`* has a second row, because eight buttons would cut the names. How many rows there are depends on the shop's methods, never on the bill: a return and an even exchange have as many.

**Shown or hidden** (W2-69, D-177): the back office's Payment methods page switches a method on and off; *Cash* and *On account* are always on. The counter reads its methods again after every pull, except under an open pop-up; a button pressed just as its method goes opens nothing and says *That payment method isn't active on this counter*. A bill paid by a method hidden since keeps the method's name and bank everywhere (`known` in `checkoutSettings`), and a counter that hadn't heard yet sells with it as before: the server accepts it.

- All buttons are disabled while the bill is empty.
- **A bill with returned lines** (§19): below 0 the pad offers *Refund cash at desk* (`F9`), *Credit to account* and *Refund by transfer*; at 0, *Finalize even exchange* (`F9`).
- **Pay is refused while any approval is pending** (§10): *Approve the prices first*.
- **And while the walk-in's phone isn't a phone number** (W2-59, §15): *Check the phone number*, with the cursor in it.
- *On account* works for a credit customer when the seller holds `pos.credit.sell` (§15); otherwise it looks off, and a press on it says why in the bottom bar (W2-59). So does *Credit to account*.

**Cash popup** (`F9` or the button): *To pay* and *Change* in large figures (*Still short* in red while the amount is below the total), *Cash received* (optional, whole rupees) and the quick-cash buttons.

- **Enter with the field empty = the exact amount.** A typed amount below the total is refused: *Less than the total. Use Split payment for the rest.*
- **Quick cash** (`quickCash(total)`): *Exact*, then three round amounts, each showing its change. For each of Rs 500, 1,000, 5,000 and 10,000, take the next multiple **strictly above** the total; keep the three smallest distinct ones; if fewer than three remain, add the next multiples of Rs 5,000 above the largest. Rs 4,320 → 4,500 / 5,000 / 10,000; Rs 9,800 → 10,000 / 15,000 / 20,000. **One click finalizes.**

**Method popup** (a non-cash button): the amount (the whole total) and one reference field, labelled for the method: *Transfer reference* (bank transfer), *Raast or IBFT ID*, *JazzCash transaction ID*, *Easypaisa transaction ID*, *Card slip number or approval code*. **It is optional** (W2-78, D-187): the label says so, and `Enter` in the empty box finalizes; the bill and the lists then show the method alone. A method with `requires_reference` on would ask for it; the shop has none.

**The bank** (W2-23, D-131): a method that takes more than one bank (set on the back office's Payment methods page) shows them above the reference as numbered rows, one under the other with the whole name, in the owner's order, **none chosen**, with the focus on them; keys 1–9 pick one and move to the reference; with a bank chosen by the arrows, `Enter` finalizes (it goes to the reference first only where the method asks for one). *Finalize* without one says *Choose the bank*. A method with one bank looks as before (its bank is filled in when the bill is finalized). Split payment gives such a row a bank list; a refund by transfer and the desk's customer collection ask the same way. The receipt prints *Bank transfer · Meezan 3* where the cashier chose the bank.

**Split popup** (`Shift+F9`, W2-59 part C): the methods are buttons, and only those in use have a row; it starts with cash. A row has an amount and, for cash, *Cash received*; for the others the optional reference (and the bank, W2-23). **The first row nobody typed an amount in takes the rest** (`splitParts`), so cash 2,000 and one press on *JazzCash* is a whole split; a typed amount is never changed, and one that is emptied is filled in again. Above the rows: *To pay*, *Still to cover* (*Too much* in red) and *Change*. What doesn't add up or is missing is said on *Enter*, with the cursor on it. Every tender can be paid from here with the keyboard alone (POS-03).

Every popup ends with *Cancel (Esc)* and *Finalize & print (Enter)* (D-053). Esc leaves the bill as it was.

**Tender rules** (`checkTender`): the first problem found, as an i18n key `tender.<code>`:

| Code | When |
|---|---|
| `no_payment` | no payment rows |
| `unknown_method` | a method that isn't an active pulled method |
| `on_account_needs_customer` | on account without a customer whose account allows credit |
| `duplicate_method` | the same method twice |
| `amount_not_positive` | an amount ≤ 0 |
| `amount_not_rounded` | an amount that isn't a multiple of the rounding increment |
| `reference_required` | a method that requires one, with an empty reference (after trimming) |
| `reference_too_long` | a reference over 40 characters |
| `sum_mismatch` | the amounts don't add up exactly to the total |
| `cash_received_without_cash` | cash received with no cash row |
| `cash_received_short` | cash received below the cash row's amount |

The **change** is cash received − the cash amount (0 when cash received is empty). The **cash due** is the cash row's amount (0 without one): what the salesman brings to the cash desk (D-047). `handoverStatus` is `pending` when the cash due is above 0, else `not_applicable`.

**Finalize** (`finalizeSale` in the worker, **one SQLite transaction**, data model §12):

1. Read the person's `open_bills` row. If there is none (a second Enter, a click and Enter), return the bill just finalized from it; nothing else is written.
2. Take `local_series.next_seq` for family `S` (1 on a new counter) and increment it.
3. Build the document with `buildSaleDocument` (sync spec §6.1): the number is `documentNumber(deviceCode, 'S', seq)`, e.g. `C03-S000412` (at least 6 digits); the business date is `businessDate(createdAt, tenant.timezone, tenant.day_cutoff_hour)` (D-056).
4. Insert it into `local_documents` and the `outbox` (`pending`, no signature yet).
5. Delete the `open_bills` row.
6. Commit. Any error rolls all of it back: no number is used and the open bill is still there (rule 6, POS-13).

**After the commit:**

1. The counter signs the canonical payload with its device key (`signCanonical`, D-082) and stores the signature on the outbox row. If signing fails, the row stays unsigned and push signs it before sending (sync spec §6.2).
2. The bill prints (§13).
3. A new empty bill with the search focused, showing the printed one large until the next bill starts (W2-59): *Bill C03-S000412 printed*, then a box each for *Bring to the cash desk* Rs 4,320, *Change for the customer* Rs 680 (only when there is some) and *Paid by Raast* Rs 1,000 (*Added to Khan Motors* when it all went on account). A return says *Refund at the cash desk*, *Credited to the account* or *Refunded by …*; an even exchange, *Nothing to pay*. Voiding a bill takes it away: its cash is no longer to be brought.
4. The unsynced count in the status bar goes up; an app update may now activate (§8).
5. **Push at once** (SYN-02, W1-07): online, the bill reaches the server within seconds and the count goes back down; offline it waits, and the counter pushes when the network returns (sync spec §6.2).

## 13. Printing and reprint (W1-06)

POS-09, POS-10, POS-16, architecture §4.5 and §8, D-048, D-055.

**How:** the bill is HTML/CSS rendered into a print-only container and printed with `window.print()`. The counter's browser runs with `--kiosk-printing`, so it goes without a dialog to the **default Windows printer** (Delux: the shared printer at the cash counter). Printing happens only after the bill is committed; a failed print never changes the bill. The browser can't report a paper jam, so the reprint is the remedy.

**Nothing on the screen moves for a print** (W2-76, D-185). While it prints, the screen is unseen and has no place on the paper (`position: fixed; visibility: hidden; content-visibility: hidden` in `styles.css`), but it isn't taken away: with `display: none` every open pop-up played its opening again, and without `content-visibility` a list went back to its top. Chrome's own print window shows only on a PC whose browser runs without `--kiosk-printing`.

**Print profile:** the device's `print_profile_id` (pulled `device` dataset), else the tenant default (`is_tenant_default`). Used fields:

| Field | Values built now |
|---|---|
| `paper_format` | `a5`: A5 landscape page, 210 × 148 mm (Delux, owner answer 1) · `a4`: A4 portrait page. `thermal_80` and `thermal_58` print the A4 layout until thermal templates are built (owner answer 2) |
| `code_type` | `barcode` (Code 128, D-146; Code 39 before W2-35). `signed_qr` prints the barcode until it is built (owner answer 2) |
| `copies` | 1, or 2 = a second page in the same print job |
| `template_options` | `headerLines` (array of text), `policyText` |

**A return or exchange** prints as *RETURN* or *EXCHANGE*, with what it returns and what happens to the refund (§19).

**A pick list** (W2-28, D-140, §17) prints from a held bill the same way, on the profile's paper, **always one copy**. Its barcode, top right, is the number of the step that printed it (W2-72, D-181): the same bars as the bill's code (below), about 34 mm for `C03-P000128`, with the number in print under them. It shows prices and an **Estimated total** unless the salesman unticks them (W2-73, D-182): *Rate*, *Disc* and *Amount* by the rule below (*Unit and Disc*), and the same totals as the bill. It says that it is not a bill in a box at the top and again under the total. A usual job (about 7 lines with Labour Charges) fits one A5 page; the totals and the lines to sign always stay together.

**What the bill shows** (POS-09, Q12, the prototype's layout): the shop name and header lines (the branch's address and phone and `branch.receipt_header.lines`, then the profile's `headerLines`, in that order by `billHeaderLines` in `packages/print`; the owner sets the name, address, phone, extra lines and policy line in the back office, W1-25, D-112), *SALE BILL*, the bill number, date and time (tenant locale), counter, salesman, customer (*Walk-in*, or the customer's name and code, §15); the lines (#, code, description, quantity, unit, rate, amount; see *Unit and Disc* below); subtotal, discount and rounding when not zero, **TOTAL**; each payment with its bank, where the method takes more than one and the cashier chose it (W2-23), and its reference when there is one; *Cash received* and **CHANGE** when there is cash; the policy line (`policyText`, default *Exchange or return within 30 days with this bill.*); the bill code, with its text under the bars. Black on white, no shading. Text through i18n keys, logical CSS properties (rule 10).

**The note** (W2-75, D-184): *Note:* and the text, under the lines and over the barcode and the totals, on a bill, return or exchange that has one; also on its reprint, its VOID copy and a corrected bill, in the counter and in the back office. Without one the bill prints as before. A pick list never has it.

**Unit, Rate and Disc** (W2-27, D-139, owner 2026-12-04; W2-79, D-188): every bill prints each line's **unit** (its code: PCS, SET, METER) after the quantity, from the item the line took (`billItem`, kept in the open bill); a bill held from before W2-27, or an item gone from the counter, prints an empty Unit cell. A bill with **a discount typed on at least one line** adds a **Disc** column between Rate and Amount: that line prints **its price before the discount** as Rate and the discount in rupees, so Qty × Rate − Disc = Amount. Every other line on it prints the price charged and an empty Disc: a lower price, a higher one, and a returned line (its refund rate). A bill without a typed discount has no Disc column. A bill from before W2-79 doesn't say how its price came about, so it prints as it printed: the list price as Rate on a line sold below it, and what came off as Disc. One function decides, `shownLine` in `packages/domain` (golden `shown-line.json`), for the counter, this paper, the pick list, Find bill and *Bill details*. The totals don't change: Subtotal is the sum of the Amounts, and a bill discount prints as *Discount* under it. No "You saved" line.

**Bill code** (`billCode`, `parseBillCode`): Code 128 (W2-35, D-146), `<bill number> <cash due in whole rupees>`, e.g. `C03-S000412 4320`, or `C03-S000413 0` for a bill paid without cash. A cash due with paisa is refused (it is always rounded at Delux; a tenant whose increment leaves paisa can't use the barcode profile). Parsing ignores spaces around the text and a trailing Enter, and refuses anything else. The bars come from `code128Svg` in `packages/print`, at their real size: code set B, and code set C for runs of 4 or more digits; one module 10 mil (0.254 mm), 11 mm tall, a quiet zone of 10 modules, and the barcode as wide as the code needs: about 53 mm for a 4-digit cash due, under 62 mm for any bill. The owner's scanner test (2026-12-07) read no code wider than about 78 mm, which W2-19's Code 39 at 1/75 inch (95–110 mm) was, nor bars of 7.5 mil, which the bill had before W2-19. The page carries its 8 mm margin inside it and prints white (`page-style.ts` in `packages/print/src/bill`), bills and desk slips alike.

**Reprint** (POS-10, owner answer 3; a voided bill is marked and reprinted with its VOID band, §18): through **Find bill** (`Alt+P`, §21, W2-49), which replaced the reprint list: `P` prints a copy of the selected bill. **Anyone unlocked may reprint, without a PIN.** The copy carries a **REPRINT** band with the time, who reprinted it and the counter it was printed on (*REPRINT · 15 Dec 2026, 4:32 pm · Asif Khan · printed on C02*, D-158). Each reprint is kept in `reprints` (`id` UUIDv7, `document_id`, `number`, `user_id`, `at`, `pushed_at`) and in `diagnostic_log`; push (W1-07) sends it to the audit log as `bill.reprinted`. A reprinted barcode can't collect cash twice: the handover is unique per bill (data model §6).

**The back office prints the same bill** (W2-74, D-183): *Print* and `Ctrl+P` on Bill details, for anyone with `reports.view`. The page, its style and its words are one code for both apps (`@erp/print/bill`, `@erp/print/bill.css`), so a change to the printed bill reaches both; each app prints it in its own way (the counter in `#print-root`, without a dialog; the back office in `.bill-host`, with the browser's print window). A back-office copy is one page on the profile's paper, its band says *REPRINT · 04-Jan-2027, 3:20 pm · Fahad · printed in the back office*, and it is written to the audit log as `bill.reprinted` **before** it prints (`POST /api/sales/bills/:number/copies`, no device on the row); if that fails, nothing prints. Find bill counts those copies on another counter's bill. The version of a bill that was corrected since, which only the back office opens, prints *NOT CURRENT · replaced by C02-S000412-1* and no barcode. `bill-recordings.test.tsx` keeps the counter's page of every kind of bill as it was before the code was shared.

## 14. Device health and needs attention (W1-07)

PLT-09, architecture §11.3, owner answer 4 to W1-07; its look W2-66, D-174. `HealthDialog` over any screen, opened by clicking the status bar's sync figures or with `Alt+S`, from the staff list, the counter and the revoked screen. **Anyone may look**, offline too; only *Try again* and *Send diagnostics* need a PIN. It is read fresh each time it opens, and `Enter` or `Esc` closes it.

**First, whether every bill has reached the server**, in one line with its colour:

| State | Says |
|---|---|
| Nothing waiting (green) | *All bills have reached the server. Nothing is waiting on this counter.* |
| Bills waiting (amber) | *2 bills are waiting on this counter. The oldest since 5:40 pm*, and that they go by themselves once the internet is back |
| The server refused a bill (red) | *The server refused 1 bill. They are safe on this counter. A manager can send them again.* and how many more are waiting |

**The refused bills** (sync spec §6.2) stand under it, each with its number, the reason in words (`health.error.<code>`) and *Try again*. They stay on this counter (rule 9) and are never sent again by themselves.

**Then four checks**, each with a tick or an amber sign: *Internet* · *Last reached the server* (`last_contact_at`) · *This PC's clock* (from the last push's `serverTime`; over 5 minutes: *set it*) · *Storage* (permanent or not).

***For support***, small at the bottom: the app and database versions, storage used, the last download and upload, live updates on or off (sync spec §8), and the PIN and reprint records waiting.

**Try again** and **Send diagnostics** ask for the manager and their own PIN on one screen, checked offline like an approval (`checkManager`: `admin.devices` for this branch; a wrong PIN counts towards the manager's own lock, §10). *Back* `Esc` returns to the figures. A bill sent again goes back to the queue and is pushed at once; *Bill … will be sent again* shows. Use it once the cause is fixed (the [needs-attention runbook](../../runbooks/bill-needs-attention.md)). The diagnostics are the counter's recent log and these figures (PLT-12); a failed send says why and asks for the PIN again.

The same figures reach the server with every push and show on the back office's **Counters** list for every counter (sync spec §6.2): last seen, waiting (amber after 10 minutes, red after 4 hours), refused, app version, clock (red over 5 minutes), storage, missing bills.

## 15. Customers and credit (W1-09)

POS-05, POS-07, PRD W1 step 3 and W2, D-013, D-085, D-096. The rules are `checkCredit`, `reviewCredit` and `normalizePhone` in `packages/domain`; the counter and the server use the same functions.

**What the counter holds** (sync spec §3): customers (parties with a live customer account: code, name, phones, city, status), their accounts (tier, credit allowed, limit, offline daily cap) and their balances (positive = owes, negative = an advance; none = 0). Inactive customers and parties without a live account aren't listed. **Names and phones are never written to `diagnostic_log`**; only the party id is.

**`F4` *Customer* dialog** (POS-05): one search box over the local customers, the same online and offline:

| Match | Example |
|---|---|
| a code equal to, or starting with, the text | `C0042`, `C004` |
| 4 or more digits found anywhere in one of the customer's phones (both sides through `normalizePhone`) | `4567`, `0300 123` |
| every word starts a word of the name or the city | `khan mot`, `ali karachi` |

**Before anything is typed** it lists the **last 10 different customers billed on this counter**, by anyone, newest first (W2-59 part C; `recentCustomers`, from the counter's own bills, so the same offline). **While typing, the best match is selected**: Enter picks them. With no match nothing is selected, so Enter never makes the bill a walk-in's by accident.

Each result: name, code, city, the phone's **last four digits** (`•••• 4567`, owner answer 4), and *Cash only* for a customer without credit. The balance and the limit are in the On account popup (owner, W2-59). **Walk-in** has its own place under the list, with an optional *Walk-in phone*. `↑ ↓` select, Enter picks, Esc cancels and leaves the bill as it was. `F4` on a bill with a customer opens on them.

**Phone rule** (`normalizePhone`): keep the digits; a leading `+92`, `0092` or `92` before 10 digits becomes `0`; valid = 7 to 15 digits. `0300-1234567`, `+92 300 1234567` and `923001234567` are all `03001234567`. The walk-in phone is stored normalized; one that isn't valid is refused in the dialog, and stops the payment when it was typed on the bill.

**The bill and the customer:** the open bill keeps `customerId` and `walkinPhone` (both empty = walk-in; an open bill from before W1-09 is a walk-in bill). **Picking a customer sets the bill's tier to theirs**, as `F7` does (§10); **back to walk-in returns to the default tier** (owner answer 3). `F7` still works afterwards.

**On top of the bill** (W2-59, D-169), always as high: a customer large on blue, with *C0042 · Karachi · •••• 4567 · Mechanic prices*, *Change* `F4` and × *Back to walk-in*; or *Walk-in customer* and their prices, a box for a phone (*Phone (optional)*) and *Add customer* `F4`. The balance is in the On account popup. The phone is kept with the open bill as it is typed, so a held bill has it when it is recalled, and it is the same one as in the dialog; paying, holding or clearing the bill empties the box. One that isn't a phone number says *Check the phone number* once the cursor leaves it. On a return from a bill the customer is that bill's (§19): no box and no buttons.

**On account** (PRD W2): enabled when the bill's customer has `credit_allowed` and the seller holds `pos.credit.sell`; otherwise off, and a press says why (*Choose a credit customer*, *Your role can't sell on account*; §12). *Split payment* may include an on-account row; only its amount is checked. The **On account popup** (W2-59 part C) shows the customer, *This bill* and *New balance* in large figures, the limit with what is left of it or how far over it (*Rs 825 over*) as words and a bar, the balance and when it was pulled (*as of 14:32*), this counter's unsynced on-account amount, and while offline what is used of today's cap. A bill fully on account has cash due 0 (`not_applicable`).

**The checks** (`checkCredit`), with `amount` = the bill's on-account part:

| Check | Over when | Notes |
|---|---|---|
| **Limit** | `balance + unsynced + amount > credit_limit` | Exactly at the limit is fine. No limit (empty) is never over (D-085). |
| **Offline cap** | offline **and** `offlineToday + amount > offline_daily_cap` | A cap of 0: every offline on-account sale needs an approval. |

- **`balance`** is the pulled balance; **`unsynced`** the on-account parts of this counter's bills (never a bill voided here, W1-12, nor a refund to account, W1-13: until the balance has it, the customer owes more) for the customer that the pulled balance can't include yet: still in the outbox (pending or refused), or accepted by the server (`local_documents.accepted_at`) after the start of the last pull that ran to `hasMore = false`.
- **Offline** is what the status bar shows at finalize (§7). **`offlineToday`** is the on-account parts of this counter's bills for the customer **made while offline on the same business date** (their `credit.offline`, owner answer 1).

**Over either:** the popup says which and by how much, its button says *Ask a manager*, and that opens the approval over it (W2-59), as for a price (§10): an approver with **`pos.credit.over_limit`** for this branch, their own PIN (checked offline; wrong PINs count towards their own lock), and a reason: *Customer will pay soon, Regular customer, Owner's instruction*, or *Other* with a note (owner answer 2). The seller may approve themselves if they hold the permission. Both checks over at once need one approval that names both. The approval is for this bill and amount; it isn't kept on the open bill, and Esc leaves the bill unpaid.

**On the document** (sync spec §6.1): `customerId`, or `walkinPhone` for a walk-in; each approval as an override `credit_limit` or `offline_cap`; and on a bill with an on-account payment, the `credit` block with what the counter saw: `offline`, `balance`, `balanceAsOf`, `unsynced`, `offlineToday`.

**The printed bill** shows the customer's name and code instead of *Walk-in*, and *On account* as a payment row. No balance or limit is printed, and the walk-in phone isn't printed.

## 16. The cash desk device (W1-10)

CSH-01…CSH-04, D-097. A device of kind `cash_desk` runs this app and also sells (D-001); its Cash desk screen, session, queue, scanning and documents are in the [cash desk spec](../cash-desk/spec.md). What changes for the app itself:

- **Pull** adds `cash_queue` on a desk only (sync spec §3); `queue-changed` pulls like `changes-available` (sync spec §8). The screen reads the queue again after every pull.
- **Finalize** on a desk with an open session writes the bill's automatic handover (family `H`, method `auto`) in the same transaction as the bill (§12); `Finalized.handover` carries it, and it is signed after the commit like the bill.
- **Local schema 8** (data model §12): `cash_queue`, `cash_sessions`; handovers and session documents in `local_documents` and the outbox (families `H`, `Z`). Find bill (§21) lists bills only.
- **Unlock** on a desk lands on the Cash desk screen for someone with `cash.handover.receive`, else on selling.
- **W1-11:** the desk also pulls `suppliers`, `supplier_balances`, `expense_categories` and `bank_accounts` (sync spec §3); **local schema 9** adds their tables and the count on `cash_sessions`; collections (`R`) and cash movements (`M`) are documents in `local_documents` and the outbox like handovers; the receipt, voucher and close slip print on the desk's printer and print profile like a bill (cash desk spec §8–§10).

## 17. Hold and recall (W1-12)

POS-08, architecture §4.7, owner answer 4 to W1-12, D-140 (W2-28), **D-180 (W2-71): held bills are on every counter, never expire, and only an owner deletes one**. The rules are in `packages/domain`: `checkHold` (`hold.ts`), `heldState`, `takenOff`, `lastHeldLine`, `pricesSince` and `withTodaysPrices` (`held.ts`). The worker keeps the bills (`db/held.ts`, `db/held-steps.ts`, local schema 21); what a step is and how a bill is opened: sync spec §8.

**Hold (`F8`, `pos.sale.hold`):** a bill with lines; the pop-up shows whose bill it is, its lines and its total, asks for an optional **name** (*Blue Suzuki, waiting for old part*, at most 40 characters) and *Hold bill (Enter)* sets the open bill aside **exactly as it is** (lines, prices with their list and floor, approvals, customer, tier, walk-in phone, note) and leaves an empty bill: *Bill held: Blue Suzuki · Shift+F8 to recall* (the customer's name, or *Walk-in*, without a label). Refused on an empty bill and without the permission; there is no limit on how many are held (W2-71). The pop-up says *It stays on every counter until it is billed. Only an owner can delete it.* A recalled bill held again keeps its name, already in the box, and who held it first and when. The hold is a `held` step (`C03-P000012`), written with the emptied bill in one local transaction, pushed at once, and on the other counters within seconds.

**Pick list** (W2-28, D-140, owner 2026-12-05): for a job fitted in the customer's car before he pays. Under the label, the tick box **Print a pick list** (no help text) starts **unticked on every hold**; `Tab` reaches it, `Space` ticks it, Enter holds from it too. Ticked, **Show prices** stands beside it, ticked (*Prices on the list* below); the button reads *Hold & print (Enter)*, the list prints **after** the hold is kept (a `pick_list` step, `held_bills.pick_list_at`), and the notice reads *Bill held: White Corolla, bay 2 · pick list printed · Shift+F8 to recall*. The list (`print/PickListPrint.tsx`): the shop's name, **PICK LIST** and *Not a bill · no payment taken*, the label in large print (else the customer, else *Walk-in*), when it was held, the counter and the salesman; one row per sold line with a box to tick, the **rack**, the code, the name with its size and spec, the quantity with its unit; the number of lines; *Collected by* and *Fitted by* lines; *After fitting, bring this list to the counter.* Rows are **sorted by rack** (numbers in number order, *9* before *12*, case ignored), each rack in bill order; lines whose item has no rack come last as *no rack*. The rack (`bin_location`) is read **when it prints**, from the counter's items. It never shows the bill number or the walk-in's phone. Printing it changes nothing else: a failed print is logged (`bill.pick_list_failed`) and printed again from the recall list.

**Prices on the list** (W2-73, D-182, owner 30 Dec 2026, on the client's request; until then none, D-140): each part's *Rate*, *Disc* (the column only when a part has one) and *Amount*, then one line per Labour Charge with its fitter and no box to tick, then *Subtotal* (Labour Charges included), *Returned* (an exchange), *Discount* and *Rounding*, each only when there is one, and **Estimated total**. `billFigures` in `packages/domain` works them out from the held bill; its golden test compares them with the finished bill of the same lines, so the two papers can't differ. The prices are the held ones, not today's.

- ***Show prices*** starts ticked. `Tab` and `Space` reach and change it, Enter holds from it. Unticked, the list prints without any amount, for a shopkeeper who should not see prices. The choice stays with the held bill (`OpenBill.pickListPrices`) on every counter: **`Alt+K`** prints the list the same way. A bill held without a pick list prints one with prices.
- **A price that nobody has approved never prints** (`pricesApproved`: a price, a bill discount or a Labour Charge that needs a PIN, by the limits of who held the bill). *Show prices* is then off and the pop-up says *A price on this bill still needs approval, so the list prints without prices.* The bill can still be held. `Alt+K` prints without prices too and says why, until the price is approved.

**Scan the pick list** (W2-72, D-181): its barcode, *Scan at any counter to open this bill*, holds the number of the step that printed it: the hold's own (`C03-P000128`), or that of a list printed again, which is written **before** it prints. So every paper of a bill has its own number, and all of them open it. `heldNumber` in `packages/domain` says what is one. Scanned (or typed, with Enter) in the search box or in the *Recall* pop-up's box, it opens the bill **as it is now**, by the rules of *Recall* below: a bill with lines is held first, and what *Recall* asks before it opens a bill is asked in its list, on that bill.

| The scan finds | What the counter does |
|---|---|
| a bill that may open | *Held bill opened: White Corolla, bay 2*; the search keeps the keys |
| the bill already on this screen | *This bill is on your screen.*; nothing changes |
| one that is billed | *This bill has been billed already: C02-S000431.* (without the number when it isn't known) |
| one that is deleted, or open elsewhere | the refusals of *Recall*, on the counter's message line |
| a number nobody has | *No held bill has this number. If it was just printed, scan it again in a moment.* |
| another counter's paper, and no answer in 5 seconds | *Without the internet this pick list can only be looked up on C03, which printed it.* |

A counter finds **its own numbers itself**, with or without the internet (`heldAtNumber`), and asks the server for the others (sync spec §8). **While the bill opens**, its message says so, keys and clicks change nothing, and what is scanned next waits: it goes on the bill that opens, never on the one before. A part that can't be added is named (*Not added to this bill: … Scan again.*); when the bill doesn't open, nothing is added. At the cash desk a pick list is refused (cash desk spec §5).

**Recall (`Shift+F8`):** the **branch's** held bills, whoever held them and on whichever counter (D-180), the last held first: its name (else the customer, else *Walk-in*), when it was held (the day too, when not today), the customer, *Asif Khan · C01*, its lines and its total. **One search box** finds by name, customer, phone, holder or counter; `↑ ↓` select from it, **Enter or a click** recalls. A bill whose pick list was printed shows the round tag *Pick list 14:35*, and **`Alt+K`** or the printer in its row prints it again (or a first one), with the time noted; the bill stays held. A bill that is open says where and with whom, *Open on C02 · Bilal*, or *On your screen*. The *Recall* button in the bottom bar shows how many wait (§11).

**One counter at a time.** With the internet, recalling asks the server, which gives the bill to one counter (sync spec §8). Refusals are said over the list, and the list stays:

| The bill is | What happens |
|---|---|
| open on another counter | *This bill is open on C02 (Bilal). It can be recalled once it is held again.* |
| open on a counter with **no contact for 3 minutes** | an owner's PIN takes it over (*C02 is offline and has this bill open*) |
| open on this counter, on somebody else's screen | asked first: *Take it over from Bilal?*; it comes as they left it |
| held on a counter with no contact, which may have opened it since | asked first: *C02 is offline and may have this bill open. Check there first, so it isn't billed twice.* |
| billed or deleted meanwhile | said so, and it leaves the list |

**Without the internet** a counter opens **only the bills it held itself** (owner, 29 Dec): *This bill was held on C03. Without the internet it can only be recalled there.* The others stay in the list. No answer within 5 seconds counts as no internet. If two counters bill one held bill all the same, both sales stand and the back office gets the exception `held_billed_twice` (D-011).

**Over an open bill** with lines the pop-up says *Your open bill will be held first, so nothing is lost*, its button reads *Hold mine & recall*, and one Enter swaps the two in one local transaction (W2-59 part D): *Your bill is held. Shift+F8 brings it back.* Lines are items **and Labour Charges**, as for a hold (W2-60). Over a marked return with nothing sold, which can't be held, the recall is refused and both stay: *Your open bill is a return. Finish the refund or clear it (Alt+C) first.*

**What a salesman may do with a recalled bill** (owner, 29 Dec: *allow and record it*): change it, and take parts off, all but the **last line** (*The last line stays. Put the bill back (Alt+C), or ask an owner to delete it.*). What came off is worked out by the server from the first hold and what is held or billed, and shown in the back office. `Alt+C` reads **Put back**: the bill goes back **as it was when it was recalled**; `F8` keeps the changes. Paid, it is over: the sale's `billed` step is written with the sale, in the same local transaction.

**Prices since** (W2-71): when a part's price in the bill's tier has changed since the bill was held, the recall asks, with each part's held price and today's: **Keep the held prices** (`Enter`) or **Use today's prices**. A price the salesman set himself, and one that hasn't changed, are left alone; today's prices take their approvals off.

**Delete (`Del`, or the bin in its row):** the *Delete a held bill* pop-up (§10's approval) with the bill, who held it, its pick list and its total. It offers **only people who may delete one** (`pos.held.delete`: owners), and needs their PIN and a **reason**; *Other* needs a note. It goes from every counter and stays in the back office's list as deleted. A bill open on a counter can't be deleted.

**A recalled bill is as it was:** a pull since doesn't change it (§10), but for the question about prices above; its approvals hold while the prices stay; the credit check runs at payment on today's figures (§15).

**Nothing deletes a held bill by itself** (D-180; until W2-71 it went at the next 04:00). Bills held before the update get their `held` step when the counter first starts on it, with their own time and holder, and so reach the other counters.

**In the back office** (W2-71 part C): **Sales → Held bills**, for whoever reads Bills (`reports.view`). One list with three views under *Status*:

- **Held now**, whatever its age: who holds it and where, its items, total and pick list, and *Waiting 40 min* (amber from a day on) or *Open on C02*.
- **Billed** in a period (this month at first): what it was held at, what was **taken off** before the payment (amber when a pick list had been printed), what was paid and the bill.
- **Deleted** in a period: when, by whom, on which counter or in the back office, and why.

The list **never loads again by itself** (owner, 29 Dec): it says when it was read, and *Refresh* reads it again with the same filters. A held bill has a page of its own: the lines with their racks, *Rate* and *Disc* as on the pick list, *Subtotal*, *Returned*, *Discount* and *Rounding* when there are any, *Estimated total* (*Total* once it is billed or deleted; W2-73, D-182), the prices that changed since, and its history with what came off, step by step. It is marked *Not a bill*, and it is in no report.

**Delete** there is an owner's too (`pos.held.delete`, `POST /api/held-bills/:id/delete`), with the same reasons. The server makes the step itself under the bill's lock, so a counter opening it at that moment gets it, or hears that it is gone. It refuses one that is open on a counter, billed or deleted, and says so. The counters drop it at once (the live nudge, sync spec §8).

**Who the sale counts for** (W2-71 part D): the person who **first held the bill**, whoever billed it. Sales by salesman, the sales register, the dashboard's salesmen, the discounts given, Bills' salesman filter and the AI connector follow it; a corrected version counts as its first. Nothing is stored on the sale: the reports find the held bill by the sale's number (`apps/api/src/reports/sales-credit.ts`). The printed bill, the cash desk and the day's cash name **who finished it** (owner, 29 Dec), and the bill's page in the back office names both: *Held by Bilal · billed by Usman*.

## 18. Void and reissue (W1-12)

POS-11, PRD W5, D-002, owner answers 1–3 and 5 to W1-12. The rules are `checkVoid`, `canVoid`, `buildVoidDocument` and `reissueBill` in `packages/domain`; the worker writes the void (`db/void.ts`), the server reviews it with `reviewVoid`.

**`Alt+V` *Void a bill*:** this counter's bills of **today** that aren't voided, newest first; type part of the number or **scan the bill's code** (the customer's paper bill); a click, or `↑ ↓` and Enter, chooses. Each row has the time, the customer, the lines, the total and how it was paid. **A bill that can't be voided says why over the list**, and the list stays (W2-59 part D). A bill is voided **only on the device that made it** (owner answer 2), on its business day.

**The cash desk check:** a bill without cash needs nothing from the desk. For one with cash, a desk looks at its own handovers and queue; a counter asks the server (`GET /api/sync/bills/status`, at most 3 s), which also sees an offline scan whose bill hasn't arrived. *C03-S000412 was handed over at 14:05 by Ali. Use a return.* refuses it (owner answer 1: never after the handover, for any role). Offline or without an answer, the counter asks **Has the cash been handed over?**, with the bill and the amount (W1-23; the salesman hands the cash over, not the customer); the server flags a void whose cash was taken all the same (`cash_received_for_void`).

**Where the money is (W1-23, D-111, `voidOrReturn`):** a void is only for a bill whose money hasn't reached the shop. Each payment part that brings money in is checked: the desk's cash as above; a bank, wallet or card part **always by asking, online too** (*Has the money arrived?* with *JazzCash for C03-S000412, Rs 400*), because only a person checking the account's app or SMS knows; on account asks nothing. Nothing arrived: the void goes on, and records each answer (`SaleVoidV2.paymentChecks`), shown to the approver. Everything arrived, or only the desk's cash still to come: no void, the return opens on that bill (§19). A bank, wallet or card part not received while another part arrived: *Rs 400 by JazzCash hasn't reached the shop. Once it has, return the bill.* **The question** (W2-59 part D) has *Yes* and *No* and starts on *Yes*, so a quick Enter never voids a bill that may be paid; when it is the bill's only payment, the answers say what they do (*Yes, return it*, *No, void it*). `Esc` goes back to the list, and nothing changes. **A return's refund (W2-54 fix, D-165)** is judged the same way, the other way round: a cash refund is known from the desk (paid out: *C03-S000415's refund was paid out at 14:05 by Ali: it can't be voided.*), and offline the counter asks **Has the refund been paid out?**; a refund sent by bank, wallet or card left the shop at the counter, so the return can't be voided (*… refund was sent by Raast: it can't be voided.*); a refund credited to the customer's account asks nothing.

**The approval** (PLT-07, as for a price, §10): the bill, its total, its customer, its salesman, and the desk's status with what was answered (or how it was paid); someone holding **`pos.void`** with a window other than `none` picks their name and enters **their own PIN** (wrong PINs count towards their own lock), and a **reason**: *Wrong item, Wrong quantity, Wrong price or discount, Wrong customer or payment, Duplicate bill, Customer cancelled*, or *Other* with a note (owner answer 5). The approver may be the person voiding.

**The void** is a document of **family `V`** (`C03-V000001`, `SaleVoidV1`, sync spec §6.2), written with its outbox row in one local transaction (rule 6), signed after the commit and pushed at once. **The bill is never changed** (rule 3): it keeps its number, and the counter prints it again with a **VOID** band (the void's number, when, who asked, who approved, the reason). A reprint (§13) of a voided bill carries the band too, and Find bill (§21) marks it *Voided*. A voided bill leaves the credit figures (§15) and, on a desk, its queue at once.

**Reissue:** after the void, *C03-S000412 is voided* offers *Reissue now (Enter)* or *No, done (Esc)*. The new open bill has the voided bill's customer, tier, lines, prices and note, with its **price approvals** (owner answer 3: they hold while the prices stay); a credit approval is asked again at payment. The bill panel shows *Reissue of C03-S000412*; it is corrected and paid like any bill, gets the next `S` number, carries `reissueOf` and prints *Reissue of C03-S000412*. **With a bill open, that one is held first**, in the same local transaction (`openOver` in `db/held.ts`, W2-59 part D), and the button reads *Hold mine & reissue*. When it can't be held (no `pos.sale.hold`, or a marked return with nothing sold) the pop-up stays and says why; both bills stay as they are, and the void stands.

## 19. Return and exchange (W1-13)

POS-12, PRD W6 and W7, D-005, D-006, D-007, D-044, D-051, D-100, owner answers 1–5 to W1-13. The rules are `returnable`, `refundFor`, `returnNeeds`, `lowestPrice90`, `addReturn`, `replaceReturn` and `buildReturnDocument` in `packages/domain`; the worker finds bills and writes the return (`db/returns.ts`, `db/checkout.ts`), the server reviews it with `reviewReturn`.

**`F3` *Return / exchange*** on an empty bill (a bill with lines is held first, `F8`), one step at a time, and `Esc` goes one step back (W2-59 part E). One search box: **scan the bill's code**, type its number (`C03-S000412`, `S412`), **4 or more digits of a phone** (the bills of customers with that phone, and walk-in bills with it), or **a date** (`2026-11-02` or `2/11/2026`). It searches the branch's bills of the last 90 days pulled to this counter (sync spec §3) and this counter's own documents, its unsynced ones too; voided bills aren't listed, and an old one says *Older than 30 days*. Each row shows the number, the day, the customer, how many lines and the total. Enter opens the selected bill; **a scan opens the bill scanned**: its Enter waits for the list of the whole number, never opening one found for a part of it. `↓` past the last bill, or a click, is *No receipt*, also for a bill of another counter that hasn't synced: its number is the reference.

**Marking lines:** each line shows what was sold and at what price, what came back already (the server's returns and this counter's own; *Returned before* when nothing is left) and, beside its box, what can still come back. Type the **quantity back** (or − and +; `↑` `↓` go from box to box; *Return everything* marks all that is left): more than can come back, or half of something sold whole, turns red while it is typed. A marked line asks its **reason** (*Wrong part, Unused option, Defective, Changed mind, Other* with a note) and where it **goes** (*To shop* or *Damaged*; *Defective* presets Damaged). The refund stands beside the button; while something is missing the button is off, and Enter says what and goes there. Enter puts the returned lines on the bill. **One original bill per return** (owner answer 2): the bill takes that bill's customer, and the return can't change it.

**The refund** for `k` of the `r` units left is the line's value left × `k` / `r`, half away from zero; all that is left refunds exactly what is left, so a line returned in parts adds up to what the customer paid, after the bill discount.

**No receipt** (a lost bill, a bill from before go-live, owner answer 4): find each item (a scan waits for the items of the whole code, as in the search above), type how many come back and the **refund each**, which starts at the lowest net price of the branch's last 90 days (else today's default-tier price, else blank). Optionally the old bill's number as the reference. The manager sets the final price before approving: `Esc` on the approval goes back to it.

**Approvals on the same screen** (PLT-07, as for a price, §10), with what comes back, each line's refund (*lowest Rs 900* in amber when the price typed is above it) and the refund in large figures; one approver's own PIN covers every need, and `Esc` goes back to the marks as they were (W2-59 part D): *the seller can't process returns* (`pos.return.create`, D-051), *outside the policy* (past the tenant's 30 days or the category's own window, or a non-returnable category: `pos.return.outside_policy`), *no receipt* (`pos.return.no_receipt`), *bill found by its item* (the same permission, W2-77, below). The reasons are *Regular customer, Manufacturer defect, Lost bill, Bought before go-live, Owner's instruction*, or *Other* with a note (owner answer 3). Each is an override on the document; a no-receipt one keeps the suggested and the approved price.

**On the bill panel** the returned lines come first, in orange, under *Returned from C03-S000412* (or *Returned without a receipt*), then the sold lines under *New items* (an exchange: add them from search as on any bill, with every price rule; a bill discount is on them only). The totals show *Returned −Rs X*; a negative total is orange. **Change** beside the bill's number, or `F3` again, opens the marks as they were (W2-59 part E): *Save* puts the changed return in place of the old one and keeps the new items (`replaceReturn`, the same checks), *Cancel* changes nothing, and what needs an approval asks for it again. `Alt+C` clears the whole bill.

**Deleting one returned item** (W2-66, `removeReturnLine`): the bin at its end, or `Del` on it. The refund follows; the last one takes the whole return off, and the new items stay as a normal sale. It asks for no new PIN, since less comes back at the prices the manager saw; only the approval of a refunded Labour Charge goes when no Labour Charge comes back any more.

**Settling** (§12, POS-17, D-053): the total is sold − bill discount − refunds, cash-rounded. Above 0 the pad pays as usual. **Below 0** the pad offers **Refund cash at desk** (`F9`: the desk pays it out from its queue or by a scan, cash desk spec §6), **Credit to account** (only with a customer with an account; the counter doesn't count it against the customer's unsynced credit, §15), and **Refund by transfer** (a bank or wallet method, its reference optional (D-187), then the PIN of someone with `pos.override.approve`, override `refund_transfer`, owner answer 1). **At 0**: *Finish even exchange* (`F9`), with no payment. One refund method per document; refund popups show the amount in orange.

**Finalize** is §12's one local transaction; the worker checks the returned lines again in it, so two returns of one line on this counter can't both pass (*That's more than can still come back of that line*). On a desk with an open session, a cash refund is paid out to it at once (cash desk spec §7). The document is **`SaleDocumentV2`** (sync spec §6.1); a plain sale stays V1.

**The print** (§13): *RETURN* or *EXCHANGE*, *Returned from C03-S000412 (2 Nov 2026)* or *No receipt · old bill 023956*, the returned lines first with their reason and condition, a *Returned* row in the totals, and *Refund due Rs 450, collect at the cash desk*, *Credited to account* or *Refunded by Raast*; the bill code carries the negative amount (`C03-S000415 -450`).

**A return can be voided** like any bill (§18), before its payout; a voided return isn't reissued: start the return again with `F3`. Until the W2-54 fix (D-165) the server refused such a void as `bad_schema`: the void's schema took no amount below zero.

**An unpaid bill of today is voided, not returned (W1-23, guard 1):** opening this counter's own cash bill of today whose cash hasn't reached the desk (the server's answer; offline, the paid question) says *The cash for … hasn't been handed over at the cash desk yet. Void it and reissue it without what comes back* and opens the void on it. A bill with a bank, wallet or card part (paid at the counter), a bill of an earlier day, or another counter's bill goes on to the return; its refund then waits at the desk until the bill is paid (cash desk spec §12a).

**From Find bill** (§21) Return opens over it, and its way back is there (W2-76, D-185).

**A bill found by an item on it (W2-77, D-186) takes a manager's PIN** (owner, 2 Jan 2027: *Keep the PIN*). Without it, somebody with a part and no bill could be given another customer's bill for the same part, and the PIN of a return without a receipt would be passed by.

- Return starts on that item's line and says *Bill found by its item: a manager approves it next*. The approval has *Lost bill* chosen. Somebody with `pos.return.no_receipt` approves it, and one PIN covers the other needs too.
- **The rule is the chip** in Find bill: from the list, from an opened bill, after `← →`, and when the bills were narrowed by a customer. It holds when the question about an unpaid bill of today comes first. A bill found by its number, a scan, a date, a name or a phone asks for nothing new, and looking at a bill or copying it never asks.
- The open bill keeps it (`byItem` on the return's source), so *Change* asks again. The document carries the override `item_found_return` (sync spec §6.1); the server checks who approved, and can't tell when one is missing.

## 20. Stock position (W2-48)

D-157, POS-02, POS-03, owner answers of 12 Dec 2026; the look of [W2-59](plans/W2-59-counter-redesign.md) part F (D-169). `StockPositionDialog`, opened with **`Alt+I`** from the search or the bill lines; the cash desk's selling screen has it too.

- **The frame** (`popup/FullPopup.tsx`, shared with Find bill): the window less a 16 px margin, and never another size; only the table scrolls. On top the title, the search (`F2`) and the count; under it one bar: *Close* `Esc`, *Show cost* `C`, *Add to bill* `Enter`. A button that can't do anything now looks off.
- **It opens on** the counter's search text (without a `2*` quantity) with the selected result highlighted, or, from the bill lines, on the selected line's item code.
- **The same search as the counter** (§9), at most 50 rows, but every price is the **default tier's** (Retail), whatever the bill's tier (answer 4). With more found the count says *50 of 312 items*.
- **The table**, in the owner's order of 29 Dec 2026 ([plan](plans/stock-position-column-order.md)): Item (the name; its code and first OEM number under it) · **Stock** (the Shop only, §9's number with this counter's unsynced bills; 0 grey, below zero red) · **Cost price** · **Sale price** · Rack · Brand (the origin) · Category (the size and the unit) · Fits (the first vehicle, and **+N** for the others). Long text is cut with … on one line.
- **Sorting** (D-179, [plan](plans/stock-position-sort.md)): a press on a heading sorts by it, the next reverses, the third goes back to the best match; in the table `← →` go through the columns and `S` reverses. Stock starts with the most, a price with the lowest, the rest A to Z; an item without the value is last both ways. **Everything found is sorted, then cut to 50** (`stockPosition` in the worker). A label beside the count names the order, and its × ends it. The first row is selected. A new search text goes back to the best match. The cost price can be sorted only while it is shown; when it hides, the order stays.
- **Fits**, a line under the table, names every vehicle of the selected item, or *No vehicle listed*.
- **The cost price** is the item's **last purchase price** (`item_cost_prices`, sync spec §3), not the average. It shows `•••` until **`C`** in the table (after `↑ ↓`; in the search box `C` is a letter) or the button; both show the whole column for **10 seconds**, and again or closing hides it sooner. For an item not bought since 1 July 2026 it is the legacy system's cost price, until its next receipt (W2-56, D-167). An item with no known cost price shows **—**.
- **Who sees it:** everyone holding `pos.cost.view`, which every role template has (answer 6); without it there is no Cost price column and no button, and `C` does nothing. The back office's `cost.view` (average, profit, stock value) is separate.
- **`Enter`** adds one of the selected item to the bill at the bill's tier, as from the search, and closes; pressed before the search has answered (a scan), it waits and adds what the new text finds, never the row still on screen ([plan](plans/stock-position-enter.md)); `F2` returns to its search box; `Esc` closes.
- **Offline** it all works from the counter's own copy. Information only: nothing here changes a price, the floor or an approval.

## 21. Find bill (W2-49)

D-158, POS-10, POS-12, PLT-12, [plan](plans/W2-49-find-bill.md), the owner's answers of 15 Dec 2026; the look of [W2-59](plans/W2-59-counter-redesign.md) part F (D-169). `FindBillDialog`, opened with **`Alt+P`** from the search or the bill lines (it replaced the reprint list, §13); the cash desk's selling screen has it too, and the Cash desk screen itself without *Return* and with what the desk did with the bill (W2-66, cash desk spec §3a). The frame is Stock position's (§20). **Anyone unlocked** may use it, without a PIN.

- **The list** reads what the counter has, offline too: the branch's pulled bills of the last 90 days (SYN-01) and this counter's own `local_documents`, its unsynced ones included; a local document wins over the pulled row of the same id. One search box (`F2`) takes a bill number or its end, a scanned bill code (D-146), a date, a phone, a customer's name or code, or an item (W2-77, below).
- **The periods** (W2-76, D-185) are six buttons beside it: **Today · Yesterday · This week · This month · Last month · 90 days**, `Alt+1` to `Alt+6` in the row above the letters, from the box and the list. It opens on Today, newest first. The days are the back office's own (`periodOf` in `packages/domain`, a week from Monday), counted from the business date. How many bills there are and their days stand at the end of the row (*130 bills · Thu, 31 Dec*).
  - **A number, a scanned bill or a date** is always looked for in all 90 days, whatever is chosen, and *90 days* lights up. Choosing a period then takes it out of the box.
  - **A name, a code or a phone** is looked for in the chosen period, and stays when another is chosen; with none chosen, in all 90 days. So is an item.
- **By an item** (W2-77, D-186, [plan](plans/W2-77-find-bill-by-item.md)): its name, code, size, part number or barcode, as §9 finds them. Not looked for with a whole bill number, a scanned bill, a date, one letter or fewer than 4 digits.
  - **The items** take the place of the bills when no bill fits: name, code and size · *Bills* · *Sold* · *Last sold*, only those sold in the period, the most bills first. When bills fit too they are shown as before, with one row above them (*8 items named “city”*): `↑` or a click goes to it, and it is never chosen by itself, so `Enter` still opens the first bill.
  - **A label** (a code with a digit in it, or a barcode, whole) finds its own item and no other, or nothing when it wasn't sold, so the scanner's `Enter` opens its bills and never those of a longer code.
  - **The figures:** *Bills* counts what opens, voided ones and returns too; *Sold* leaves the voided ones out and takes off what came back. A bill corrected in the back office counts once, as its current version, on the day it was sold; this counter's unsynced bills, voids and returns count at once.
  - **Its bills** (`Enter`, *Show bills*): every bill with it, newest first, in the days it was counted in. A chip between the search and the table names it. *Qty* and *Price* take the place of *Items* and sort as the others do, the most first; *Total* is called *Bill total*. Qty is below zero on a return. Price is the unit price of its line, after a discount on that line and before one on the whole bill; at two prices it says *Mixed*, with both in the tooltip.
  - **Typing then looks inside them**: a customer, a phone, the end of a number, a date. A whole bill number, a scanned bill or another label leaves the item and is looked for everywhere.
  - **Back to the items:** × on the chip, or `Backspace` in the list or the empty search box, with the text typed before. An order by Qty or Price goes with the item.
  - **Names** are today's: an item renamed since is found by its new name. An item this counter no longer has isn't listed.
- **The order:** a press on a heading sorts the whole period, the next reverses it, the third goes back to the newest first; `← →` and `S` do the same in the list. First comes the newest, the most items or the highest total, or A. Walk-ins, and bills that paid nothing, are last both ways; equal ones stay newest first. The order stays when the period or the text changes (Stock position's doesn't, §20). The heading is shared (`popup/SortHeading.tsx`).
- **All of it is counted.** The worker answers with the ids of every bill found, in order, and the first 100 in full; the next 100 are read by id as the list is scrolled or stepped through (`findBillRows`, `screens/use-found-bills.ts`), so a bill that arrives meanwhile moves nothing. One question is asked for the whole period, not a few for each bill.
- **A scanner's Enter comes before its list:** `Enter`, `F3` and *Print copy* then wait for the list of what is typed and take its first bill, never one of the list still on the screen (30 Dec 2026, as Return and Void). Typing on or closing the screen drops it.
- **A scan while the keys are in the list or on a bill** goes to the search box (W2-77): a label has letters, and `P` would print and `S` sort. Keys less than 50 ms apart are a scan (`counter/box-keys.ts`), so `P` and `S` wait that long for the next one.
- **The rows** are one line a bill, 36 px high: Bill no. (its prefix is the counter; a green dot in front for this counter's own, *Made at this counter*) · Date and time · Customer (the name, or *Walk-in*, with the code and the phone's last four digits beside it; a long name is cut, never the code) · Items · Paid by (the method, or *Split*) · Total · one tag, under no heading: the first that is true of *Voided* (the row is grey, its total struck through), *Waiting* (cash desk only), *Returned* or *Part returned*, and *Corrected*.
- **A bill corrected in the back office** (W2-50, D-159) is listed once, as its current version, **on the day and at the time it was sold** (owner, 1 Jan 2027), with *Replaces C02-S000412* in its tag's tooltip. Any of its numbers finds it. The day comes from its first version, through `replaces_id`; if that one is no longer on the counter, it keeps its own.
- **Nothing to show:** an icon, what was looked for and where (*No bills yet today*, *No bill for “rehman” yesterday*, *No bill found for “C03-S009999”*, *No bill with this item yesterday*), and one line on what to try. No button; `Enter` does nothing.
- **The bar** says *Synced 4:20 pm* (with the date when it wasn't today); that a counter that is offline shows its bills later is in its tooltip.
- **The bill** (`Enter`) reads as an invoice (`BillSheet`, one model built three ways, `bill/bill-sheet.ts`), its number in the title: the shop; *SALE BILL*, *RETURN* or *EXCHANGE*; *Bill to* with the customer's code, whole phone and **balance** (the pulled `customer_balances`, as `F4` shows it, with the sync time), or *Walk-in*; a stamp *PART RETURNED*, *RETURNED* or *VOIDED*; the date and the salesman; the lines (# · Code · Description · Qty with its unit · Rate · Discount · Amount, D-139) with the OEM number, rack, fitter and *Returned 1 · on C03-S002110, 15 Dec*; Subtotal, Bill discount, Rounding, **Total**, each payment with its reference, Cash received, Change; *Since the sale* (the returns, the copies printed). Read only (rule 3).
  - **The note** (W2-75, D-184), when the bill has one, stands over *Since the sale*. In *Offline · summary only* it isn't known and isn't shown.
  - **This counter's own bills** come from its own documents, whole, online or not.
  - **Another counter's bill, online:** the server's whole bill (`GET /api/sync/bills/:number`, sync spec §6.3), *Full bill from the server*.
  - **Offline, or no answer in 5 seconds:** the pulled summary, *Offline · summary only*; the salesman, discounts, cash received and change read *When online*.
- **The bar and the keys:** in the list *Close* `Esc`, *Return* `F3`, *Print copy* `P` (outside the search box, where `P` is a letter), *Open bill* `Enter`; on the bill *Back to list* `Esc`, *Return* `F3`, *Print copy* `P`, and `← →` at the top for the previous or next bill of the list; `↑ ↓` select or scroll, `F2` searches. A press that can't be answered says why in the bar.
- **The copy** prints today's bill (§13), with the band naming the printing counter; a voided bill prints with its VOID band (§18). This counter's own bills print offline; **another counter's bill only from the server's answer** (offline its button is off, and `P` says *Another counter's bill can only be copied online*), because the counter doesn't keep its discounts, salesman or cash received and a copy must match the original. Its items have their size after the name, as on the counter's own bills, since W2-74. Every copy is kept in `reprints` under the bill's id and pushed as `bill.reprinted` (§13), whichever counter made the bill.
- **`F3`** opens Return (§19) **over Find bill**, with that bill already chosen (W2-76, D-185). A voided bill and a return itself have none; a bill whose items all came back still does, for its Labour Charges.
  - *Back to list* `Esc` (*Back to bill* from an opened one) closes Return alone: Find bill is as it was, and the keys are where they were. In the search box its text is selected, so the next scan takes its place.
  - *Add to bill*, after the approval if it needs one, closes both.
  - Of a bill found by an item it takes a manager's PIN (§19, W2-77).
  - With a bill open at the counter no return starts: Find bill stays and its bar says *A return starts on an empty bill. Hold the open bill or finish it first.*
  - The question about an unpaid bill of today (guard 1, §19) opens over Find bill; *Cancel* goes back to it, and *Void and reissue* closes it.
