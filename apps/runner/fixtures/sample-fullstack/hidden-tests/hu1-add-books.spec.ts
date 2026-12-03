import { expect, test } from '@playwright/test';

// El servidor es compartido por todos los tests: cada uno usa datos únicos.
const uid = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

test('[HU-1][AC-1] adding a book from the form shows it in the reading list', async ({ page }) => {
  const title = `Clean Code ${uid()}`;
  await page.goto('/');

  await page.getByLabel('Title', { exact: true }).fill(title);
  await page.getByLabel('Author', { exact: true }).fill('Robert C. Martin');
  await page.getByRole('button', { name: 'Add book' }).click();

  const item = page
    .getByRole('list', { name: 'Reading list' })
    .getByRole('listitem')
    .filter({ hasText: title });
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('Robert C. Martin');
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Author', { exact: true })).toHaveValue('');
});

test('[HU-1][AC-2] POST /api/books creates a to-read book that GET /api/books lists', async ({
  request,
}) => {
  const title = `Refactoring ${uid()}`;
  const created = await request.post('/api/books', {
    data: { title, author: 'Martin Fowler' },
  });
  expect(created.status()).toBe(201);
  const book = (await created.json()) as Record<string, unknown>;
  expect(book).toMatchObject({ title, author: 'Martin Fowler', status: 'to-read' });
  expect(['string', 'number']).toContain(typeof book.id);

  const listed = await request.get('/api/books');
  expect(listed.status()).toBe(200);
  const books = (await listed.json()) as Array<Record<string, unknown>>;
  expect(Array.isArray(books)).toBe(true);
  expect(books.filter((b) => b.id === book.id)).toHaveLength(1);
});

test('[HU-1][AC-3] POST /api/books rejects an empty or missing title with 400', async ({
  request,
}) => {
  for (const data of [
    { title: '', author: 'Someone' },
    { title: '   ', author: 'Someone' },
    { author: 'Someone' },
  ]) {
    const res = await request.post('/api/books', { data });
    expect(res.status(), JSON.stringify(data)).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(typeof body.error).toBe('string');
  }
});
