import { describe, expect, it } from 'vitest';
import { api } from './support/api.js';

// Example test. Name yours after the story and criterion they cover, e.g.
// "[HU-1][AC-2] rejects a coupon above 90% with 400", so each one maps to the specification.
describe('GET /health', () => {
  it('answers 200 with status ok', async () => {
    const res = await api('GET', '/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
