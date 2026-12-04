#!/usr/bin/env node
/**
 * Recrea la base del stack E2E antes de arrancar la API (lo llama el webServer de Playwright).
 * Lee MIGRATION_DATABASE_URL, DATABASE_URL y PLATFORM_DATABASE_URL del entorno; el nombre de la
 * base debe terminar en `_test` para no borrar nunca una base de desarrollo por error.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';

const migrationUrl = process.env.MIGRATION_DATABASE_URL;
if (!migrationUrl || !process.env.DATABASE_URL) {
  throw new Error('MIGRATION_DATABASE_URL and DATABASE_URL are required');
}
const dbName = new URL(migrationUrl).pathname.slice(1);
if (!/^[a-z0-9_]+_test$/.test(dbName)) throw new Error('The E2E database name must end in _test');

const admin = new URL(migrationUrl);
admin.pathname = '/postgres';
const client = new pg.Client({ connectionString: admin.toString() });
await client.connect();
try {
  // DROP/CREATE no aceptan parámetros: el nombre se cita con format(%I) dentro de PostgreSQL.
  for (const template of ['DROP DATABASE IF EXISTS %I WITH (FORCE)', 'CREATE DATABASE %I']) {
    const { rows } = await client.query('SELECT format($1::text, $2::text) AS sql', [
      template,
      dbName,
    ]);
    await client.query(rows[0].sql);
  }
} finally {
  await client.end();
}

// Migraciones + login de los roles hiremind_app y hiremind_platform (el script oficial).
execFileSync(process.execPath, ['src/db/setup.cli.ts'], {
  cwd: resolve(import.meta.dirname, '../../apps/api'),
  env: process.env,
  stdio: ['ignore', 'inherit', 'inherit'],
});
