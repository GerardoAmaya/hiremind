import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { registerApiRoutes } from './routes.js';

const here = dirname(fileURLToPath(import.meta.url));
// dist/server/app.js -> dist/web
const webRoot = join(here, '..', 'web');

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? 'info' },
    bodyLimit: 100 * 1024,
  });

  // Basic security headers. The UI is fully self-hosted, so 'self' is enough.
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
    );
    return payload;
  });

  app.get('/health', async () => ({ status: 'ok' }));

  // Every API route lives under /api.
  await app.register(registerApiRoutes, { prefix: '/api' });

  if (existsSync(join(webRoot, 'index.html'))) {
    await app.register(fastifyStatic, { root: webRoot, wildcard: false, index: 'index.html' });
  }

  // Unknown /api/* routes answer JSON 404; any other GET falls back to the SPA.
  app.setNotFoundHandler(async (request, reply) => {
    const path = request.url.split('?')[0] ?? '';
    if (path === '/api' || path.startsWith('/api/') || request.method !== 'GET') {
      return reply.code(404).send({ error: 'Not found' });
    }
    if (!existsSync(join(webRoot, 'index.html'))) {
      return reply.code(404).send({ error: 'UI not built. Run npm run build.' });
    }
    return reply.type('text/html').sendFile('index.html');
  });

  return app;
}
