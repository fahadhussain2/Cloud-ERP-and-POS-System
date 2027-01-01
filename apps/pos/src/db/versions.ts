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

/** Where a corrected bill is now, and when it was sold: the day and time of its first version the counter has. */
export interface Correction {
  current: string;
  day: string;
  at: string;
}

/**
 * Every corrected bill on the counter, by the id of each of its versions (W2-76, D-185). Corrections are few, so one
 * question for all of them beats one for each bill of a list.
 */
export function corrections(db: SqlDb): Map<string, Correction> {
  const previous = new Map<string, string>();
  const made = new Map<string, { day: string; at: string }>();
  const replaced = new Set<string>();
  for (const r of db.selectObjects(
    `SELECT v.id, v.business_date, v.created_at_device, v.replaces_id, o.business_date AS old_day,
       o.created_at_device AS old_at
     FROM bills v LEFT JOIN bills o ON o.id = v.replaces_id AND o.deleted_at IS NULL
     WHERE v.replaces_id IS NOT NULL AND v.deleted_at IS NULL`,
  )) {
    const id = String(r['id']);
    const old = String(r['replaces_id']);
    previous.set(id, old);
    replaced.add(old);
    made.set(id, { day: String(r['business_date']), at: String(r['created_at_device']) });
    if (typeof r['old_day'] === 'string') made.set(old, { day: r['old_day'], at: String(r['old_at']) });
  }
  const out = new Map<string, Correction>();
  for (const newest of previous.keys()) {
    if (replaced.has(newest)) continue;
    const versions = [newest];
    // As in `currentVersionId`, the bound only guards against a loop in bad data.
    for (let old = previous.get(newest); old !== undefined && versions.length < 100; old = previous.get(old))
      versions.push(old);
    const sold = made.get(versions.findLast((id) => made.has(id))!)!;
    for (const id of versions) out.set(id, { current: newest, ...sold });
  }
  return out;
}
