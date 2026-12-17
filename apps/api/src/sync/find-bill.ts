import type { CounterBillView } from '@erp/contracts';
import { withTenant } from '@erp/db';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import type pg from 'pg';

import { billOf } from '../reports/bill';

// Find bill's device read (W2-49 plan part A, D-158; sync spec §6.3): a counter reads a whole bill of its own branch
// by number, whichever counter made it, to show it and print a marked copy. The answer is Bill details' (D-150) for
// someone without cost.view: never cost, profit or margin, nor the trace link. `copies` counts the bill's
// `bill.reprinted` events from every counter (sync spec §6.2). Another branch's bill, another shop's (RLS, rule 5) or
// an unknown number is 404; only a device's token is let in.

interface Deps {
  pool: pg.Pool;
  requireDevice: preHandlerAsyncHookHandler;
}

export function registerFindBill(scope: FastifyInstance, { pool, requireDevice }: Deps) {
  scope.get<{ Params: { number: string } }>(
    '/sync/bills/:number',
    { preHandler: requireDevice },
    async (req, reply) => {
      const device = req.device!;
      const number = req.params.number.trim();
      if (number === '' || number.length > 40) return reply.code(404).send({ error: 'not_found' });
      const view = await withTenant(
        pool,
        { tenantId: device.tenantId, requestId: req.id },
        async (_db, c): Promise<CounterBillView | null> => {
          const bill = await billOf(c, number, false, false, device.branchId);
          if (bill === null) return null;
          const { rows } = await c.query<{ copies: string }>(
            `SELECT count(*) AS copies FROM erp.audit_log
             WHERE entity = 'sales_documents' AND entity_id = $1 AND action = 'bill.reprinted'`,
            [bill.bill.id],
          );
          return { ...bill, copies: Number(rows[0]!.copies) };
        },
      );
      return view ?? reply.code(404).send({ error: 'not_found' });
    },
  );
}
