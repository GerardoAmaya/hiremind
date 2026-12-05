import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, registerOrg, type TestApp } from '../test/test-app.js';
import { TEST_DB, withPg } from '../test/test-db.js';

/**
 * Segunda capa: aunque la app tuviera un bug (o alguien consultara sin Prisma), PostgreSQL no
 * devuelve ni acepta filas de otra empresa. Todo aquí va por SQL directo con el rol de la app.
 */
describe('row level security', () => {
  let t: TestApp;
  let orgA: string;
  let orgB: string;
  let userA: string;

  beforeAll(async () => {
    t = await createTestApp();
    const a = await registerOrg(t.baseUrl, 'RLS A');
    const b = await registerOrg(t.baseUrl, 'RLS B');
    orgA = a.session.organization.id;
    orgB = b.session.organization.id;
    userA = a.session.user.id;
  });

  afterAll(async () => {
    await t.close();
  });

  it('the app role is not superuser, cannot bypass RLS and owns no tables', async () => {
    await withPg(TEST_DB.appUrl, async (pg) => {
      const { rows } = await pg.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
        'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
      );
      expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
      const owned = await pg.query(
        "SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tableowner = current_user",
      );
      expect(owned.rowCount).toBe(0);
    });
  });

  it('every application table has RLS enabled and forced', async () => {
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ relname: string; enabled: boolean; forced: boolean }>(
        `SELECT c.relname, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations'`,
      );
      expect(rows.length).toBeGreaterThanOrEqual(6);
      for (const row of rows) {
        expect({ table: row.relname, enabled: row.enabled, forced: row.forced }).toEqual({
          table: row.relname,
          enabled: true,
          forced: true,
        });
      }
    });
  });

  it('returns nothing without an org in the session settings', async () => {
    await withPg(TEST_DB.appUrl, async (pg) => {
      for (const table of [
        'Organization',
        'User',
        'Membership',
        'RefreshToken',
        'Invitation',
        'AuditLog',
        'OAuthIdentity',
      ]) {
        const { rows } = await pg.query<{ n: string }>(`SELECT count(*) AS n FROM "${table}"`);
        expect({ table, n: rows[0]?.n }).toEqual({ table, n: '0' });
      }
    });
    // Los datos existen: el dueño (superusuario en local/CI) sí los ve.
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ n: string }>('SELECT count(*) AS n FROM "Membership"');
      expect(Number(rows[0]?.n)).toBeGreaterThanOrEqual(2);
    });
  });

  it('with org A set, only org A rows are visible', async () => {
    await withPg(TEST_DB.appUrl, async (pg) => {
      await pg.query('BEGIN');
      await pg.query("SELECT set_config('app.current_org', $1, true)", [orgA]);
      const orgs = await pg.query<{ id: string }>('SELECT id FROM "Organization"');
      expect(orgs.rows.map((r) => r.id)).toEqual([orgA]);
      const members = await pg.query<{ organizationId: string }>(
        'SELECT "organizationId" FROM "Membership"',
      );
      expect(new Set(members.rows.map((r) => r.organizationId))).toEqual(new Set([orgA]));
      const explicitB = await pg.query('SELECT 1 FROM "Membership" WHERE "organizationId" = $1', [
        orgB,
      ]);
      expect(explicitB.rowCount).toBe(0);
      await pg.query('ROLLBACK');
    });
  });

  it('blocks writes into another org and moving rows across orgs', async () => {
    await withPg(TEST_DB.appUrl, async (pg) => {
      await pg.query('BEGIN');
      await pg.query("SELECT set_config('app.current_org', $1, true)", [orgA]);
      await expect(
        pg.query(
          `INSERT INTO "AuditLog" (id, "organizationId", action) VALUES (gen_random_uuid(), $1, 'evil')`,
          [orgB],
        ),
      ).rejects.toThrow(/row-level security/);
      await pg.query('ROLLBACK');

      await pg.query('BEGIN');
      await pg.query("SELECT set_config('app.current_org', $1, true)", [orgA]);
      await expect(
        pg.query('UPDATE "Membership" SET "organizationId" = $1 WHERE "userId" = $2', [
          orgB,
          userA,
        ]),
      ).rejects.toThrow(/row-level security/);
      await pg.query('ROLLBACK');

      // Sin contexto, un UPDATE/DELETE masivo no toca nada.
      const updated = await pg.query(`UPDATE "Organization" SET name = 'pwned'`);
      expect(updated.rowCount).toBe(0);
      const deleted = await pg.query('DELETE FROM "Membership"');
      expect(deleted.rowCount).toBe(0);
    });
  });

  it('careers brand columns (phase B) follow the CareersProfile isolation policy', async () => {
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      await pg.query(
        `INSERT INTO "CareersProfile" ("organizationId", "brandColor", "careersTagline", "updatedAt")
         VALUES ($1, '#0057ff', 'B tagline', now())
         ON CONFLICT ("organizationId") DO UPDATE SET "brandColor" = '#0057ff', "careersTagline" = 'B tagline'`,
        [orgB],
      );
    });
    await withPg(TEST_DB.appUrl, async (pg) => {
      await pg.query('BEGIN');
      await pg.query("SELECT set_config('app.current_org', $1, true)", [orgA]);
      const visible = await pg.query(
        'SELECT "brandColor" FROM "CareersProfile" WHERE "organizationId" = $1',
        [orgB],
      );
      expect(visible.rowCount).toBe(0);
      const updated = await pg.query(
        `UPDATE "CareersProfile" SET "brandColor" = '#ff0000', "careersTagline" = 'pwned'
         WHERE "organizationId" = $1`,
        [orgB],
      );
      expect(updated.rowCount).toBe(0);
      await expect(
        pg.query(
          `INSERT INTO "CareersProfile" ("organizationId", "brandColor", "updatedAt") VALUES ($1, '#ff0000', now())`,
          [orgB],
        ),
      ).rejects.toThrow(/row-level security|duplicate key/);
      await pg.query('ROLLBACK');
    });
    await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ brandColor: string; careersTagline: string }>(
        'SELECT "brandColor", "careersTagline" FROM "CareersProfile" WHERE "organizationId" = $1',
        [orgB],
      );
      expect(rows[0]).toEqual({ brandColor: '#0057ff', careersTagline: 'B tagline' });
    });
  });

  it('the audit log is append-only for the app role', async () => {
    await withPg(TEST_DB.appUrl, async (pg) => {
      await pg.query('BEGIN');
      await pg.query("SELECT set_config('app.current_org', $1, true)", [orgA]);
      await expect(pg.query('DELETE FROM "AuditLog"')).rejects.toThrow(/permission denied/);
      await pg.query('ROLLBACK');
    });
  });

  it('the context does not leak past the transaction', async () => {
    await withPg(TEST_DB.appUrl, async (pg) => {
      await pg.query('BEGIN');
      await pg.query("SELECT set_config('app.current_org', $1, true)", [orgA]);
      await pg.query('COMMIT');
      const { rows } = await pg.query<{ n: string }>('SELECT count(*) AS n FROM "Organization"');
      expect(rows[0]?.n).toBe('0');
    });
  });

  it('oauth identities: only the own user or the exact subject lookup; no reassignment', async () => {
    const userB = await withPg(TEST_DB.migrationUrl, async (pg) => {
      const { rows } = await pg.query<{ userId: string }>(
        'SELECT "userId" FROM "Membership" WHERE "organizationId" = $1',
        [orgB],
      );
      const id = rows[0]?.userId ?? '';
      await pg.query(
        `INSERT INTO "OAuthIdentity" (id, provider, subject, "userId", email)
         VALUES (gen_random_uuid(), 'GOOGLE', 'rls-sub-b', $1, 'b@example.test')`,
        [id],
      );
      return id;
    });
    await withPg(TEST_DB.appUrl, async (pg) => {
      await pg.query('BEGIN');
      await pg.query("SELECT set_config('app.current_user', $1, true)", [userA]);
      const visible = await pg.query('SELECT 1 FROM "OAuthIdentity" WHERE "userId" = $1', [userB]);
      expect(visible.rowCount).toBe(0);
      // Nadie puede vincular su Google a la cuenta de otra persona.
      await expect(
        pg.query(
          `INSERT INTO "OAuthIdentity" (id, provider, subject, "userId", email)
           VALUES (gen_random_uuid(), 'GOOGLE', 'rls-evil', $1, 'x@example.test')`,
          [userB],
        ),
      ).rejects.toThrow(/row-level security/);
      await pg.query('ROLLBACK');

      await pg.query('BEGIN');
      await pg.query("SELECT set_config('app.lookup_subject', 'rls-sub-b', true)");
      const lookup = await pg.query<{ userId: string }>('SELECT "userId" FROM "OAuthIdentity"');
      expect(lookup.rows).toEqual([{ userId: userB }]);
      await expect(pg.query('UPDATE "OAuthIdentity" SET "userId" = $1', [userA])).rejects.toThrow(
        /permission denied/,
      );
      await pg.query('ROLLBACK');
    });
  });
});
