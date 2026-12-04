/**
 * Prepara una base local o de CI: aplica migraciones como dueño y habilita el login del rol
 * `hiremind_app` con la contraseña de DATABASE_URL. Nunca corre en producción (allí el login
 * del rol se configura a mano con un secreto).
 *
 * Archivo autocontenido (sin imports relativos) para poder ejecutarlo con `node` directamente.
 * Uso: node src/db/setup.cli.ts
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

export const APP_ROLE = 'hiremind_app';
/** F8: rol del panel de la plataforma (políticas explícitas, sin BYPASSRLS). */
export const PLATFORM_ROLE = 'hiremind_platform';
const API_ROOT = resolve(import.meta.dirname, '../..');
const SAFE_IDENTIFIER = /^[a-z0-9_]+$/;

export interface DatabaseSetupOptions {
  /** URL del dueño del esquema (migraciones). */
  migrationUrl: string;
  /** URL con la que se conecta la app (rol hiremind_app). */
  appUrl: string;
  /** F8 (opcional): URL del panel de la plataforma (rol hiremind_platform). */
  platformUrl?: string | undefined;
  /** Borra y recrea la base. Solo se permite si su nombre termina en `_test`. */
  recreate?: boolean;
}

async function withClient<T>(url: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/*
 * Las sentencias de utilidad (CREATE DATABASE, ALTER ROLE) no aceptan parámetros. En lugar de
 * concatenar, PostgreSQL arma la sentencia con format(%I/%L), que cita identificadores y literales.
 */
async function runFormatted(client: pg.Client, template: string, values: string[]): Promise<void> {
  const placeholders = values.map((_, i) => `$${String(i + 1)}::text`).join(', ');
  const { rows } = await client.query<{ sql: string }>(
    `SELECT format($${String(values.length + 1)}::text, ${placeholders}) AS sql`,
    [...values, template],
  );
  const sql = rows[0]?.sql;
  if (sql === undefined) throw new Error('format() returned no statement');
  await client.query(sql);
}

export async function setupDatabase(options: DatabaseSetupOptions): Promise<void> {
  const migration = new URL(options.migrationUrl);
  const app = new URL(options.appUrl);
  const dbName = migration.pathname.slice(1);
  if (!SAFE_IDENTIFIER.test(dbName)) throw new Error('Unexpected database name');
  if (decodeURIComponent(app.username) !== APP_ROLE) {
    throw new Error(`DATABASE_URL must connect as ${APP_ROLE}`);
  }
  const platform = options.platformUrl === undefined ? undefined : new URL(options.platformUrl);
  if (platform !== undefined && decodeURIComponent(platform.username) !== PLATFORM_ROLE) {
    throw new Error(`PLATFORM_DATABASE_URL must connect as ${PLATFORM_ROLE}`);
  }

  if (options.recreate === true) {
    if (!dbName.endsWith('_test')) throw new Error('Refusing to recreate a non-test database');
    const admin = new URL(options.migrationUrl);
    admin.pathname = '/postgres';
    await withClient(admin.toString(), async (client) => {
      await runFormatted(client, 'DROP DATABASE IF EXISTS %I WITH (FORCE)', [dbName]);
      await runFormatted(client, 'CREATE DATABASE %I', [dbName]);
    });
  }

  const prismaBin = resolve(API_ROOT, 'node_modules/.bin/prisma');
  execFileSync(prismaBin, ['migrate', 'deploy'], {
    cwd: API_ROOT,
    env: { ...process.env, MIGRATION_DATABASE_URL: options.migrationUrl },
    stdio: ['ignore', 'ignore', 'inherit'],
  });

  await withClient(options.migrationUrl, async (client) => {
    await runFormatted(client, 'ALTER ROLE %I WITH LOGIN PASSWORD %L', [
      APP_ROLE,
      decodeURIComponent(app.password),
    ]);
    if (platform !== undefined) {
      await runFormatted(client, 'ALTER ROLE %I WITH LOGIN PASSWORD %L', [
        PLATFORM_ROLE,
        decodeURIComponent(platform.password),
      ]);
    }
  });
}

async function main(): Promise<void> {
  const envFile = resolve(API_ROOT, '../../.env');
  if (process.env.NODE_ENV !== 'production' && existsSync(envFile)) process.loadEnvFile(envFile);
  if (process.env.NODE_ENV === 'production') {
    throw new Error('db:setup is for local and CI databases only');
  }
  const migrationUrl = process.env.MIGRATION_DATABASE_URL;
  const appUrl = process.env.DATABASE_URL;
  if (migrationUrl === undefined || appUrl === undefined) {
    throw new Error('MIGRATION_DATABASE_URL and DATABASE_URL are required');
  }
  const platformUrl = process.env.PLATFORM_DATABASE_URL || undefined;
  await setupDatabase({ migrationUrl, appUrl, platformUrl });
  console.warn(
    platformUrl === undefined
      ? 'database ready: migrations applied and app role enabled'
      : 'database ready: migrations applied, app and platform roles enabled',
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'db setup failed');
    process.exit(1);
  });
}
