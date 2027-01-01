import pg from 'pg';

// Bills of another day for the flows that need them: no flow can sell in the past, so they are written straight to the
// test's database, as the server has them after that day's sync (W2-76).

/** Yesterday on counter C77: bills of one to three lines, every third to a customer, and the last but one
 * corrected in the back office today. */
export async function sellYesterday(sold: number) {
  const url = new URL(process.env['DATABASE_URL'] ?? 'postgres://postgres:postgres@127.0.0.1:54329/postgres');
  url.pathname = '/erp_e2e';
  const c = new pg.Client({ connectionString: url.toString() });
  await c.connect();
  try {
    await c.query('BEGIN');
    // A real bill is the pattern: only what differs is changed.
    await c.query(
      `INSERT INTO erp.devices SELECT (jsonb_populate_record(d, jsonb_build_object(
         'id', erp.uuid_v7(), 'code', 'C77', 'name', 'Yesterday'))).* FROM erp.devices d WHERE d.code = 'C01'`,
    );
    await c.query(
      `CREATE TEMP TABLE made AS
       SELECT d.id AS pattern, v.id AS device, n, erp.uuid_v7() AS id,
         ((now() AT TIME ZONE t.timezone) - make_interval(hours => t.day_cutoff_hour))::date - 1 AS day,
         (((now() AT TIME ZONE t.timezone) - make_interval(hours => t.day_cutoff_hour))::date - 1 + time '10:00'
           + make_interval(mins => n * 4)) AT TIME ZONE t.timezone AS at,
         CASE WHEN n % 3 = 0 THEN (SELECT party_id FROM erp.customer_accounts a WHERE a.tenant_id = d.tenant_id
           ORDER BY party_id LIMIT 1) END AS customer
       FROM (SELECT * FROM erp.sales_documents WHERE kind = 'sale' AND status = 'finalized' ORDER BY received_at LIMIT 1) d
       JOIN erp.tenants t ON t.id = d.tenant_id JOIN erp.devices v ON v.tenant_id = d.tenant_id AND v.code = 'C77'
       CROSS JOIN generate_series(1, ${sold}) n`,
    );
    await c.query(
      `INSERT INTO erp.sales_documents
       SELECT (jsonb_populate_record(d, jsonb_build_object('id', m.id, 'device_id', m.device, 'seq', m.n,
         'number', 'C77-S' || lpad(m.n::text, 6, '0'), 'business_date', m.day, 'created_at_device', m.at,
         'customer_party_id', m.customer, 'walkin_phone', CASE WHEN m.n % 10 = 1 THEN '03219876543' END,
         'total', 10000 * (1 + m.n * 37 % 131), 'handover_status', 'received'))).*
       FROM made m JOIN erp.sales_documents d ON d.id = m.pattern`,
    );
    await c.query(
      `INSERT INTO erp.sales_lines
       SELECT (jsonb_populate_record(l, jsonb_build_object('id', erp.uuid_v7(), 'document_id', m.id, 'line_no', k))).*
       FROM made m CROSS JOIN LATERAL generate_series(1, 1 + m.n % 3) k
       JOIN erp.sales_lines l ON l.id = (SELECT x.id FROM erp.sales_lines x WHERE x.document_id = m.pattern
         ORDER BY x.line_no LIMIT 1)`,
    );
    await c.query(
      `INSERT INTO erp.sales_payments
       SELECT (jsonb_populate_record(p, jsonb_build_object('id', erp.uuid_v7(), 'document_id', m.id, 'line_no', 1,
         'amount', 10000 * (1 + m.n * 37 % 131)))).*
       FROM made m
       JOIN erp.sales_payments p ON p.id = (SELECT x.id FROM erp.sales_payments x WHERE x.document_id = m.pattern
         ORDER BY x.line_no LIMIT 1)`,
    );
    // The last but one was corrected today: its new version has today's date, and the list shows it yesterday.
    const [corrected] = (
      await c.query<{ id: string }>(
        `UPDATE erp.sales_documents SET status = 'replaced' WHERE id = (SELECT id FROM made WHERE n = $1)
         RETURNING id`,
        [sold - 1],
      )
    ).rows;
    const [now] = (
      await c.query<{ id: string }>(
        `INSERT INTO erp.sales_documents
       SELECT (jsonb_populate_record(d, jsonb_build_object('id', erp.uuid_v7(), 'number', d.number || '-1',
         'status', 'finalized', 'business_date', d.business_date + 1, 'created_at_device', now(),
         'replaces_id', d.id, 'version', 1, 'origin', 'backoffice', 'correct_reason', 'wrong_price',
         'corrected_by_user_id', d.salesperson_user_id, 'seq', NULL, 'payload_hash', NULL, 'signature', NULL))).*
       FROM erp.sales_documents d WHERE d.id = $1 RETURNING id`,
        [corrected!.id],
      )
    ).rows;
    for (const table of ['sales_lines', 'sales_payments'])
      await c.query(
        `INSERT INTO erp.${table}
         SELECT (jsonb_populate_record(x, jsonb_build_object('id', erp.uuid_v7(), 'document_id', $2::uuid))).*
         FROM erp.${table} x WHERE x.document_id = $1`,
        [corrected!.id, now!.id],
      );
    await c.query('COMMIT');
  } finally {
    await c.end();
  }
}
