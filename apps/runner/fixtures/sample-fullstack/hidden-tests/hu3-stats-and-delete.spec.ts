import { expect, test, type APIRequestContext } from '@playwright/test';

const uid = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

interface Book {
  id: string | number;
  status: string;
}
interface Stats {
  total: number;
  read: number;
  toRead: number;
}

async function createBook(request: APIRequestContext, title: string): Promise<string> {
  const res = await request.post('/api/books', { data: { title, author: 'Test Author' } });
  expect(res.status()).toBe(201);
  return String(((await res.json()) as Book).id);
}

async function getStats(request: APIRequestContext): Promise<Stats> {
  const res = await request.get('/api/stats');
  expect(res.status()).toBe(200);
  return (await res.json()) as Stats;
}

test('[HU-3][AC-1] GET /api/stats counts match the books in the list', async ({ request }) => {
  const readId = await createBook(request, `Stats read ${uid()}`);
  await createBook(request, `Stats pending ${uid()}`);
  const patched = await request.patch(`/api/books/${readId}`, { data: { status: 'read' } });
  expect(patched.status()).toBe(200);

  const stats = await getStats(request);
  const books = (await (await request.get('/api/books')).json()) as Book[];
  expect(stats).toEqual({
    total: books.length,
    read: books.filter((b) => b.status === 'read').length,
    toRead: books.filter((b) => b.status === 'to-read').length,
  });
  expect(stats.total).toBeGreaterThanOrEqual(2);
  expect(stats.read).toBeGreaterThanOrEqual(1);
});

test('[HU-3][AC-2] deleting a book from the UI removes it and updates the total', async ({
  page,
  request,
}) => {
  const title = `Disposable ${uid()}`;
  await createBook(request, title);
  const before = await getStats(request);

  await page.goto('/');
  const item = page
    .getByRole('list', { name: 'Reading list' })
    .getByRole('listitem')
    .filter({ hasText: title });
  await expect(item).toHaveCount(1);
  await expect(page.getByTestId('stats-total')).toHaveText(String(before.total));
  await expect(page.getByTestId('stats-to-read')).toHaveText(String(before.toRead));

  await page.getByRole('button', { name: `Delete ${title}` }).click();
  await expect(item).toHaveCount(0);
  await expect(page.getByTestId('stats-total')).toHaveText(String(before.total - 1));
  await expect(page.getByTestId('stats-to-read')).toHaveText(String(before.toRead - 1));
});

test('[HU-3][AC-3] DELETE /api/books/{id} answers 204, removes the book and 404 for unknown ids', async ({
  request,
}) => {
  const id = await createBook(request, `Delete me ${uid()}`);
  const deleted = await request.delete(`/api/books/${id}`);
  expect(deleted.status()).toBe(204);

  const books = (await (await request.get('/api/books')).json()) as Book[];
  expect(books.some((b) => String(b.id) === id)).toBe(false);

  const again = await request.delete(`/api/books/${id}`);
  expect(again.status()).toBe(404);
});
