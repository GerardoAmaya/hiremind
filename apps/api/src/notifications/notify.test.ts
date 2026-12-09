import { describe, expect, it, vi } from 'vitest';
import type { Tx } from '../db/db.service.js';
import { notify } from './notify.js';

const ORG = '00000000-0000-4000-8000-000000000001';
const ENTITY = '00000000-0000-4000-8000-000000000002';

function fakeTx(options: { members: string[]; failInsert?: boolean }) {
  const sql: string[] = [];
  const createMany = vi.fn(() =>
    options.failInsert ? Promise.reject(new Error('db down')) : Promise.resolve({ count: 1 }),
  );
  const tx = {
    $executeRaw: (strings: TemplateStringsArray) => {
      sql.push(strings.join(''));
      return Promise.resolve(0);
    },
    membership: { findMany: () => Promise.resolve(options.members.map((userId) => ({ userId }))) },
    notification: { createMany },
  } as unknown as Tx;
  return { tx, sql, createMany };
}

const base = {
  organizationId: ORG,
  type: 'REPORT_READY',
  entityType: 'INTERVIEW',
  entityId: ENTITY,
} as const;

describe('notify', () => {
  it('writes one row per member except the actor, with only whitelisted params', async () => {
    const { tx, createMany } = fakeTx({ members: ['u1', 'u2', 'u3'] });
    await notify(tx, {
      ...base,
      actorId: 'u2',
      params: { candidateName: 'x'.repeat(500), jobTitle: 'Backend' },
    });
    const args = createMany.mock.calls[0] as unknown as [
      { data: { userId: string; params: { candidateName: string } }[] },
    ];
    expect(args[0].data.map((r) => r.userId)).toEqual(['u1', 'u3']);
    expect(args[0].data[0]?.params.candidateName).toHaveLength(200);
  });

  it('rolls back to the savepoint and does not throw when the insert fails', async () => {
    const { tx, sql } = fakeTx({ members: ['u1'], failInsert: true });
    await expect(notify(tx, base)).resolves.toBeUndefined();
    expect(sql).toEqual(['SAVEPOINT hm_notify', 'ROLLBACK TO SAVEPOINT hm_notify']);
  });

  it('writes nothing when the actor is the only member', async () => {
    const { tx, createMany } = fakeTx({ members: ['u1'] });
    await notify(tx, { ...base, actorId: 'u1' });
    expect(createMany).not.toHaveBeenCalled();
  });
});
