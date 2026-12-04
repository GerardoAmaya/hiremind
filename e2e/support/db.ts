import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { DB_NAME, REPO_ROOT, URLS } from './env.js';

/** Borra la base E2E al terminar (salvo E2E_KEEP_DB=1, para depurar). */
export async function dropDatabase(): Promise<void> {
  if (!/^[a-z0-9_]+_test$/.test(DB_NAME)) return;
  const url = new URL(URLS.migrationDb);
  url.pathname = '/postgres';
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    const { rows } = await client.query<{ sql: string }>(
      'SELECT format($1::text, $2::text) AS sql',
      ['DROP DATABASE IF EXISTS %I WITH (FORCE)', DB_NAME],
    );
    if (rows[0] !== undefined) await client.query(rows[0].sql);
  } finally {
    await client.end();
  }
}

/**
 * Concede isPlatformAdmin con el CLI oficial (la única vía: ningún endpoint lo escribe). Devuelve
 * la salida del CLI (stdout y stderr): `admin:grant: updated` si cambió la bandera.
 */
export function grantPlatformAdmin(email: string): string {
  const result = spawnSync(process.execPath, ['src/platform/admin-grant.cli.ts', 'grant', email], {
    cwd: resolve(REPO_ROOT, 'apps/api'),
    env: { ...process.env, NODE_ENV: 'development', MIGRATION_DATABASE_URL: URLS.migrationDb },
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`admin:grant failed: ${result.stderr}`);
  return `${result.stdout}${result.stderr}`;
}
