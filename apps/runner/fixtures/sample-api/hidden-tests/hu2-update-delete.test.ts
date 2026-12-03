import { describe, expect, it } from 'vitest';

// El runner siempre la define; sin host de respaldo (los tests ocultos no fijan URLs).
const BASE = process.env.CHALLENGE_BASE_URL;
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

async function createTask(title: string) {
  const res = await api('POST', '/tasks', { title });
  expect(res.status).toBe(201);
  return res.body as { id: string; title: string; done: boolean };
}

describe('HU-2 · Update, complete and delete tasks', () => {
  it('[HU-2][AC-1] PATCH /tasks/:id marks a task as done and GET /tasks/:id reflects it', async () => {
    const task = await createTask('Prepare sprint demo');
    const res = await api('PATCH', `/tasks/${task.id}`, { done: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: task.id, title: 'Prepare sprint demo', done: true });
    const fetched = await api('GET', `/tasks/${task.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body).toMatchObject({ id: task.id, done: true });
  });

  it('[HU-2][AC-2] PATCH or GET on an unknown task returns 404 task_not_found', async () => {
    const patched = await api('PATCH', `/tasks/${UNKNOWN_ID}`, { done: true });
    expect(patched.status).toBe(404);
    expect(patched.body).toMatchObject({ error: 'task_not_found' });
    const fetched = await api('GET', `/tasks/${UNKNOWN_ID}`);
    expect(fetched.status).toBe(404);
    expect(fetched.body).toMatchObject({ error: 'task_not_found' });
  });

  it('[HU-2][AC-3] PATCH /tasks/:id with an invalid body returns 400 validation_failed', async () => {
    const task = await createTask('Update dependencies');
    for (const body of [{ done: 'yes' }, { title: '' }, {}]) {
      const res = await api('PATCH', `/tasks/${task.id}`, body);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: 'validation_failed' });
    }
  });

  it('[HU-2][AC-4] DELETE /tasks/:id returns 204 and the task is gone', async () => {
    const task = await createTask('Archive old tickets');
    const res = await api('DELETE', `/tasks/${task.id}`);
    expect(res.status).toBe(204);
    const fetched = await api('GET', `/tasks/${task.id}`);
    expect(fetched.status).toBe(404);
    const list = await api('GET', '/tasks');
    expect(list.body.some((t: { id: string }) => t.id === task.id)).toBe(false);
  });
});
