import { describe, expect, it } from 'vitest';
import { createPrismaClient } from './db.service.js';
import { serializeQueries } from './serialized-adapter.js';
import { tenantStorage } from './tenant-context.js';
import { TEST_DB } from '../test/test-db.js';

type Query = Parameters<Parameters<typeof serializeQueries>[0]['queryRaw']>[0];
const query = (sql: string): Query => ({ sql, args: [], argTypes: [] });

/** Transacción falsa que mide cuántas consultas corren a la vez. */
function fakeTx() {
  const state = { running: 0, maxRunning: 0, order: [] as string[] };
  const run = async (q: Query) => {
    state.running += 1;
    state.maxRunning = Math.max(state.maxRunning, state.running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    state.order.push(q.sql);
    state.running -= 1;
    if (q.sql === 'FAIL') throw new Error('boom');
  };
  const tx = {
    queryRaw: async (q: Query) => {
      await run(q);
      return { columnNames: [], columnTypes: [], rows: [] };
    },
    executeRaw: async (q: Query) => {
      await run(q);
      return 0;
    },
  };
  return { tx, state };
}

describe('serializeQueries', () => {
  it('runs concurrent queries of one transaction one at a time, in call order', async () => {
    const { tx, state } = fakeTx();
    serializeQueries(tx);
    await Promise.all([
      tx.queryRaw(query('A')),
      tx.executeRaw(query('B')),
      tx.queryRaw(query('C')),
    ]);
    expect(state.maxRunning).toBe(1);
    expect(state.order).toEqual(['A', 'B', 'C']);
  });

  it('a failed query does not block the next ones', async () => {
    const { tx, state } = fakeTx();
    serializeQueries(tx);
    const results = await Promise.allSettled([tx.queryRaw(query('FAIL')), tx.queryRaw(query('D'))]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled']);
    expect(state.order).toEqual(['FAIL', 'D']);
  });

  it('Prisma relation fan-out inside a transaction no longer overlaps queries on pg', async () => {
    const client = createPrismaClient(TEST_DB.appUrl);
    const warnings: string[] = [];
    const onWarning = (w: Error) => warnings.push(w.message);
    process.on('warning', onWarning);
    try {
      await tenantStorage.run({ crossTenant: true }, () =>
        client.$transaction(async (tx) => {
          // Personas globales (visibles sin empresa) con tres relaciones hermanas: el intérprete
          // de Prisma las resuelve con Promise.all sobre la misma conexión (pg avisa desde la
          // tercera consulta en vuelo).
          const personas = await tx.persona.findMany({
            select: {
              id: true,
              organization: { select: { id: true } },
              behavioralJobs: { select: { id: true } },
              defenseJobs: { select: { id: true } },
            },
          });
          expect(personas.length).toBeGreaterThan(0);
          await Promise.all([tx.job.count(), tx.candidate.count(), tx.interview.count()]);
        }),
      );
      await new Promise((resolve) => setImmediate(resolve));
      expect(warnings.filter((m) => m.includes('already executing a query'))).toEqual([]);
    } finally {
      process.off('warning', onWarning);
      await client.$disconnect();
    }
  });
});
