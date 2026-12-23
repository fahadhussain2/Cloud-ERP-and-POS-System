import type pg from 'pg';

// The safe below zero (W2-51, D-160): a back-office document paying out of the safe (CASH_SAFE) is asked about once
// when the safe's balance in the books, up to and including its date, is less than the amount. Never refused: the
// books can trail the real safe (a desk close not yet synced), so the person who counted it decides.

/** SQL: the safe's name, for money paid from or received into it in the back office (no bank account, D-160). */
export const SAFE_NAME = `(SELECT name FROM erp.accounts WHERE system_role = 'CASH_SAFE' ORDER BY code LIMIT 1)`;

/** The safe's balance in the books on `date` when paying `amount` out of it would take it below zero; else null. */
export async function safeShortBy(c: pg.ClientBase, amount: number, date: string): Promise<number | null> {
  const { rows } = await c.query<{ balance: string }>(
    `SELECT coalesce(sum(l.debit - l.credit), 0)::text AS balance
     FROM erp.journal_lines l JOIN erp.journal_entries e ON e.id = l.entry_id
     JOIN erp.accounts a ON a.id = l.account_id
     WHERE a.system_role = 'CASH_SAFE' AND e.entry_date <= $1`,
    [date],
  );
  const balance = Number(rows[0]!.balance);
  return balance - amount < 0 ? balance : null;
}
