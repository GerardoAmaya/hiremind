import Fastify, { type FastifyInstance } from 'fastify';
import { healthRoutes } from './routes/health.js';

/**
 * Builds the Fastify instance without listening, so tests can use `app.inject()`.
 * Register your own routes here.
 */
export function buildApp(): FastifyInstance {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });
  app.register(healthRoutes);
  return app;
}
