import type { SqlDb } from './sql';

// A bill corrected in the back office (W2-50, D-159) is a new version replacing the old one, numbered -1, -2… The old
// version's status turns `replaced` on the server; the counter learns it from the pulled bills (`replaces_id`, local
// schema 20). Return (F3) and Find bill (Alt+P) open the current version of a bill asked for by an old number.

/** The id of the newest version of a pulled bill (itself when it wasn't corrected, or the counter doesn't know yet). */
export function currentVersionId(db: SqlDb, id: string): string {
  let current = id;
  // A chain is short (a few corrections at most); the bound only guards against a loop in bad data.
  for (let i = 0; i < 100; i += 1) {
    const next = db.selectValue('SELECT id FROM bills WHERE replaces_id = ? AND deleted_at IS NULL LIMIT 1', [
      current,
    ]);
    if (typeof next !== 'string') return current;
    current = next;
  }
  return current;
}

/** Was this bill replaced by a correction, as the counter last pulled it? */
export const isReplaced = (db: SqlDb, id: string): boolean =>
  db.selectValue("SELECT 1 FROM bills WHERE id = ? AND status = 'replaced' AND deleted_at IS NULL", [id]) !==
  undefined;
