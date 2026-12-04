import { setupDatabase } from '../db/setup.cli.js';
import { TEST_DB } from './test-db.js';

// Base de tests desechable: se recrea y migra en cada corrida (local: docker compose; CI: servicio).
export default async function globalSetup(): Promise<void> {
  await setupDatabase({
    migrationUrl: TEST_DB.migrationUrl,
    appUrl: TEST_DB.appUrl,
    platformUrl: TEST_DB.platformUrl,
    recreate: true,
  });
}
