# Spec: HR (employees and attendance)

| | |
|---|---|
| **Status** | Proposed (owner, 2026-12-18). Not accepted yet. |
| **Intent** | [intent.md](intent.md) |
| **Requirements** | HR-01…HR-10 ([README](README.md)) |
| **Decisions** | D-162 (proposed); D-081 (a PIN is never a login), D-141 (dates day first), D-147 (deleting a shop), D-152 (report frame), D-153 (loading states), D-155 (sessions) |

## 1. Scope in one paragraph

A back-office module, **HR**, that keeps the shop's **employees** (details, shift, salary history, remarks) and their **attendance** (check-in and check-out times, late and early, overtime, leave). Admins mark and correct attendance in the back office. Employees mark their own from their phone: they scan a QR printed on the shop wall and enter a PIN on a phone enrolled once. Nothing is paid, posted or synced to the POS.

## 2. Words

| Word | Meaning here |
|---|---|
| **Employee** | A person who works for the shop. Not a login. May optionally be linked to a back-office or POS **user** (`users`). Fitters are not employees (D-149). |
| **Staff** | Unchanged: the back-office *Staff* screen of login accounts (Settings). |
| **Shift** | One start and end time per employee (for example 10:00–20:00), and one weekly day off. |
| **Work date** | The shop's **business date** (tenant timezone and cutoff, architecture §4.4) at the moment of check-in. |
| **Check-in phone** | A phone enrolled to one employee, holding a long random token; the token is the credential, the PIN confirms the person. |

## 3. Menu and permissions

New menu group **HR** (`group: 'hr'`, between Accounting and Reports), two entries:

| Entry | Screen | Needs |
|---|---|---|
| **Attendance** | the dashboard (§6) | `hr.view` |
| **Employees** | the list (§5.1), each row opening the employee page (§5.2) | `hr.view` |

| Permission | What it allows | Seeded on |
|---|---|---|
| `hr.view` | Open HR, see employees and attendance | owner, manager |
| `hr.employees.edit` | Add and edit employees, set up and reset check-in phones | owner, manager |
| `hr.attendance.edit` | Mark and correct attendance, add overtime and leave | owner, manager |
| `hr.salary` | See and add salary history | owner |
| `hr.remarks` | See and write remarks | owner |

The owner role holds every permission already; the manager gets the first three by migration, as `0033` did for `fitters.edit`. **Open question 1:** should the accountant see salaries, and the manager see remarks?

**Not through the AI connector:** HR routes are left out of the connector's read tools (AIC-07 lists them; HR isn't one), so salaries and remarks never reach an AI app.

## 4. Data model (migration `0037_hr.sql`)

Every table: `tenant_id`, `erp.enable_tenant_rls`, `erp.enable_audit`; **no** `erp.enable_sync` (the POS never needs them). Mirrored in `packages/db/src/schema.ts`. Deleting a shop (D-147) covers them because the test walks every table.

| Table | Columns | Notes |
|---|---|---|
| `employees` | `id, branch_id, code` (E001…, unique), `name, phone, designation, joined_on, left_on` (null = working), `shift_start time, shift_end time, weekly_off smallint` (0–6, null = none), `user_id` (nullable, unique), `cnic, address, notes, created_at, created_by` | `cnic` and `address` optional, shown only with `hr.employees.edit` |
| `employee_salaries` | `id, employee_id, amount bigint` (minor units), `effective_from date, note, created_at, created_by` | **Append-only.** A wrong entry is fixed by a new one; the current salary is the latest `effective_from ≤ today` |
| `employee_remarks` | `id, employee_id, remark_date, tone` (`positive`\|`neutral`\|`negative`), `text, created_at, created_by, edited_at` | The writer may edit or delete; the audit log keeps the old text |
| `attendance_days` | `id, employee_id, work_date, check_in_at timestamptz, check_out_at timestamptz, check_in_source, check_out_source` (`self`\|`admin`), `status` (`present`\|`absent`\|`leave`\|`day_off`, null = derived), `updated_at` | Unique `(employee_id, work_date)`. Times are the **server's** clock, never the phone's |
| `attendance_changes` | `id, attendance_day_id, field, old_value, new_value, reason, changed_at, changed_by` | Append-only: every admin change to a day, shown in the day's history |
| `employee_leaves` | `id, employee_id, from_date, to_date, note, created_at, created_by` | A day inside a leave shows *Leave* unless someone checked in |
| `overtime_entries` | `id, employee_id, work_date, minutes integer, note, created_at, created_by` | Minutes, never fractional hours |
| `checkin_phones` | `id, employee_id, token_hash, pin_verifier, label` (browser and OS from the user agent), `enrolled_at, last_used_at, failed_pins, locked_at, revoked_at` | At most one active per employee |
| `checkin_setup_codes` | `id, employee_id, code_hash, expires_at, used_at, created_by` | One-time, 24 hours |
| `hr_settings` | `grace_minutes` (default 10), `overtime_hint_minutes` (default 15), `checkin_enabled` | One row per shop |

