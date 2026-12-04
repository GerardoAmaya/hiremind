import Fastify, { type FastifyInstance } from 'fastify';
import { CouponStore } from './coupons/store.js';
import { couponRoutes } from './routes/coupons.js';
import { healthRoutes } from './routes/health.js';
import { quoteRoutes } from './routes/quotes.js';

/**
 * Builds the Fastify instance of the service under test.
 * You do not need to change the application: your job is to test it (see README.md).
 */
export function buildApp(): FastifyInstance {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });
  const store = new CouponStore();
  app.register(healthRoutes);
  app.register(couponRoutes, { store });
  app.register(quoteRoutes, { store });
  return app;
}
