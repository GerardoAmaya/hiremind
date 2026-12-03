import { randomUUID } from 'node:crypto';
import { SIGNED_URL_TTL_SECONDS } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { tinyPdf } from '../test/fake-ai.js';
import { testEnv } from '../test/test-app.js';
import { candidateCvKey, S3StorageService } from './storage.service.js';

/**
 * Contra un S3 real (SeaweedFS de docker compose o del CI). Se activa con TEST_S3_ENDPOINT,
 * p. ej. TEST_S3_ENDPOINT=http://localhost:9100 pnpm --filter @hiremind/api test
 */
const endpoint = process.env.TEST_S3_ENDPOINT;

describe.skipIf(endpoint === undefined)('S3StorageService (SeaweedFS integration)', () => {
  const storage = new S3StorageService(
    testEnv({
      S3_ENDPOINT: endpoint ?? 'http://localhost:9100',
      S3_BUCKET: 'hiremind-test',
      S3_FORCE_PATH_STYLE: true,
    }),
  );

  it('creates the bucket, stores, signs, reads and deletes a CV', async () => {
    await storage.ensureBucket();
    const key = candidateCvKey(randomUUID());
    const pdf = tinyPdf('integration');
    await storage.put({ key, body: pdf, contentType: 'application/pdf' });
    expect(Buffer.from(await storage.get(key)).equals(Buffer.from(pdf))).toBe(true);

    const url = await storage.signedGetUrl(key, SIGNED_URL_TTL_SECONDS);
    expect(url).toContain(`X-Amz-Expires=${String(SIGNED_URL_TTL_SECONDS)}`);
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await res.arrayBuffer()).equals(Buffer.from(pdf))).toBe(true);

    await storage.delete(key);
    await expect(storage.get(key)).rejects.toThrow();
  });
});
