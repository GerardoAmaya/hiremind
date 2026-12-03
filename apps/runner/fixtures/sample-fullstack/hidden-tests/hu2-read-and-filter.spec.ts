import { expect, test, type APIRequestContext } from '@playwright/test';

const uid = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

async function createBook(request: APIRequestContext, title: string): Promise<string> {
  const res = await request.post('/api/books', { data: { title, author: 'Test Author' } });
  expect(res.status()).toBe(201);
  const book = (await res.json()) as { id: string | number };
  return String(book.id);
}

test('[HU-2][AC-1] marking a book as read updates its status and survives a reload', async ({
  page,
  request,
}) => {
  const title = `The Pragmatic Programmer ${uid()}`;
  await createBook(request, title);
  await page.goto('/');

  const item = page.getByRole('listitem').filter({ hasText: title });
  await expect(item.getByTestId('book-status')).toHaveText('To read');
  // click() + expect en vez de check(): check() exige que el estado cambie en el acto y
  // fallaría con una UI válida que espera la respuesta de la API antes de marcar.
  const checkbox = page.getByRole('checkbox', { name: `Mark ${title} as read` });
  await checkbox.click();
  await expect(checkbox).toBeChecked();
  await expect(item.getByTestId('book-status')).toHaveText('Read');

  await page.reload();
  await expect(page.getByRole('checkbox', { name: `Mark ${title} as read` })).toBeChecked();
  await expect(
    page.getByRole('listitem').filter({ hasText: title }).getByTestId('book-status'),
  ).toHaveText('Read');
});

test('[HU-2][AC-2] the Show filter lists only books with the chosen status', async ({
  page,
  request,
}) => {
  const readTitle = `Read book ${uid()}`;
  const pendingTitle = `Pending book ${uid()}`;
  const readId = await createBook(request, readTitle);
  await createBook(request, pendingTitle);
  const patched = await request.patch(`/api/books/${readId}`, { data: { status: 'read' } });
  expect(patched.status()).toBe(200);

  await page.goto('/');
  const items = page.getByRole('list', { name: 'Reading list' }).getByRole('listitem');
  await expect(items.filter({ hasText: readTitle })).toHaveCount(1);
  await expect(items.filter({ hasText: pendingTitle })).toHaveCount(1);

  const show = page.getByLabel('Show', { exact: true });
  await show.selectOption({ label: 'Read' });
  await expect(items.filter({ hasText: readTitle })).toHaveCount(1);
  await expect(items.filter({ hasText: pendingTitle })).toHaveCount(0);

  await show.selectOption({ label: 'To read' });
  await expect(items.filter({ hasText: pendingTitle })).toHaveCount(1);
  await expect(items.filter({ hasText: readTitle })).toHaveCount(0);

  await show.selectOption({ label: 'All' });
  await expect(items.filter({ hasText: readTitle })).toHaveCount(1);
  await expect(items.filter({ hasText: pendingTitle })).toHaveCount(1);
});

test('[HU-2][AC-3] PATCH /api/books/{id} answers 404 for unknown ids and 400 for invalid status', async ({
  request,
}) => {
  const unknown = await request.patch(`/api/books/does-not-exist-${uid()}`, {
    data: { status: 'read' },
  });
  expect(unknown.status()).toBe(404);

  const id = await createBook(request, `Status check ${uid()}`);
  const invalid = await request.patch(`/api/books/${id}`, { data: { status: 'finished' } });
  expect(invalid.status()).toBe(400);
  const body = (await invalid.json()) as Record<string, unknown>;
  expect(typeof body.error).toBe('string');

  const valid = await request.patch(`/api/books/${id}`, { data: { status: 'read' } });
  expect(valid.status()).toBe(200);
  expect(await valid.json()).toMatchObject({ status: 'read' });
});
