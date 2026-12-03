import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'prisma/config';

// El CLI de Prisma (migrate) se conecta como DUEÑO del esquema; la app usa un rol sin privilegios (RLS).
const envFile = resolve(import.meta.dirname, '../../.env');
if (process.env.NODE_ENV !== 'production' && existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // `generate` no necesita conexión; migrate sí, y usa la URL del dueño.
  datasource: { url: process.env.MIGRATION_DATABASE_URL ?? '' },
});
