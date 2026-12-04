/**
 * Asigna o quita `User.isPlatformAdmin` (F8). Es la ÚNICA forma de hacerlo: ningún endpoint escribe
 * la bandera. Corre con la URL del dueño del esquema (MIGRATION_DATABASE_URL), que también pasa por
 * RLS (FORCE): fija `app.lookup_email` para encontrar la fila y `app.current_user` para poder
 * actualizarla, igual que la app. Queda registrado en la salida estándar sin datos de más.
 *
 * Archivo autocontenido (sin imports relativos) para ejecutarlo con `node` directamente.
 * Uso: pnpm --filter @hiremind/api admin:grant <email>
 *      pnpm --filter @hiremind/api admin:revoke <email>
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

const EMAIL = /^[^@\s]{1,64}@[^@\s]{1,255}$/;

export type AdminFlagOutcome = 'updated' | 'unchanged' | 'not_found' | 'suspended';

/** Cambia la bandera de un usuario. Devuelve qué pasó (para la salida y los tests). */
export async function setPlatformAdmin(
  ownerUrl: string,
  email: string,
  value: boolean,
): Promise<AdminFlagOutcome> {
  const normalized = email.trim().toLowerCase();
  if (!EMAIL.test(normalized)) throw new Error('Invalid email');
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.lookup_email', $1, true)`, [normalized]);
    const found = await client.query<{
      id: string;
      isPlatformAdmin: boolean;
      suspended: boolean;
    }>(
      `SELECT "id"::text AS "id", "isPlatformAdmin", "suspendedAt" IS NOT NULL AS "suspended"
       FROM "User" WHERE "email" = $1`,
      [normalized],
    );
    const user = found.rows[0];
    if (user === undefined) {
      await client.query('ROLLBACK');
      return 'not_found';
    }
    // F8 · Personas: una cuenta suspendida no se vuelve admin (quedaría sin poder reactivarse
    // desde el panel, que no toca a otros admins). Primero se reactiva.
    if (value && user.suspended) {
      await client.query('ROLLBACK');
      return 'suspended';
    }
    if (user.isPlatformAdmin === value) {
      await client.query('ROLLBACK');
      return 'unchanged';
    }
    await client.query(`SELECT set_config('app.current_user', $1, true)`, [user.id]);
    await client.query(
      `UPDATE "User" SET "isPlatformAdmin" = $1, "updatedAt" = now() WHERE "id" = $2::uuid`,
      [value, user.id],
    );
    await client.query('COMMIT');
    return 'updated';
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  const envFile = resolve(import.meta.dirname, '../../../../.env');
  if (process.env.NODE_ENV !== 'production' && existsSync(envFile)) process.loadEnvFile(envFile);
  const [mode, email] = process.argv.slice(2);
  if ((mode !== 'grant' && mode !== 'revoke') || email === undefined) {
    throw new Error('Usage: admin-grant.cli.ts <grant|revoke> <email>');
  }
  const ownerUrl = process.env.MIGRATION_DATABASE_URL;
  if (ownerUrl === undefined || ownerUrl === '')
    throw new Error('MIGRATION_DATABASE_URL is required');
  const outcome = await setPlatformAdmin(ownerUrl, email, mode === 'grant');
  // Sin el correo en la salida (puede quedar en logs de CI): solo el resultado.
  console.warn(`admin:${mode}: ${outcome}`);
  if (outcome === 'not_found' || outcome === 'suspended') process.exitCode = 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(
      `admin-grant failed: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
    process.exit(1);
  });
}
