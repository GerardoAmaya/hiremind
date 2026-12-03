import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';

type Status = 'to-read' | 'read';

interface Book {
  id: string;
  title: string;
  author: string;
  status: Status;
}

const MAX_LENGTH = 200;
const books = new Map<string, Book>();

function readText(body: unknown, field: string): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const value = (body as Record<string, unknown>)[field];
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_LENGTH ? trimmed : null;
}

function isStatus(value: unknown): value is Status {
  return value === 'to-read' || value === 'read';
}

export const registerApiRoutes: FastifyPluginAsync = async (app) => {
  app.get<{ Querystring: { status?: string } }>('/books', async (request, reply) => {
    const { status } = request.query;
    if (status !== undefined && !isStatus(status)) {
      return reply.code(400).send({ error: 'invalid status' });
    }
    const all = [...books.values()];
    return status ? all.filter((book) => book.status === status) : all;
  });

  app.post('/books', async (request, reply) => {
    const title = readText(request.body, 'title');
    if (!title) return reply.code(400).send({ error: 'title is required' });
    const author = readText(request.body, 'author');
    if (!author) return reply.code(400).send({ error: 'author is required' });

    const book: Book = { id: randomUUID(), title, author, status: 'to-read' };
    books.set(book.id, book);
    return reply.code(201).send(book);
  });

  app.patch<{ Params: { id: string } }>('/books/:id', async (request, reply) => {
    const book = books.get(request.params.id);
    if (!book) return reply.code(404).send({ error: 'book not found' });
    const status =
      typeof request.body === 'object' && request.body !== null
        ? (request.body as Record<string, unknown>).status
        : undefined;
    if (!isStatus(status)) return reply.code(400).send({ error: 'invalid status' });
    book.status = status;
    return book;
  });

  app.delete<{ Params: { id: string } }>('/books/:id', async (request, reply) => {
    if (!books.delete(request.params.id)) {
      return reply.code(404).send({ error: 'book not found' });
    }
    return reply.code(204).send();
  });

  app.get('/stats', async () => {
    const all = [...books.values()];
    const read = all.filter((book) => book.status === 'read').length;
    return { total: all.length, read, toRead: all.length - read };
  });
};
