# W2-43 Follow-ups: one × per filter, History as a timeline, the document's buttons on the right, the dashboard's time

| | |
|---|---|
| **Module** | reports (the report frame, the dashboard), with purchasing (the goods receipt and purchase return pages). **Not** `apps/pos` or `packages/ui` (D-127) |
| **Status** | Accepted by the owner in chat (2026-12-11): "Yes fix it including the following". Small fixes: one PR, this plan its first commit |
| **Refs** | W2-42 (D-152, the filter row), W2-41 (D-151, the documents), W2-06 (the dashboard under 1.5 s), D-127 |
| **Size** | one day |
| **Test-first** | Yes: each point has a test that fails on today's code |

## The points (owner, 2026-12-11)

### 1. One × per set filter

On the Bills list, a set filter (*Paid by: Bank transfer*) showed an × **beside** its pill, and *Clear filters* had an × of its own: three crosses for two filters. The mockup (canvas page *Bills list*) drew the × **inside** the pill.

- A set filter's × sits inside its pill, at the end, where the ↕ was. It clears that filter.
- *Clear filters* is words alone, with no ×.
- The rest of W2-42 is unchanged.

### 2. History as a timeline on the goods receipt and the purchase return

Bill details draws its History as a timeline: a dot for each event, a line joining them, the event in bold and when and who in grey under it. The receipt and return drew a plain list. They now use the same timeline, moved into one shared piece (`apps/backoffice/src/ui/Timeline.tsx`), which Bill details uses too:

- **Draft saved**: when · who
- **Posted** (green dot): when · who
- **Posted to the books**: Journal JV…
- **Returned in PR…** (the receipt): date · amount, with *Cancelled* and a red dot when cancelled; or *No returns from it yet*
- **Replaced by / Cancelled by** the later version (red dot when cancelled): when

### 3. The document's buttons on the right

W2-41 added *Print* and made the line under the title longer (*Due … · posted by …*), so the buttons no longer fit beside the title, wrapped under it and sat on the left. As proposed to the owner:

- The buttons (*Print labels, Return goods, Amend, Cancel*) stay on the right, also when a narrow window wraps them under the title.
- *Print* moves to a small bar just above the document, on its right.
- *posted by* leaves the line under the title; History shows it.

`packages/ui`'s page head is composed, not edited: the back office puts a class on the head's parent that pushes the head's actions to the end.

### 4. The dashboard's time in the "a year of sales" test

CI failed now and then (4 Dec, 8 Dec, 11 Dec on #316): "the dashboard took 6–11 s", against 1.5 s. Nothing in a PR caused it; it came and went with the run.

**Cause**, caught locally with PostgreSQL's plan log:

- The sales queries' bill costs (`costs` in `reports/sales.ts`) read the sale movements with `qty_delta <> 0`.
- Every tenant table has row security. On such a table, PostgreSQL won't use a column's values for an operator that isn't leakproof, such as numeric `<>`; it keeps only the count of distinct values.
- The test's year has every movement at −1. When ANALYZE's sample of rows sees that value alone, the count is 1, and `qty_delta <> 0` is judged to match **one** row out of 109,500.
- So the planner loops over every movement for every bill in the period: about 200 million comparisons in place of one hash join.

**Fix:** "moves stock" becomes a `FILTER` on the sum, no longer a condition of the scan. The figures don't change: a line whose movements move no stock counted 0 before (no row) and counts 0 now (a null sum). In the database that was slow, the query went from minutes to 241 ms.

**Test:** the year test pins `qty_delta`'s distinct count at 1 before timing, so the bad case happens on every run and not by chance. It fails on today's query (the dashboard took 15.4 s) and passes with the fix.

The shop's own data has many quantities, so this was unlikely there; but every sales report reads the same `costs`, and now none of them depends on it.

The two other `qty_delta <> 0` reads (one bill's lines, `reports/bill.ts`; a return's movements, `posting/load.ts`) go by an index to a few rows and are left as they are.

## Not in this PR

- The Bill details print (W2-41 follow-up 3) and whether Cost and profit stay off the printed bill: still waiting for the owner's answer.

## Tests

- `ReportFrame.test.tsx`: a set filter shows no ↕, its × is inside its pill, and *Clear filters* has no icon.
- `documents.test.tsx`: the receipt's and the return's History events, each with its dot; the head has no *Print* and no *posted by*; *Print* sits just before the document.
- `purchasing.test.tsx`: a cancelled or replaced version's **head** doesn't say *Posted* (History still does).
- `reports-sales.int.test.ts`: the year test pins the bad statistics (point 4).
