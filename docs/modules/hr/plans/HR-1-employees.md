# HR-1 Employees: list, page, salary history and remarks

| | |
|---|---|
| **Issue** | to be opened |
| **Module** | hr (new); platform (permissions seed); back-office menu. **Not** the POS, sync or posting |
| **Status** | **Proposed** (2026-12-18). Not accepted; no code before acceptance |
| **Refs** | HR-01, HR-02, HR-03, HR-04; D-162 (proposed), D-081, D-141, D-147, D-152, D-153; [spec](../spec.md) §3, §4, §5 |
| **Depends on** | nothing. HR-2 to HR-4 build on it |
| **Size** | about 2 days, one PR |
| **Test-first** | The integration tests (RLS, permissions, append-only salary) before the routes |

## The problem

The shop has no record of its employees. The owner wants each person's details, shift, salary history and remarks in one place, without payroll.

## Design

### Database (migration `0037_hr.sql`)

- Tables `employees`, `employee_salaries`, `employee_remarks`, `hr_settings` as in spec §4. The attendance and check-in tables come with HR-2 and HR-4 (their own migrations).
- Each table: `tenant_id`, `erp.enable_tenant_rls`, `erp.enable_audit`. No `erp.enable_sync`.
- `employee_salaries`: no `UPDATE` or `DELETE` (a trigger refuses them, as other append-only tables do). `amount bigint CHECK (amount >= 0)`.
- `employees.code` unique per shop; `user_id` unique per shop when set.
- Permissions `hr.view`, `hr.employees.edit`, `hr.salary`, `hr.remarks` (and `hr.attendance.edit`, used from HR-2) added to the permission list; the manager role template gets `hr.view`, `hr.employees.edit`, `hr.attendance.edit` for every shop, as `0033_labour_charges.sql` does. The owner already holds every permission.
- Mirrored in `packages/db/src/schema.ts`.

### Contracts (`packages/contracts/src/hr.ts`)

`EmployeeRequest`, `Employee`, `EmployeeListRow`, `SalaryEntryRequest`, `SalaryEntry`, `RemarkRequest`, `Remark` (zod). Money as integer minor units; times as `HH:MM`; dates as ISO dates.

### API (`apps/api/src/hr/routes.ts`, registered in `app.ts`)

- `GET /hr/employees` (filter `status=working|left|all`, `q`), `GET /hr/employees/:id`, `POST /hr/employees`, `PATCH /hr/employees/:id` (including *mark as left*).
- `GET/POST /hr/employees/:id/salaries` with `hr.salary`. The employee responses include `currentSalary` **only** for callers with `hr.salary`.
- `GET/POST /hr/employees/:id/remarks`, `PATCH/DELETE /hr/employees/:id/remarks/:remarkId` (writer only) with `hr.remarks`.
- `cnic` and `address` returned only with `hr.employees.edit`.
- Next code `E001`, `E002`… from the shop's highest.
- Not added to the AI connector's tools.

### Back office

- `menu.ts`: new group `hr` (icon `UserCheck`), items `attendance` (from HR-3; until then only `employees`) and `employees`. `GroupKey` gains `'hr'`.
- `router.ts`: `#/hr/employees`, `#/hr/employees/:id`.
- `apps/backoffice/src/hr/EmployeesScreen.tsx`: the list on the report frame (D-152): search, *Working / Left / All*, columns Code, Name, Designation, Shift, Phone (Today and Check-in phone columns join with HR-2 and HR-4); **Add employee** dialog.
- `apps/backoffice/src/hr/EmployeeScreen.tsx`: header and tabs **Salary**, **Remarks**, **Details** (Attendance, Overtime and Leave arrive with HR-2). Tabs the person may not open are not shown.
  - Salary: current salary, history with the change from the previous one, **Change salary** dialog.
  - Remarks: newest first with a tone tag; **Add remark**; edit and delete on one's own.
  - Details: **Edit**, **Mark as left** (confirm).
- Dates day first (D-141), money in the shop's format, grey placeholders while loading (D-153), every text an i18n key, logical CSS properties.

## Tests (first)

- **Integration** (`apps/api/src/hr.int.test.ts`): another shop's employees are invisible (RLS); each route refuses without its permission; a caller without `hr.salary` gets no `currentSalary`, and one without `hr.employees.edit` no `cnic` or `address`; a salary row can't be updated or deleted; the next code; mark as left; remark edit by someone else refused; the schema mirror test; deleting a shop removes the new tables' rows.
- **Back office** (`hr.test.tsx`): the HR group shows only with `hr.view`; the Salary and Remarks tabs only with their permissions; add, edit and mark as left; change salary shows the difference.
- **e2e:** the owner adds an employee, changes the salary, adds a remark.

## Docs

- Decision log D-162 (proposed, with this plan).
- Data model: the four tables. Glossary: Employee.
- `docs/modules/README.md`: the HR row.

## Risks

- **Personal data:** salary, CNIC and remarks are sensitive. They sit behind their own permissions, checked by the API, not only hidden in the UI.
- **The menu grows a group** before the dashboard exists: until HR-3, HR opens Employees directly (a one-entry group is a direct link, as Customers was).
