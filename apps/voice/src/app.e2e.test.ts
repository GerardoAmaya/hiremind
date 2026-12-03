import 'reflect-metadata';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { AppModule } from './app.module.js';
import { FakeVoiceProvider } from './gateway/fakes.test-utils.js';
import { VOICE_WS_PATH } from './gateway/voice.server.js';

const ORIGIN = 'http://localhost:3000';

describe('voice gateway (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register(
          {
            NODE_ENV: 'test',
            VOICE_PORT: 0,
            CORS_ORIGINS: [ORIGIN],
            GEMINI_API_KEY: 'x'.repeat(32),
            GEMINI_LIVE_MODEL: 'fake',
            VOICE_MAX_SESSION_SECONDS: 60,
          },
          new FakeVoiceProvider(),
        ),
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0);
    const { port } = (app.getHttpServer() as Server).address() as AddressInfo;
    baseUrl = `127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves /health', async () => {
    const res = await fetch(`http://${baseUrl}/health`);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('rejects upgrades from foreign origins (CSWSH)', async () => {
    const status = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://${baseUrl}${VOICE_WS_PATH}`, {
        origin: 'https://evil.example',
      });
      ws.on('unexpected-response', (_req, res) => {
        resolve(res.statusCode ?? 0);
      });
      ws.on('error', () => undefined);
    });
    expect(status).toBe(403);
  });

  it('completes a start handshake from an allowed origin', async () => {
    const message = await new Promise<unknown>((resolve, rejectPromise) => {
      const ws = new WebSocket(`ws://${baseUrl}${VOICE_WS_PATH}`, { origin: ORIGIN });
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'start', language: 'es' }));
      });
      ws.on('message', (data: Buffer) => {
        resolve(JSON.parse(data.toString('utf8')));
        ws.close();
      });
      ws.on('error', rejectPromise);
    });
    expect(message).toMatchObject({ type: 'ready' });
  });
});
