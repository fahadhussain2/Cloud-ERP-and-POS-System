# W2-41 A posted goods receipt and purchase return shown as documents; a staff member saved with one Save

| | |
|---|---|
| **Module** | purchasing (the goods receipt and purchase return pages, read only once posted) and platform (a staff member's page) |
| **Status** | Built (2026-12-11), build PR to `staging`; accepted by the owner (2026-12-11, in chat, #313), both questions as recommended |
| **Refs** | PUR-02 (goods receipt), PUR-03 (purchase return); W1-16 (D-105), W2-16 (the receipt laid out as the bill), W2-31 (D-143) and W2-34 (D-144) amend and cancel, W2-32 (a cancellation's page); W1-04 (staff), W2-15 and W2-24 (the leave guard); D-096 (additive contract fields), D-127 (the back office's own controls, the POS untouched), D-150 (Bill details as the printed bill); CLAUDE.md rules 1, 3, 5, 10; D-151 (proposed here) |
| **Depends on** | nothing: W2-31, W2-34 and W2-40 are built |
| **Size** | about 3 days: part A 2 (API ½, the two pages 1, tests and docs ½); part B 1 (API ¼, the page ½, tests ¼) |
| **Test-first** | Yes: the API's additions (integration) and both pages (component), written and committed before the code |
| **Mockup** | On the private design canvas, page *Details as documents*: *GoodsReceiptDoc* and *PurchaseReturnDoc*; page *Staff*: *StaffDetails*. The customer and supplier boards on the same page are **not** part of this task (owner, 11 Dec: no change to those pages) |

## Why

The owner, 10–11 Dec:

- **A posted goods receipt and purchase return** look like a form today: the same fields as the draft, greyed out. Once posted they are filed paper and should read as one, like Bill details does since W2-40 (D-150).
- **A staff member's page** has two Saves today, *Save details* and *Save roles*, so a change to both needs two clicks, and one is easy to forget.

## Part A: the goods receipt and purchase return as documents

### What changes

Only **posted** versions change: the current one, a replaced one, a cancelled one, and a cancellation. A **draft** (a new receipt, or an amendment) keeps today's form, which is laid out for typing a bill (W2-16).

| Part | Goods receipt | Purchase return |
|---|---|---|
| **Head** | ← Goods receipts; *Goods receipt GR000014* and its state (*Posted*, *Replaced*, *Cancelled*, *Cancellation*); *Due {date} · posted by {name}, {when}* | ← Purchase returns; *Purchase return PR000002* and its state; *From GR000011 · posted by {name}, {when}* |
| **Actions** (as today, same permissions) | *Make labels*, *Return goods from this receipt*, *Amend* (or *Open the draft amendment*), *Cancel receipt*, and a new *Print* | *Amend*, *Cancel return*, and a new *Print* |
| **Version note** | As today (W2-31): *Replaced by …* / *Replaces …*, with the reason | As today (W2-34) |
| **The document: head** | The shop's name and the receiving branch's header lines (address, phone, extra lines; no counter's print profile); *GOODS RECEIPT* | The same; *PURCHASE RETURN* |
| **The document: two boxes** | **From supplier:** name, code, the supplier's bill no., bill date. **Received:** receipt no., received on, into (location), payment (*Not paid yet (on the supplier's account)* or the bank), due date | **To supplier:** name, code, from receipt (a link), the supplier's bill no. **Returned:** return no., returned on, from (location), reason, note |
| **The document: lines** | # · Code (opens the item) · Item · Qty · Unit · Unit cost · Disc · Net cost · Value | # · Code · Item · Qty · Unit · Unit cost back · Value |
| **The document: foot** | *Matches the supplier's bill* (or the difference, in red); the notes; signature lines *Received by* and *Checked by*. Totals: Lines, Line discounts, Bill discount, **Total**, As printed on the bill, Difference | *Taken off what the shop owes {supplier}.*; signature lines *Sent by* and *Received by (supplier)*. Totals: Lines (items · pieces), **Supplier owes back** |
| **Stamp** | *REPLACED* or *CANCELLED* across a version that is no longer current | The same |
| **A cancellation** | Titled *CANCELLATION OF GR000014*; its lines are what went out of stock (today's *Taken out* list, W2-32) | Titled *CANCELLATION OF PR000002* |
| **Beside the document** | **Supplier's account:** what the shop owed before, this receipt, what it owes now. **Stock in:** into, items and pieces, and the retail check (*Every retail above cost*, or which lines aren't). **History:** draft saved (when, who), posted (when, who), posted to the books (the journal's number), each return from it (a link, its date and value) or *No returns from it yet*, and its amendments or cancellation (links) | **Supplier's account:** before, this return, after. **Stock out:** from, items and pieces. **History:** as the receipt's |

### Design

| Choice | Why |
|---|---|
| **New fields in `ReceiptView` and `ReturnView`, added only** (D-096):<br>• the supplier's code;<br>• each line's unit;<br>• `sheet: { shopName, headerLines }` from the receiving branch (`billHeaderLines`, without a profile's lines);<br>• who posted it (from the audit log's record of the post) and when the draft was first saved;<br>• the journal's number;<br>• a receipt's returns (number, date, value, status);<br>• `account: { before, after }`: the supplier's balance just before this document's ledger entries and just after them, by posting order. Null on a draft | The pages need them, and each stays one request |
| **One document component for both**, in `apps/backoffice/src/purchasing/`, with the paper colours `--paper*` that W2-40 added to `styles.css` | The same look as Bill details, and the receipt and the return read alike |
| **The draft form is untouched**; the posted branch of `ReceiptScreen.tsx` and `ReturnScreen.tsx` draws the document instead of the greyed form | Nothing changes for whoever types a bill |
| **Print** (question 1): the document alone on A4, with its signature lines and *Printed by {name} on {when}* at its foot; the buttons and the side panels are left out | It is the paper filed with the supplier's bill |
| **Every word an i18n key**, the shop's money and date formats, CSS logical properties | Rule 10 |

## Part B: a staff member's page with one Save

### What changes

As the mockup *StaffDetails*:

- **One form, one Save.** Details (full name, short code, email; the username can't be changed) and roles (cards, ticked as many as needed, each with its branch) save together.
- **A bar at the bottom** while anything has changed: *2 unsaved changes · Short code, Cashier role*, with *Cancel* (back to what is saved) and *Save*. A changed field or role shows *Changed*; a newly ticked role shows *New*.
- **Leaving with changes asks first**, as the item form does (W2-24, `useLeaveGuard`).
- **Each role card** has the role's name and, for the roles made from the shop's templates, one line on what it allows; a role the owner made has its name only.
- **The back-office password and the counter PIN stay instant actions** in their own panels, each asking first, with the line *These act at once and ask first. They aren't part of Save.* *Deactivate* stays in the head.
- A manager without `admin.users` still sees only the counter PIN (W1-04).

### Design

| Choice | Why |
|---|---|
| **`PATCH /api/users/:id` also takes `roles`** (added, D-096) and saves the details and the roles in **one transaction**: every check of today's two calls (the short code unique, outranking, keeping your own `admin.users`, an owner remains) runs first, and any refusal saves nothing. `PUT /api/users/:id/roles` stays | One Save is all or nothing: no half-saved person |
| A duplicate short code shows at its field; the other refusals are toasts, as today (W2-15) | The page's errors stay where they are today |
| The page is built from the back office's own controls (`apps/backoffice/src/ui`) | D-127 |

## Questions for the owner

1. **What *Print* prints on a goods receipt or purchase return.** *Answer (owner, 2026-12-11): as recommended.* *Recommended:* the document alone, on A4, with its signature lines and *Printed by {name} on {when}* at the foot; the buttons and the side panels are left out. It is the paper filed with the supplier's bill. *Alternative:* the whole page with the side panels under it, as Bill details prints.
2. **The supplier's account beside a receipt that is no longer current** (replaced or cancelled). *Answer (owner, 2026-12-11): as recommended.* *Recommended:* show the balance before and after that version as it was posted, with *Not current* beside it. *Alternative:* leave the panel off a version that is not current.

## Tests (first, failing)

- **Integration** (`apps/api/src/purchasing.int.test.ts` for part A, `apps/api/src/users.int.test.ts` for part B):
  - a posted receipt's and return's supplier code, units, head, poster, first-save time and journal number;
  - the account before and after, for a receipt and a return of the same supplier, and none on a draft;
  - a receipt's returns, with a cancelled one marked;
  - `PATCH /api/users/:id` with details and roles: both saved; with a refused role (yourself without `admin.users`, or the last owner), neither saved; a duplicate short code refused with nothing saved; without `roles`, as today.
- **Component** (`purchasing.test.tsx`, a new `purchasing/documents.test.tsx`, and the staff page's tests in `App.test.tsx`, moved to a new `staff/PersonScreen.test.tsx`):
  - a posted receipt draws the document in its order; a draft still shows the form;
  - the difference shows when the total isn't as printed;
  - the stamp on a replaced and on a cancelled version; a cancellation's title and lines;
  - the side panels, and the retail check naming a line below cost;
  - the return's document, its link to the receipt, and *Supplier owes back*;
  - the staff page: one Save sends one request with both; the bar counts and names the changes; Cancel restores; leaving with changes asks; password and PIN aren't part of Save;
  - every string translated.
- **E2E:** the purchasing flows (`e2e/purchasing.spec.ts`) open a posted receipt and return as documents and print; the counter flows that add a salesman and give a PIN (`e2e/counter.spec.ts`, `e2e/till.spec.ts`) keep passing, and one of them saves a person's details and a role with one Save.

## Risks

| Risk | Mitigation |
|---|---|
| A posted page loses something the greyed form showed | The table above lists every field of today's posted page; the component tests check each |
| The account figure confuses on an amended receipt | It is the supplier's balance around that version's own ledger entries, by posting order, and question 2 decides the old versions |
| Two Saves' checks now run together and one blocks the other | All or nothing is the point; the refusal says which part, as today |

## Docs

- The decision log: **D-151** (accepted with this plan).
- The purchasing README: the receipt and return pages; the platform README: the staff page.
- The W2-16, W2-31, W2-34 and W1-04 plans' results: a pointer to this plan.

## Results

Built as planned, with these details settled while building:

- **The API** (`apps/api/src/purchasing/routes.ts`) adds `document` to both views from one helper, `documentFacts`:
  - **Who posted.** This is the posted row's last updater: a posted row is never updated again, and purchase documents have no audit rows, so the plan's "audit log" was not needed.
  - **The supplier's account.** The balance before is the sum of the supplier's ledger entries with an earlier posting order than this version's own. The balance after adds this version's entries.
  - **A receipt's returns.** Each current return from any version of the receipt is listed once. A cancelled return is shown by the version it cancelled, marked *Cancelled*.
  - **The head.** The branch's address, phone and header lines come through `billHeaderLines`, with no counter's profile lines.
- **One Save** (`apps/api/src/admin/users.ts`): `PATCH /api/users/:id` takes `roles` and runs `setRoles` in the same transaction. `PUT /api/users/:id/roles` now uses the same `setRoles`. A PATCH with roles also runs the PATCH's outranking check, as before.
- **The pages** (`apps/backoffice/src/purchasing/PurchaseDocument.tsx`, used by `ReceiptScreen` and `ReturnScreen`):
  - **The sheet.** Each document is an `article` named *Goods receipt GR000001* or *Purchase return PR000001*, drawn on the paper colours W2-40 added.
  - **A cancellation.** Its sheet is titled *CANCELLATION OF …*, and its body is the W2-32/W2-34 list of what went out or came back. That list moved onto the sheet; its region and table names are unchanged.
  - **The account panel.** *Not current* shows only on a version that a later version replaced. A cancellation is the version that stands, so it doesn't show it.
  - **Print.** On paper, the page head, the version note, the buttons and the side panels are hidden.
  - **The receipt's head.** The due date is now in the shop's date format (it was ISO).
- **The staff page** (`apps/backoffice/src/staff/PersonScreen.tsx`):
  - **Role cards.** Each card made from a template says what the role allows (`staff.roleAbout.*`). A role the owner made shows its name only. *New*, *Changed* and *Taken away* sit in the card's hint.
  - **The bar.** It sits last on the page (`order-last`), below the password and PIN panels, as in the mockup.
  - **Strings.** The old *Save details* and *Save roles* strings are removed.
- **Tests:**
  - **The staff page.** Its tests stayed in `App.test.tsx` beside the other staff tests, not a new file.
  - **E2E.** The purchasing flow checks the posted receipt and return as documents, and the receipt under print media. The counter flow saves a person's email and the Cashier role with one Save before deactivating them.

Checks (2026-12-11, local, Node 24):

- `pnpm check`: format, lint, typecheck, 3,370 tests in 165 files with coverage, builds: all passed. One earlier run had two timing failures in files this task doesn't touch (customers, sales reports). They passed alone and on every later run.
- `pnpm test:integration` (PostgreSQL 17.9): 731 tests in 63 files passed. The 9 new cases were among them.
- `pnpm e2e` (Edge): 90 passed, 1 skipped (the POS look check, which runs on CI's Linux only), on both runs.
- **In a browser, on the run's data, at 1440 px, dark and light:**
  - GR000001, cancelled GR000003 and its cancellation GR000003-1, and PR000001 looked right, and their panels' figures matched the ledger.
  - The person's page showed *2 unsaved changes · Short code, Cashier role*, saved both with one PATCH, and the database holds both changes.
  - The only console errors were `/api/auth/me` calls before sign-in, while the API was starting.
- `apps/pos` and `packages/ui`: no change against `staging`.