Docs: data model §HR, glossary (Employee, Check-in phone).

## 5. Employees

### 5.1 List

On the report frame (D-152): one filter row (search by name, code or phone; *Working* / *Left* / *All*), columns **Code · Name · Designation · Shift · Today** (*In 09:52*, *Late 25 min*, *Not in*, *Leave*, *Day off*) **· Check-in phone** (*Set up* / *Not set up* / *Locked*), and **Add employee**.

### 5.2 Employee page

A header (name, code, designation, phone, *Working since 3 Mar 2024* or *Left on…*) and tabs:

| Tab | Shows | Actions |
|---|---|---|
| **Attendance** | Month picker; the month as a calendar (each day coloured on time, late, absent, leave, day off; hover = times); the **summary**: days present, absent, late count, average arrival, early leaves, overtime total; the day list (date, in, out, hours, status, *edited* marker) | Edit a day (§7.2); *Stayed 1 h 20 m past shift — Add as overtime* hint (§7.4) |
| **Overtime** | Entries by month with the total | **Add overtime** dialog: date, hours and minutes, note |
| **Leave** | Leaves, newest first | **Mark leave** dialog: from, to, note |
| **Salary** (`hr.salary`) | Current salary; the history: amount, from date, change from previous (+5,000), note | **Change salary**: amount, effective from, note |
| **Remarks** (`hr.remarks`) | Newest first: date, tone tag, text, who wrote it | **Add remark**: tone, date (today), text |
| **Details** | Every field, the linked user, the check-in phone | **Edit**, **Set up check-in** / **Reset check-in**, **Unlock**, **Mark as left** |

*Mark as left* sets `left_on`; the employee disappears from the dashboard and their phone stops working. Nothing is ever deleted.

## 6. Attendance dashboard

For one **date** (today by default; a date picker opens any past day).

1. **Tiles:** Employees (working) · Checked in · Not checked in · Late · On leave or day off.
2. **Not checked in:** everyone whose shift start plus `grace_minutes` has passed with no check-in, no leave and no day off; each row with **Mark in**. Before their time they show as *Expected 10:00*.
3. **Arrivals:** checked-in people, in arrival order, with *12 min early* / *On time* / *25 min late*, and check-out when there.
4. **Month grid:** employees × days of the date's month, each cell coloured (on time, late, absent, leave, day off, not yet); hover shows in and out times; a click opens that day on the employee's page.
5. **Chart:** late arrivals per day across the month (bars), drawn with the report frame's own SVG charts (`reports/frame/Charts.tsx`), no new library.

