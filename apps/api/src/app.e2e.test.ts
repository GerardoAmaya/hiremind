import 'reflect-metadata';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from './app.module.js';

describe('api (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          NODE_ENV: 'test',
          API_PORT: 0,
          DATABASE_URL: 'postgresql://localhost/test',
          REDIS_URL: 'redis://localhost:6379',
          CORS_ORIGINS: ['http://localhost:3000'],
        }),
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0);
    const { port } = (app.getHttpServer() as Server).address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves /health', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('returns 404 without leaking a stack trace', async () => {
    const res = await fetch(`${baseUrl}/does-not-exist`);
    const body = await res.text();
    expect(res.status).toBe(404);
    expect(body).not.toMatch(/at .*\.(ts|js):\d+/);
  });
});
