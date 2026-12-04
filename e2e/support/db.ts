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

/**
 * Clona la entrevista de ejemplo (candidato, entrevista e informe READY) con otro nombre y otro
 * puntaje, en la misma empresa y vacante: así la comparación tiene varios informes sin correr
 * entrevistas completas. Solo SQL parametrizado; los ids salen de gen_random_uuid().
 */
export async function cloneReportedInterview(
  interviewId: string,
  candidateName: string,
  score: number,
): Promise<string> {
  const client = new pg.Client({ connectionString: URLS.migrationDb });
  await client.connect();
  try {
    const { rows } = await client.query<{ id: string }>(
      `WITH src AS (SELECT * FROM "Interview" WHERE id = $1),
       cand AS (
         INSERT INTO "Candidate"
         SELECT (jsonb_populate_record(NULL::"Candidate", to_jsonb(c) || jsonb_build_object(
           'id', gen_random_uuid(), 'name', $2::text,
           'email', md5(random()::text) || '@clone.example.test'))).*
         FROM "Candidate" c JOIN src ON c.id = src."candidateId"
         RETURNING id
       ),
       itv AS (
         INSERT INTO "Interview"
         SELECT (jsonb_populate_record(NULL::"Interview", to_jsonb(src) || jsonb_build_object(
           'id', gen_random_uuid(), 'candidateId', (SELECT id FROM cand),
           'magicLinkHash', md5(random()::text) || md5(random()::text)))).*
         FROM src
         RETURNING id
       )
       INSERT INTO "Report"
       SELECT (jsonb_populate_record(NULL::"Report", to_jsonb(r) || jsonb_build_object(
         'id', gen_random_uuid(), 'interviewId', (SELECT id FROM itv), 'score', $3::float8))).*
       FROM "Report" r WHERE r."interviewId" = $1
       RETURNING "interviewId" AS id`,
      [interviewId, candidateName, score],
    );
    const id = rows[0]?.id;
    if (id === undefined) throw new Error('clone failed');
    return id;
  } finally {
    await client.end();
  }
}
