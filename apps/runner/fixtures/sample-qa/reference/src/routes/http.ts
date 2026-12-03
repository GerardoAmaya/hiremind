import type { FastifyReply } from 'fastify';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validationFailed(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: 'validation_failed', message });
}
