import { describe, expect, it } from 'vitest';

// El runner siempre la define; sin host de respaldo (los tests ocultos no fijan URLs).
const BASE = process.env.CHALLENGE_BASE_URL;

interface Task {
  id: string;
  title: string;
  done: boolean;
}

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

async function createTask(title: string, done = false): Promise<Task> {
  const res = await api('POST', '/tasks', { title });
  expect(res.status).toBe(201);
  if (!done) return res.body as Task;
  const patched = await api('PATCH', `/tasks/${res.body.id}`, { done: true });
  expect(patched.status).toBe(200);
  return patched.body as Task;
}

describe('HU-3 · Filter and paginate tasks', () => {
  it('[HU-3][AC-1] GET /tasks?status=done|pending returns only tasks in that state', async () => {
    const done = await createTask('Ship release notes', true);
    const pending = await createTask('Plan retrospective');

    const doneList = await api('GET', '/tasks?status=done');
    expect(doneList.status).toBe(200);
    expect(doneList.body.every((t: Task) => t.done === true)).toBe(true);
    expect(doneList.body.some((t: Task) => t.id === done.id)).toBe(true);

    const pendingList = await api('GET', '/tasks?status=pending');
    expect(pendingList.status).toBe(200);
    expect(pendingList.body.every((t: Task) => t.done === false)).toBe(true);
    expect(pendingList.body.some((t: Task) => t.id === pending.id)).toBe(true);
  });

  it('[HU-3][AC-2] GET /tasks?limit&offset paginates and reports the total in X-Total-Count', async () => {
    for (const n of [1, 2, 3]) await createTask(`Pagination task ${n}`);
    const all = await api('GET', '/tasks');
    const total = all.body.length;

    const page1 = await api('GET', '/tasks?limit=2&offset=0');
    expect(page1.status).toBe(200);
    expect(page1.body).toHaveLength(2);
    expect(Number(page1.headers.get('x-total-count'))).toBe(total);

    const page2 = await api('GET', '/tasks?limit=2&offset=2');
    expect(page2.status).toBe(200);
    expect(page2.body.length).toBeGreaterThan(0);
    const ids1 = page1.body.map((t: Task) => t.id);
    expect(page2.body.some((t: Task) => ids1.includes(t.id))).toBe(false);
  });

  it('[HU-3][AC-3] invalid filters or pagination return 400 validation_failed', async () => {
    for (const query of ['status=archived', 'limit=0', 'limit=abc', 'offset=-1', 'limit=500']) {
      const res = await api('GET', `/tasks?${query}`);
      expect(res.status, query).toBe(400);
      expect(res.body).toMatchObject({ error: 'validation_failed' });
    }
  });
});