Statuses are **derived** by pure functions in `packages/domain/src/attendance.ts`, golden-tested: `dayStatus`, `lateMinutes`, `earlyMinutes`, `workedMinutes`, `overtimeHint`, `monthSummary`. An explicit `status` on a day (an admin's *Absent* or *Leave*) wins over the derived one.

## 7. Marking attendance

### 7.1 Self check-in (phone)

1. The wall QR holds a permanent address: **`https://app.zorbixtechnologies.com/checkin`**. It is only a shortcut; the phone could bookmark it. The address is part of the printed sheet and must never change.
2. The page reads the phone's token (an `HttpOnly`, `Secure`, `SameSite=Strict` cookie, `Path=/api/checkin`, one year). No token: *This phone isn't set up. Ask your manager.*
3. With a token it shows *Hi Bilal* and today's state, a 4-digit PIN pad and one button: **Check in** (none yet), **Check out** (checked in), or *Done for today 09:52–20:07*.
4. On a right PIN the server records the time on its own clock. A second check-in on the same day is refused; a check-out without a check-in is refused (*Ask your manager*).
5. **5 wrong PINs lock the phone** until an admin presses **Unlock** (platform spec §4's rule, its own counter).

**The check-in PIN is not the staff PIN.** It lives on `checkin_phones.pin_verifier` (same PBKDF2 format and the same refusals: repeated digits, straight runs), is checked only on the server, and opens nothing but this page (D-081: never a back-office login).

### 7.2 Admin marking and corrections

- **Mark in / Mark out** on the dashboard and the employee page: time defaults to now, can be changed, reason optional.
- **Edit a day:** check-in, check-out, status (*Present*, *Absent*, *Leave*, *Day off*, or *Automatic*). **Reason** required when changing an existing value.
- Each change writes `attendance_changes` and shows in the day's history (*Changed by Asif, 18 Dec 11:02: in 10:40 → 09:55. "Forgot to scan"*). Admin-entered times carry an *edited* marker.

### 7.3 Phone set-up

1. **Set up check-in** on the employee page shows a one-time QR (24 hours, one use) with a short code under it.
2. The employee scans it with their own phone and chooses a 4-digit PIN twice. The server stores the token and PIN hashes; the phone gets the cookie.
3. **Reset check-in** revokes the current phone and shows a new set-up QR (new phone, forgotten PIN). **Unlock** clears the wrong-PIN lock.

### 7.4 Overtime

Entered by an admin (**Add overtime**). Where a check-out is more than `overtime_hint_minutes` past the shift end, the employee page offers a one-click *Add as overtime* prefilled with the minutes. Overtime is information only; nothing is paid.

## 8. API

Back office (session, permissions as §3, all inside `withTenant`):

- `GET/POST/PATCH /hr/employees`, `GET /hr/employees/:id`
- `GET/POST /hr/employees/:id/salaries` (`hr.salary`), `GET/POST/PATCH/DELETE /hr/employees/:id/remarks` (`hr.remarks`)
- `GET /hr/attendance?date=` (dashboard), `GET /hr/employees/:id/attendance?month=`
- `PUT /hr/employees/:id/attendance/:date` (mark or edit, with reason), `POST /hr/employees/:id/overtime`, `POST /hr/employees/:id/leaves`
- `POST /hr/employees/:id/checkin-setup`, `POST /hr/employees/:id/checkin-reset`, `POST /hr/employees/:id/checkin-unlock`

Public check-in (no session):

- `POST /checkin/enrol { shopCode, code, pin }`: the shop from `tenant_directory`, as device enrolment does; rate-limited per IP and per shop (10 per 15 min).
- `GET /checkin/me`, `POST /checkin/punch { pin, kind }`: the cookie carries `<tenantId>.<token>`, looked up under RLS as device tokens are (platform spec §2); rate-limited per phone.
- Every punch and every failure writes the audit log.

## 9. Accepted risk: the printed QR

The wall QR is not a proof of presence: an enrolled employee can check in from anywhere (the QR's address is not secret). **The owner accepts this for now** (2026-12-18). The phone token and the PIN still stop one person checking in for another without their phone and PIN, and every day can be reviewed and corrected.

Later options, each its own decision: a QR rotating on a shop screen; accepting or flagging check-ins only from the shop's Wi-Fi address; a fingerprint scanner.

## 10. Tasks

Each a GitHub issue and its own plan before building, in this order:

| Task | What | Size |
|---|---|---|
| **HR-1** [Employees](plans/HR-1-employees.md) | Migration (employees, salaries, remarks, settings, permissions), API, HR menu group, Employees list, employee page (Details, Salary, Remarks) | about 2 days |
| **HR-2** Attendance by admin | Attendance tables, the domain rules (golden), mark and edit with history, overtime, leave, the employee page's Attendance, Overtime and Leave tabs | about 2 days |
| **HR-3** Attendance dashboard | Tiles, Not checked in, Arrivals, month grid, chart, date picker | about 1.5 days |
| **HR-4** Self check-in | Set-up codes, phone enrolment, PIN, the public check-in page, reset and unlock, the printable wall QR sheet | about 2 days |

## 11. Open questions

1. Who besides the owner sees salaries (the accountant?) and remarks (the manager?)
2. When to build: after go-live (1 Jan 2027) is assumed.
3. A counter PC fallback for an employee without a smartphone is **not** planned (admins mark them, §7.2), so the POS stays untouched. Fine?
4. Shift per weekday (for example a shorter Friday) is left out: one shift per employee. Fine?
