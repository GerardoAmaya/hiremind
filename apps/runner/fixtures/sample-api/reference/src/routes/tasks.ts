import type { FastifyInstance, FastifyReply } from 'fastify';
import { TaskStore, type ListOptions } from '../tasks/store.js';

const MAX_TITLE = 200;

function validationFailed(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: 'validation_failed', message });
}

function notFound(reply: FastifyReply) {
  return reply.code(404).send({ error: 'task_not_found' });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const title = value.trim();
  return title.length > 0 && title.length <= MAX_TITLE ? title : null;
}

function parseNonNegativeInt(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d{1,6}$/.test(value)) return null;
  return Number(value);
}

export async function taskRoutes(app: FastifyInstance): Promise<void> {
  const store = new TaskStore();

  app.post('/tasks', async (req, reply) => {
    const body = req.body;
    const title = isRecord(body) ? parseTitle(body.title) : null;
    if (!title) return validationFailed(reply, 'title is required (1-200 characters)');
    return reply.code(201).send(store.create(title));
  });

  app.get('/tasks', async (req, reply) => {
    const query = req.query as Record<string, unknown>;
    const options: ListOptions = {};
    if (query.status !== undefined) {
      if (query.status !== 'done' && query.status !== 'pending') {
        return validationFailed(reply, 'status must be done or pending');
      }
      options.status = query.status;
    }
    const limit = parseNonNegativeInt(query.limit);
    const offset = parseNonNegativeInt(query.offset);
    if (limit === null || offset === null || limit === 0 || (limit ?? 0) > 100) {
      return validationFailed(reply, 'limit must be 1-100 and offset >= 0');
    }
    if (limit !== undefined) options.limit = limit;
    if (offset !== undefined) options.offset = offset;
    const { items, total } = store.list(options);
    return reply.header('x-total-count', String(total)).send(items);
  });

  app.get<{ Params: { id: string } }>('/tasks/:id', async (req, reply) => {
    const task = store.get(req.params.id);
    return task ? reply.send(task) : notFound(reply);
  });

  app.patch<{ Params: { id: string } }>('/tasks/:id', async (req, reply) => {
    const body = req.body;
    if (!isRecord(body)) return validationFailed(reply, 'body must be an object');
    const patch: { title?: string; done?: boolean } = {};
    if (body.title !== undefined) {
      const title = parseTitle(body.title);
      if (!title) return validationFailed(reply, 'title must be 1-200 characters');
      patch.title = title;
    }
    if (body.done !== undefined) {
      if (typeof body.done !== 'boolean') return validationFailed(reply, 'done must be a boolean');
      patch.done = body.done;
    }
    if (Object.keys(patch).length === 0) return validationFailed(reply, 'nothing to update');
    const task = store.update(req.params.id, patch);
    return task ? reply.send(task) : notFound(reply);
  });

  app.delete<{ Params: { id: string } }>('/tasks/:id', async (req, reply) => {
    return store.delete(req.params.id) ? reply.code(204).send() : notFound(reply);
  });
}
