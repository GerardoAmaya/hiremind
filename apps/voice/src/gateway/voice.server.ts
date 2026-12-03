import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { VoiceEnv } from '@hiremind/shared';
import { VOICE_MAX_AUDIO_FRAME_BYTES } from '@hiremind/shared';
import { WebSocketServer } from 'ws';
import { VOICE_ENV } from '../config.js';
import { clientIp, ConnectionRateLimiter, isAllowedOrigin } from './connection-guard.js';
import { VoiceConnectionHandler } from './connection-handler.js';
import { VOICE_PROVIDER } from './voice-provider.token.js';
import type { VoiceProvider } from '@hiremind/ai';

export const VOICE_WS_PATH = '/v1/voice';

/** Monta el WebSocket de voz sobre el servidor HTTP de Nest. */
@Injectable()
export class VoiceServer implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(VoiceServer.name);
  private readonly wss = new WebSocketServer({
    noServer: true,
    maxPayload: VOICE_MAX_AUDIO_FRAME_BYTES,
    perMessageDeflate: false,
  });
  private readonly limiter = new ConnectionRateLimiter(2, 10);

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    @Inject(VOICE_ENV) private readonly env: VoiceEnv,
    @Inject(VOICE_PROVIDER) private readonly provider: VoiceProvider,
  ) {}

  onApplicationBootstrap(): void {
    const server = this.adapterHost.httpAdapter.getHttpServer() as Server;
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      this.handleUpgrade(req, socket, head);
    });
  }

  onApplicationShutdown(): void {
    for (const client of this.wss.clients) client.close(1001, 'server_shutdown');
    this.wss.close();
  }

  private handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== VOICE_WS_PATH) {
      reject(socket, 404, 'Not Found');
      return;
    }
    if (!isAllowedOrigin(req.headers.origin, this.env.CORS_ORIGINS)) {
      reject(socket, 403, 'Forbidden');
      return;
    }
    const ip = clientIp(req, this.env.NODE_ENV === 'production');
    if (!this.limiter.tryAcquire(ip)) {
      reject(socket, 429, 'Too Many Requests');
      return;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      const handler = new VoiceConnectionHandler(
        ws,
        this.provider,
        { maxSessionMs: this.env.VOICE_MAX_SESSION_SECONDS * 1000 },
        this.logger,
      );
      ws.on('message', (data: Buffer, isBinary: boolean) => {
        void handler.onMessage(data, isBinary);
      });
      ws.on('close', () => {
        this.limiter.release(ip);
        handler.onSocketClosed();
      });
      ws.on('error', () => {
        // ws cierra la conexión (p. ej. payload > maxPayload); el evento close libera recursos.
      });
    });
  }
}

function reject(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}
