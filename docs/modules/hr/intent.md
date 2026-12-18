# Intent: HR (employees and attendance)

| | |
|---|---|
| **Status** | Proposed (owner, 2026-12-18, in a planning chat). Not accepted yet. |
| **Asked by** | Owner, 2026-12-18 |
| **Spec and plan** | [spec.md](spec.md) · [plans/HR-1-employees.md](plans/HR-1-employees.md) · decision D-162 (proposed) |

## The problem

The shop has 10 to 15 employees: warehouse and stock staff, cashiers and salesmen. Nothing in the system knows who they are. The owner keeps their joining dates, salaries and notes in his head or on paper, and has no record of who came in when, who was late, who left early or who stayed late.

Most employees have no back-office account and never will. They need a way to mark their own attendance with their phone.

## Who it is for

- **Owner:** who is working today, who is late or missing, each person's history, salary changes and remarks.
- **Manager:** marks and corrects attendance, adds overtime and leave.
- **Employees:** check in and out from their own phone, with no back-office account.

## The outcome we want

1. A new **HR** group in the back-office menu, with **Attendance** (a dashboard) and **Employees**.
2. The owner adds an employee with their details, shift and salary. Salary changes are kept as a history; nothing is paid through this module.
3. Each employee has a plain list of **remarks** (positive, neutral or negative).
4. **Attendance** shows today at a glance: who hasn't checked in, who was late or early, who is on leave, and a month calendar with a simple chart.
5. An admin can **mark** anyone's check-in or check-out and **correct** any day; every change keeps who, when, the old value and a reason.
6. Each employee's page shows their **attendance history**, monthly summary (the performance measure), **overtime** entries and **leave**.
7. Employees **check in themselves**: scan a QR printed on the shop wall, enter their PIN on their own phone (enrolled once by an admin), tap Check in or Check out.

## Not part of this

- **Payroll:** no salary sheets, advances, payments, payslips or postings. PRD §3.2 "payroll" stays a non-goal; salary here is a record only.
- Tax, EOBI or social security, leave balances and approvals, shift rosters, performance reviews, recruitment.
- GPS, selfies, fingerprint or biometric machines, a native app.
- Anything on the POS counters or the cash desk.

## How we'll know it works

- The owner adds all Delux employees, with their salaries, in one sitting.
- Every employee enrols their phone and checks in for a week without help.
- The Attendance dashboard answers "who isn't in yet?" at a glance each morning.
- A forgotten check-in is fixed by a manager in under a minute, and the fix is visible in the day's history.
- No one without the salary permission ever sees a salary (API and UI tests).
