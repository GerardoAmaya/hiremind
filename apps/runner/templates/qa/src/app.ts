import Fastify, { type FastifyInstance } from 'fastify';
import { healthRoutes } from './routes/health.js';

/**
 * Builds the Fastify instance of the service under test.
 * You do not need to change the application: your job is to test it (see README.md).
 */
export function buildApp(): FastifyInstance {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });
  app.register(healthRoutes);
  return app;
}
