import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLOSE_BAD_MESSAGE,
  CLOSE_PROVIDER,
  CLOSE_SESSION_LIMIT,
  VoiceConnectionHandler,
  type ClientSocket,
} from './connection-handler.js';
import { FakeVoiceProvider } from './fakes.test-utils.js';

class FakeSocket implements ClientSocket {
  readonly sent: (string | Buffer)[] = [];
  closedWith: { code?: number | undefined; reason?: string | undefined } | undefined;
  send(data: string | Buffer): void {
    this.sent.push(data);
  }
  close(code?: number, reason?: string): void {
    this.closedWith = { code, reason };
  }
  json(): unknown[] {
    return this.sent
      .filter((d): d is string => typeof d === 'string')
      .map((d) => JSON.parse(d) as unknown);
  }
}

const silentLogger = { log: () => undefined, warn: () => undefined };
const json = (value: unknown) => Buffer.from(JSON.stringify(value));

describe('VoiceConnectionHandler', () => {
  let socket: FakeSocket;
  let provider: FakeVoiceProvider;
  let handler: VoiceConnectionHandler;

  beforeEach(() => {
    vi.useFakeTimers();
    socket = new FakeSocket();
    provider = new FakeVoiceProvider();
    handler = new VoiceConnectionHandler(socket, provider, { maxSessionMs: 60_000 }, silentLogger);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts a session with a server-side prompt and replies ready', async () => {
    await handler.onMessage(json({ type: 'start', language: 'es' }), false);
    expect(provider.lastOptions?.language).toBe('es');
    expect(provider.lastOptions?.systemInstruction).toContain('Lucía');
    expect(socket.json()).toEqual([{ type: 'ready', sessionId: handler.sessionId }]);
  });

  it('rejects messages outside the whitelist and closes', async () => {
    await handler.onMessage(json({ type: 'start', language: 'es', systemPrompt: 'x' }), false);
    expect(provider.lastOptions).toBeUndefined();
    expect(socket.json()).toEqual([
      expect.objectContaining({ type: 'error', code: 'bad_message' }),
    ]);
    expect(socket.closedWith?.code).toBe(CLOSE_BAD_MESSAGE);
  });

  it('rejects invalid JSON', async () => {
    await handler.onMessage(Buffer.from('{nope'), false);
    expect(socket.closedWith?.code).toBe(CLOSE_BAD_MESSAGE);
  });

  it('rejects a second start', async () => {
    await handler.onMessage(json({ type: 'start', language: 'en' }), false);
    await handler.onMessage(json({ type: 'start', language: 'en' }), false);
    expect(socket.closedWith?.code).toBe(CLOSE_BAD_MESSAGE);
    expect(provider.closed).toBe(true);
  });

  it('drops audio before the session is active', async () => {
    await handler.onMessage(Buffer.alloc(320), true);
    expect(provider.received).toHaveLength(0);
    expect(socket.closedWith).toBeUndefined();
  });

  it('forwards valid audio once active', async () => {
    await handler.onMessage(json({ type: 'start', language: 'en' }), false);
    await handler.onMessage(Buffer.alloc(320), true);
    expect(provider.received).toHaveLength(1);
  });

  it('closes on malformed audio frames (odd length)', async () => {
    await handler.onMessage(json({ type: 'start', language: 'en' }), false);
    await handler.onMessage(Buffer.alloc(321), true);
    expect(socket.closedWith?.code).toBe(CLOSE_BAD_MESSAGE);
  });

  it('relays provider audio as binary and transcripts as JSON', async () => {
    await handler.onMessage(json({ type: 'start', language: 'en' }), false);
    const pcm = Buffer.from([0, 1]);
    provider.fire({ type: 'audio', pcm24k: pcm });
    provider.fire({ type: 'transcript', speaker: 'interviewer', text: 'Hi' });
    expect(socket.sent).toContain(pcm);
    expect(socket.json()).toContainEqual({
      type: 'transcript',
      speaker: 'interviewer',
      text: 'Hi',
    });
  });

  it('enforces the session time limit', async () => {
    await handler.onMessage(json({ type: 'start', language: 'en' }), false);
    vi.advanceTimersByTime(60_000);
    expect(socket.json()).toContainEqual(expect.objectContaining({ code: 'session_limit' }));
    expect(socket.closedWith?.code).toBe(CLOSE_SESSION_LIMIT);
    expect(provider.closed).toBe(true);
  });

  it('reports provider failures without leaking details', async () => {
    provider.failConnect = true;
    await handler.onMessage(json({ type: 'start', language: 'en' }), false);
    expect(socket.json()).toEqual([
      { type: 'error', code: 'provider_unavailable', message: 'Voice provider unavailable' },
    ]);
    expect(socket.closedWith?.code).toBe(CLOSE_PROVIDER);
  });

  it('surfaces quota exhaustion clearly', async () => {
    await handler.onMessage(json({ type: 'start', language: 'en' }), false);
    provider.fire({ type: 'error', kind: 'quota_exceeded' });
    expect(socket.json()).toContainEqual(expect.objectContaining({ code: 'quota_exceeded' }));
  });

  it('closes the provider session when the browser disconnects', async () => {
    await handler.onMessage(json({ type: 'start', language: 'en' }), false);
    handler.onSocketClosed();
    expect(provider.closed).toBe(true);
  });
});
