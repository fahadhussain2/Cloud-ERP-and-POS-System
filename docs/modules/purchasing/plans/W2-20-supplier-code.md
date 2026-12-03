# W2-20 A new supplier's code is suggested: S0001, S0002…

| | |
|---|---|
| **Issue** | #239 |
| **Module** | purchasing (suppliers): the purchasing API and the back office's supplier form; **not** `apps/pos` or `packages/ui` |
| **Status** | Accepted by the owner (2026-11-29) |
| **Refs** | PUR-01 (W1-16, D-105); owner answer 4 to W1-22 (a new customer's code is suggested, `C0001`…); [W1-22 plan](../../pos/plans/W1-22-customers.md) |
| **Depends on** | nothing |
| **Size** | about half a day |
| **Test-first** | Tests before the code |

## The problem

Adding a customer fills its code with the next free `C0001`, `C0002`… (owner answer 4 to W1-22). Adding a supplier leaves the code empty. Suppliers were built first (W1-16), and the suggestion was decided later for customers only; nothing rules it out for suppliers (owner, 2026-11-29: "Yes, S0001 codes").

## Design

The customers' way, with an `S`:

- **The API:** `GET /api/purchasing/suppliers/next-code` returns `{ code: 'S' + 4 digits }`. The number is one past the highest `S` number of any party, deleted ones too, so a code is never handed out twice. It counts any `S` code with only digits after the S, typed ones included ("S900" → the next is `S0901`). After `S9999` it gives 5 digits. Permission: `pur.receive`, the same as adding a supplier.
- **The form:** *Add supplier* asks for it when it opens and fills *Code* if nothing was typed there yet.
  - The code can still be changed before saving.
  - It never changes after saving, as today.
  - *Edit supplier* doesn't ask.
- **Uniqueness:** as today, a code is unique across every customer and supplier, ignoring case (`code_taken`). If someone else takes the suggested code before saving, the save is refused under *Code* as today; reopening suggests the next one.
- **The legacy codes** are numeric (`0210`), so an `S` code never clashes with an imported supplier, as `C` codes don't with imported customers.
- **A customer who is also a supplier** keeps the one code it has (one party, one code, PUR-01); the suggestion is only for a new party.

## Tests

- **API (`purchasing.int.test.ts`):**
  - `next-code` gives `S0001` when there are no `S` codes;
  - after an `S0041` supplier it gives `S0042`, including when that supplier is deleted;
  - a typed `S900` makes it `S0901`;
  - a salesman (no `pur.receive`) is refused.
- **Back office (`purchasing.test.tsx`):**
  - *Add supplier* opens with *Code* `S0042` from the API;
  - a code typed before the answer arrives is kept;
  - *Edit supplier* doesn't ask.
- **e2e:** the purchasing flow's *Add supplier* shows a suggested code (`S` and 4 digits) first; the flow then types its own `S100` over it, as today, so nothing after it changes.

## Verify

- `pnpm check`;
- the integration tests;
- `pnpm e2e` (`pos-look` in CI);
- `git diff --name-only origin/staging...HEAD -- apps/pos packages/ui` shown **empty**.

## Order

1. Tests.
2. The API route.
3. The form.
4. Docs:
   - a line under D-105 (a new supplier's code is suggested);
   - the purchasing README's status;
   - "as built" notes here.

One branch off `staging`, one PR.

## Out of scope

- Changing existing suppliers' codes.
- A code suggested on the counter (customers made offline are W1-22's later task).

## As built (2026-11-29)

- **As planned:** `GET /api/purchasing/suppliers/next-code` (the customers' query with an `S`), and *Add supplier* fills *Code* when it opens unless something was typed. The dialog is reset after a save, so the next *Add supplier* asks again.
- **Tests:** the screen's suggestion failed before the change; "a typed code is kept" and "Edit asks for nothing" passed before it too, as they should.
- **e2e:** the purchasing flow checks that *Code* holds an `S` and 4 digits before typing its own `S100`.

