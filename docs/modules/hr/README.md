# HR: employees and attendance (`HR`)

| | |
|---|---|
| **Status** | **Proposed** (owner, 2026-12-18, planning). Post-MVP; nothing built. Decision D-162 proposed. |
| **Requirements** | 10 (HR-01…HR-10), new with this module |
| **Feature spec** | Yes: [intent.md](intent.md) · [spec.md](spec.md) |

## Scope

A back-office **HR** group with an **Attendance** dashboard and an **Employees** list. Each employee has details, a shift, a salary history and remarks. Attendance is marked by the employees from their own phone (a printed QR on the wall, a PIN on an enrolled phone) or by an admin, who can correct any day. Overtime and leave are entered on the employee's page.

**Not in scope:**
- payroll of any kind: salary sheets, advances, payments, postings (PRD §3.2 stays as it is);
- tax, EOBI, leave balances, rosters, performance reviews;
- GPS, selfies, fingerprint or biometric devices, a native app;
- anything on the POS counters or the cash desk.

## Requirements

| ID | Summary |
|---|---|
| HR-01 | An **HR** menu group with **Attendance** and **Employees**, behind `hr.view` |
| HR-02 | Employees: add, edit, mark as left (never deleted); code, name, phone, designation, joined, shift, weekly day off, optional link to a user |
| HR-03 | **Salary history:** append-only amounts with an effective date and note; seen only with `hr.salary` |
| HR-04 | **Remarks:** a dated list per employee, tagged positive, neutral or negative; seen only with `hr.remarks` |
| HR-05 | **Attendance days:** check-in and check-out times on the server's clock; status derived (on time, late, absent, leave, day off) by pure, golden-tested rules |
| HR-06 | **Admin marking and corrections:** mark in or out, edit a day with a reason; every change kept and shown |
| HR-07 | **Overtime** entered per day in minutes, with a hint from late check-outs; **leave** entered as a date range |
| HR-08 | **Attendance dashboard:** today's tiles, not checked in, arrivals with late or early minutes, a month grid and a late-arrivals chart, any date |
| HR-09 | **Employee page:** monthly attendance calendar and summary (the performance measure), overtime, leave, salary, remarks, details |
| HR-10 | **Self check-in:** a permanent printed QR address, a phone enrolled once by an admin, an employee-chosen PIN checked on the server, lock after 5 wrong PINs, reset and unlock |

## Decisions

- D-162 (proposed): HR as a back-office module with self check-in by printed QR and an enrolled phone; no payroll.

## Tasks

HR-1 Employees · HR-2 Attendance by admin · HR-3 Attendance dashboard · HR-4 Self check-in ([spec §10](spec.md#10-tasks)).
