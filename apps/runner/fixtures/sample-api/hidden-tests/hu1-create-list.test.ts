import { describe, expect, it } from 'vitest';

// El runner siempre la define; sin host de respaldo (los tests ocultos no fijan URLs).
const BASE = process.env.CHALLENGE_BASE_URL;

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

describe('HU-1 · Create and list tasks', () => {
  it('[HU-1][AC-1] POST /tasks creates a pending task and returns 201 with it', async () => {
    const res = await api('POST', '/tasks', { title: 'Write the onboarding guide' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ title: 'Write the onboarding guide', done: false });
    expect(typeof res.body.id).toBe('string');
    expect(res.body.id.length).toBeGreaterThan(0);
    expect(Number.isNaN(Date.parse(res.body.createdAt))).toBe(false);
  });

  it('[HU-1][AC-2] GET /tasks lists the tasks that were created', async () => {
    const created = await api('POST', '/tasks', { title: 'Review pull request #42' });
    expect(created.status).toBe(201);
    const res = await api('GET', '/tasks');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toContainEqual(created.body);
  });

  it('[HU-1][AC-3] POST /tasks with a missing or blank title returns 400 validation_failed', async () => {
    for (const body of [{}, { title: '   ' }, { title: 42 }]) {
      const res = await api('POST', '/tasks', body);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: 'validation_failed' });
    }
  });
});
