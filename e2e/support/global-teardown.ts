import { dropDatabase } from './db.js';

/** Al terminar se borra la base E2E (E2E_KEEP_DB=1 la conserva para depurar). */
export default async function globalTeardown(): Promise<void> {
  if (process.env.E2E_KEEP_DB === '1') return;
  await dropDatabase().catch((error: unknown) => {
    console.warn(`could not drop the E2E database: ${error instanceof Error ? error.message : ''}`);
  });
}
