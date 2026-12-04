import pg from 'pg';

/** URLs de la base de tests: dueño (migraciones, ajustes directos) y rol de la app (RLS). */
export const TEST_DB = {
  migrationUrl:
    process.env.TEST_MIGRATION_DATABASE_URL ??
    'postgresql://hiremind:hiremind@localhost:5434/hiremind_test',
  appUrl:
    process.env.TEST_DATABASE_URL ??
    'postgresql://hiremind_app:hiremind_app@localhost:5434/hiremind_test',
  // F8: rol del panel de la plataforma (políticas explícitas, sin BYPASSRLS).
  platformUrl:
    process.env.TEST_PLATFORM_DATABASE_URL ??
    'postgresql://hiremind_platform:hiremind_platform@localhost:5434/hiremind_test',
};

/** Ejecuta fn con un cliente pg directo (sin Prisma) y lo cierra al terminar. */
export async function withPg<T>(url: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}
