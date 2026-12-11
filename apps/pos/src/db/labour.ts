import type { SqlDb } from './sql';

// Labour Charges on the counter (W2-39 part B, D-149): the shop's fitters as pulled, for the `Alt+B` dropdown, the
// bill line and the printed bill. Runs in the database worker. Never a fitter's phones or notes (not pulled).

export interface CounterFitter {
  id: string;
  code: string;
  name: string;
  /** An inactive fitter isn't offered on new bills; his name still shows on a bill that has him. */
  active: boolean;
}

/** Every fitter this counter has pulled, by code. */
export const listFitters = (db: SqlDb): CounterFitter[] =>
  db
    .selectObjects('SELECT id, code, name, status FROM fitters WHERE deleted_at IS NULL ORDER BY code')
    .map((r) => ({
      id: String(r['id']),
      code: String(r['code']),
      name: String(r['name']),
      active: r['status'] === 'active',
    }));
