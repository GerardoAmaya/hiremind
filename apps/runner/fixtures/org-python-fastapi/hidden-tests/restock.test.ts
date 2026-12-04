import { describe, expect, it } from 'vitest';

// El runner siempre la define (http://challenge-app:<port de hiremind.yml>), sea cual sea el runtime.
const BASE = process.env.CHALLENGE_BASE_URL;

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, body: json as Record<string, unknown> | null };
}

async function createBook(stock: number) {
  const res = await api('POST', '/books', {
    title: `Inventory test ${Math.random().toString(36).slice(2)}`,
    author: 'HireMind',
    stock,
  });
  expect(res.status).toBe(201);
  return res.body as { id: number; title: string; author: string; stock: number };
}

describe('Catalog (existing endpoints)', () => {
  it('GET /books lists the seeded catalog', async () => {
    const res = await api('GET', '/books');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toContainEqual(
      expect.objectContaining({ title: 'Rayuela', author: 'Julio Cortázar' }),
    );
  });
});

describe('HU-1 · Restock a book', () => {
  it('[HU-1][AC-1] POST /books/:id/restock adds the quantity to the stock and returns 200 with the book', async () => {
    const book = await createBook(2);
    const res = await api('POST', `/books/${book.id}/restock`, { quantity: 5 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: book.id, title: book.title, stock: 7 });
  });

  it('[HU-1][AC-2] GET /books/:id shows the new stock after two restocks', async () => {
    const book = await createBook(0);
    expect((await api('POST', `/books/${book.id}/restock`, { quantity: 3 })).status).toBe(200);
    expect((await api('POST', `/books/${book.id}/restock`, { quantity: 4 })).status).toBe(200);
    const res = await api('GET', `/books/${book.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: book.id, stock: 7 });
  });
});

describe('HU-2 · Reject invalid quantities', () => {
  it('[HU-2][AC-1] a missing, zero, negative, decimal, text, boolean or too large quantity returns 400 validation_failed', async () => {
    const book = await createBook(1);
    for (const body of [
      {},
      { quantity: 0 },
      { quantity: -3 },
      { quantity: 2.5 },
      { quantity: '5' },
      { quantity: true },
      { quantity: 1001 },
    ]) {
      const res = await api('POST', `/books/${book.id}/restock`, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body).toMatchObject({ error: 'validation_failed' });
    }
  });

  it('[HU-2][AC-2] a rejected restock leaves the stock unchanged', async () => {
    const book = await createBook(6);
    const rejected = await api('POST', `/books/${book.id}/restock`, { quantity: -1 });
    expect(rejected.status).toBe(400);
    const res = await api('GET', `/books/${book.id}`);
    expect(res.body).toMatchObject({ stock: 6 });
  });
});

describe('HU-3 · Unknown books', () => {
  it('[HU-3][AC-1] restocking a book that does not exist returns 404 not_found', async () => {
    // Primero un reabastecimiento válido: el endpoint existe y responde 200.
    const book = await createBook(1);
    expect((await api('POST', `/books/${book.id}/restock`, { quantity: 1 })).status).toBe(200);
    const res = await api('POST', '/books/999999/restock', { quantity: 1 });
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ error: 'not_found' });
  });
});
