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
import { VOICE_DEPS, type VoiceGatewayDeps } from './voice-provider.token.js';

export const VOICE_WS_PATH = '/v1/voice';
const SHUTDOWN_GRACE_MS = 8_000;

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
  private readonly handlers = new Set<VoiceConnectionHandler>();

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    @Inject(VOICE_ENV) private readonly env: VoiceEnv,
    @Inject(VOICE_DEPS) private readonly deps: VoiceGatewayDeps,
  ) {}

  onApplicationBootstrap(): void {
    const server = this.adapterHost.httpAdapter.getHttpServer() as Server;
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      this.handleUpgrade(req, socket, head);
    });
  }

  /**
   * Al apagar (Cloud Run da ~10 s tras SIGTERM) se cierran las sesiones como `disconnected`
   * y se espera un poco a que suban la grabación y se reporten.
   */
  async onApplicationShutdown(): Promise<void> {
    const pending = [...this.handlers].map((handler) => {
      handler.onSocketClosed();
      return handler.done;
    });
    for (const client of this.wss.clients) client.close(1001, 'server_shutdown');
    this.wss.close();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled(pending),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, SHUTDOWN_GRACE_MS);
      }),
    ]);
    clearTimeout(timer);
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
        { ...this.deps, logger: this.logger },
        {
          maxSessionSeconds: this.env.VOICE_MAX_SESSION_SECONDS,
          turnDetection: this.env.VOICE_TURN_DETECTION,
          turnHangoverMs: this.env.VOICE_TURN_HANGOVER_MS,
        },
      );
      this.handlers.add(handler);
      ws.on('message', (data: Buffer, isBinary: boolean) => {
        void handler.onMessage(data, isBinary);
      });
      ws.on('close', () => {
        this.limiter.release(ip);
        handler.onSocketClosed();
        void handler.done.finally(() => this.handlers.delete(handler));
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
