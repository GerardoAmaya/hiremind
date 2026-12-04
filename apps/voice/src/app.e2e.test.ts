import 'reflect-metadata';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { AppModule } from './app.module.js';
import { VoiceEngineSelector } from './engine/engine-selector.js';
import {
  FakeEncoder,
  FakeInternalApi,
  FakeStore,
  FakeVoiceProvider,
  VALID_TICKET,
} from './gateway/fakes.test-utils.js';
import { VOICE_WS_PATH } from './gateway/voice.server.js';

const ORIGIN = 'http://localhost:3000';

describe('voice gateway (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  const api = new FakeInternalApi();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register(
          {
            NODE_ENV: 'test',
            VOICE_PORT: 0,
            CORS_ORIGINS: [ORIGIN],
            VOICE_TURN_DETECTION: 'provider',
            VOICE_TURN_HANGOVER_MS: 1300,
            GEMINI_API_KEY: 'x'.repeat(32),
            GEMINI_LIVE_MODEL: 'fake',
            GROQ_STT_MODEL: 'whisper-large-v3-turbo',
            GROQ_CHAT_MODEL: 'openai/gpt-oss-120b',
            VOICE_ENGINE_ORDER: ['gemini'],
            VOICE_MAX_SESSION_SECONDS: 60,
            API_INTERNAL_URL: 'http://127.0.0.1:1',
            INTERNAL_API_SECRET: 's'.repeat(32),
            S3_ENDPOINT: 'http://127.0.0.1:1',
            S3_REGION: 'auto',
            S3_BUCKET: 'hiremind-test',
            S3_ACCESS_KEY_ID: 'x',
            S3_SECRET_ACCESS_KEY: 'x',
            S3_FORCE_PATH_STYLE: true,
          },
          {
            engines: VoiceEngineSelector.single(new FakeVoiceProvider()),
            internalApi: api,
            encoder: new FakeEncoder(),
            store: new FakeStore(),
          },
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

  it('redeems the ticket, replies ready and reports the session on finish', async () => {
    const messages = await new Promise<unknown[]>((resolve, rejectPromise) => {
      const received: unknown[] = [];
      const ws = new WebSocket(`ws://${baseUrl}${VOICE_WS_PATH}`, { origin: ORIGIN });
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'start', ticket: VALID_TICKET }));
      });
      ws.on('message', (data: Buffer, isBinary: boolean) => {
        if (isBinary) return;
        const message = JSON.parse(data.toString('utf8')) as { type: string };
        received.push(message);
        if (message.type === 'ready') ws.send(JSON.stringify({ type: 'finish' }));
      });
      ws.on('close', () => {
        resolve(received);
      });
      ws.on('error', rejectPromise);
    });
    // F7: el motor activo llega antes de ready.
    expect(messages[0]).toMatchObject({ type: 'engine', name: 'gemini-live', tts: 'server' });
    expect(messages[1]).toMatchObject({ type: 'ready', remainingSeconds: 60 });
    expect(messages).toContainEqual({ type: 'closed', reason: 'candidate_finished' });
    await expect.poll(() => api.completed.length).toBe(1);
  });

  it('closes with 4401 when the ticket is rejected', async () => {
    const code = await new Promise<number>((resolve, rejectPromise) => {
      const ws = new WebSocket(`ws://${baseUrl}${VOICE_WS_PATH}`, { origin: ORIGIN });
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'start', ticket: 'z'.repeat(40) }));
      });
      ws.on('close', (closeCode: number) => {
        resolve(closeCode);
      });
      ws.on('error', rejectPromise);
    });
    expect(code).toBe(4401);
  });
});
