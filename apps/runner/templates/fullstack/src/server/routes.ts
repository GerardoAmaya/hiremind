import type { FastifyPluginAsync } from 'fastify';

/**
 * API routes, mounted under /api (so `/hello` here is `GET /api/hello`).
 * Replace the example with the endpoints described in CHALLENGE.md.
 * Data may live in memory; the process starts fresh for every test run.
 */
export const registerApiRoutes: FastifyPluginAsync = async (app) => {
  app.get('/hello', async () => ({ message: 'Hello from the API' }));
};
