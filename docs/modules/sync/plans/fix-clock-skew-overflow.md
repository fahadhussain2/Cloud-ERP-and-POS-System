# A wrong clock must not stop a counter's sync (SYN-02, SYN-03, PLT-09)

| | |
|---|---|
| **Issue** | none (branch `claude/project-thread-3sjxqe`) |
| **Module** | the push in `apps/api/src/sync/push.ts` |
| **Status** | Accepted (owner, 2027-01-02). A bug fix: one PR, this plan in its first commit |
| **Refs** | SYN-02, SYN-03, PLT-09, D-094, sync spec §6.2 |
| **Size** | about ½ day |

## The problem

Every push saves how far the counter's clock is off, in milliseconds, in `device_status.clock_skew_ms`. That column is an `integer`: at most about 24.8 days. A counter further off than that gets a `500` for every push.

The error comes after the documents are stored, each in its own transaction. So the bills are safe, but the counter is never told: it sends the same oldest 100 again, and what waits behind them never leaves the PC. The audit events and the counter's health, saved in the transaction that fails, are lost from that attempt.

Until the fix is live, correcting the PC's clock clears it at the next push.

## The change

- `recordHealth` caps the saved figure at what the column holds, either way.
- The `clock_skew` exception keeps the true figure in its `details`.
- The sync spec says that the saved figure is capped.

**Not a `bigint` column:** the cap protects as well, with no migration in the first days of trading. Only the minutes on the *Counters* screen stop growing past 24.8 days; the clock still shows as wrong.

**Not included:** a document the database can't store, which also answers `500` (sync spec §6.2). It decides what happens to a refused bill, so it gets its own plan.

## Tests (first, failing)

`apps/api/src/push.int.test.ts`:

- A clock 26 days slow, a year slow and a year fast: the bill is accepted, the health is saved with the capped figure, and one `clock_skew` exception holds the true one.
- A counter already stuck: its stored bills come back as duplicates, and its audit events are saved.

## Release

`staging`, then the normal release. No counter update: a stuck counter recovers at its next try, at most 5 minutes later.
