// Who a sale counts for in the sales reports (W2-71, D-180): the person who first held the bill, when it was held;
// else the one who made it. Nothing is stored on the sale: the held bill names the sale's number, and a corrected
// version (`C02-S000412-1`, D-159) counts as its first (`C02-S000412`). The printed bill and the cash desk name who
// finished it.

/** The first version's number of a sales document `d`: its own, but for the few that correct another. */
const firstNumber = (d: string) =>
  `CASE WHEN ${d}.replaces_id IS NULL THEN ${d}.number ELSE regexp_replace(${d}.number, '-[0-9]+$', '') END`;

/** A CTE with one person per held and billed number, so a join never doubles a bill's lines. */
export const HOLDERS = `holders AS (
    SELECT h.sale_number, (array_agg(h.held_by_user_id ORDER BY h.held_at, h.id))[1] AS user_id
    FROM erp.held_bills h WHERE h.sale_number IS NOT NULL AND h.deleted_at IS NULL GROUP BY h.sale_number
  )`;
/** Joins `HOLDERS` as `h` to a sales document `d`. */
export const holderJoin = (d: string, h: string) =>
  `LEFT JOIN holders ${h} ON ${h}.sale_number = ${firstNumber(d)}`;
/** Who document `d` counts for, once `holderJoin` is there. */
export const creditOf = (d: string, h: string) => `coalesce(${h}.user_id, ${d}.salesperson_user_id)`;

/** The same for a query that reads few documents, or has no CTE: by the index on the held bills' sale number. */
export const creditedUser = (d: string) => `coalesce((SELECT hb.held_by_user_id FROM erp.held_bills hb
    WHERE hb.sale_number = ${firstNumber(d)} AND hb.deleted_at IS NULL
    ORDER BY hb.held_at, hb.id LIMIT 1), ${d}.salesperson_user_id)`;

/** The held bill that became sales document `d`, for its page. */
export const heldBillOf = (d: string) => `SELECT hb.id, hb.held_by_user_id FROM erp.held_bills hb
    WHERE hb.sale_number = ${firstNumber(d)} AND hb.deleted_at IS NULL ORDER BY hb.held_at, hb.id LIMIT 1`;
