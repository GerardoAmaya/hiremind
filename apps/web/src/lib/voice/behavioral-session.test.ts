import { describe, expect, it, vi } from 'vitest';
import { BehavioralSession, type SocketLike } from './behavioral-session';
import type { MicFrame } from './microphone';
import type { RoomEvent } from './room';
import type { SpeechOutput } from './speech-output';

class FakeSocket implements SocketLike {
  binaryType: BinaryType = 'blob';
  readyState = 0;
  sent: (string | ArrayBuffer)[] = [];
  closed = false;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent<ArrayBuffer | string>) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  send(data: string | ArrayBuffer) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }
  receive(data: unknown) {
    const payload = data instanceof ArrayBuffer ? data : JSON.stringify(data);
    this.onmessage?.({ data: payload } as MessageEvent<ArrayBuffer | string>);
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({} as CloseEvent);
  }
  controls() {
    return this.sent
      .filter((d): d is string => typeof d === 'string')
      .map((d) => JSON.parse(d) as unknown);
  }
}

function fakeOutput(): SpeechOutput {
  return {
    kind: 'audio',
    start: vi.fn(() => Promise.resolve()),
    push: vi.fn(),
    interrupt: vi.fn(),
    endTurn: vi.fn(),
    isPlaying: vi.fn(() => false),
    cue: vi.fn(),
    level: vi.fn(() => 0),
    dispose: vi.fn(),
  };
}

const TICKET = 'k'.repeat(48);

function setup(options: { micFails?: Error } = {}) {
  const socket = new FakeSocket();
  const output = fakeOutput();
  const events: RoomEvent[] = [];
  let onFrame: ((frame: MicFrame) => void) | null = null;
  const mic = { stop: vi.fn() };
  const startMic = vi.fn((cb: (frame: MicFrame) => void) => {
    if (options.micFails) return Promise.reject(options.micFails);
    onFrame = cb;
    return Promise.resolve(mic);
  });
  const session = new BehavioralSession({
    url: 'ws://voice.test/v1/voice',
    output,
    startMic,
    onEvent: (e) => events.push(e),
    createSocket: () => socket,
  });
  return {
    socket,
    output,
    events,
    mic,
    startMic,
    session,
    frame: (rms = 0.1) => onFrame?.({ pcm: new ArrayBuffer(8), rms }),
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('BehavioralSession', () => {
  it('sends start with the ticket as the very first message and keeps it out of the URL', () => {
    const t = setup();
    t.session.start(TICKET);
    expect(t.socket.binaryType).toBe('arraybuffer');
    t.socket.open();
    expect(t.socket.sent[0]).toBe(JSON.stringify({ type: 'start', ticket: TICKET }));
    expect(t.events).toEqual([{ type: 'socket_open' }]);
  });

  it('opens the mic only after ready and streams PCM frames', async () => {
    const t = setup();
    t.session.start(TICKET);
    t.socket.open();
    t.frame();
    expect(t.startMic).not.toHaveBeenCalled();
    t.socket.receive({ type: 'ready', sessionId: 's', language: 'es', remainingSeconds: 900 });
    await flush();
    expect(t.startMic).toHaveBeenCalledOnce();
    t.frame(0.1);
    expect(t.socket.sent.filter((d) => d instanceof ArrayBuffer)).toHaveLength(1);
    expect(t.session.micLevel()).toBeGreaterThan(0);
  });

  it('sends nothing while muted without ending the session', async () => {
    const t = setup();
    t.session.start(TICKET);
    t.socket.open();
    t.socket.receive({ type: 'ready', sessionId: 's', language: 'es', remainingSeconds: 900 });
    await flush();
    t.session.setMuted(true);
    t.frame();
    t.frame();
    expect(t.socket.sent.filter((d) => d instanceof ArrayBuffer)).toHaveLength(0);
    expect(t.session.micLevel()).toBe(0);
    expect(t.socket.closed).toBe(false);
    t.session.setMuted(false);
    t.frame();
    expect(t.socket.sent.filter((d) => d instanceof ArrayBuffer)).toHaveLength(1);
  });

  it('plays interviewer audio and drives the avatar from control messages', () => {
    const t = setup();
    t.session.start(TICKET);
    t.socket.open();
    const pcm = new ArrayBuffer(48);
    t.socket.receive(pcm);
    t.socket.receive({ type: 'state', value: 'thinking' });
    t.socket.receive({ type: 'interrupted' });
    t.socket.receive({ type: 'turn_complete' });
    expect(t.output.push).toHaveBeenCalledWith(pcm);
    expect(t.output.cue).toHaveBeenCalledWith('thinking');
    expect(t.output.interrupt).toHaveBeenCalledOnce();
    expect(t.output.endTurn).toHaveBeenCalledOnce();
  });

  it('forwards only valid control messages to the room', () => {
    const t = setup();
    t.session.start(TICKET);
    t.socket.open();
    t.socket.receive({
      type: 'transcript',
      speaker: 'candidate',
      text: 'Hola',
      turnId: 1,
      final: true,
    });
    t.socket.receive({ type: 'transcript', speaker: 'robot', text: 'x', turnId: 1, final: true });
    expect(t.events.filter((e) => e.type === 'server')).toHaveLength(1);
  });

  it('sends finish on request and reports the close', async () => {
    const t = setup();
    t.session.start(TICKET);
    t.socket.open();
    t.socket.receive({ type: 'ready', sessionId: 's', language: 'es', remainingSeconds: 900 });
    await flush();
    t.session.finish();
    expect(t.socket.controls().at(-1)).toEqual({ type: 'finish' });
    t.socket.receive({ type: 'closed', reason: 'candidate_finished' });
    expect(t.mic.stop).toHaveBeenCalled();
    t.socket.drop();
    expect(t.events.at(-1)).toEqual({ type: 'socket_closed' });
    // La despedida ya recibida no se corta al cerrar el socket.
    expect(t.output.interrupt).not.toHaveBeenCalled();
  });

  it('reports a mic failure after ready and closes the socket', async () => {
    const error = Object.assign(new Error('denied'), { name: 'NotAllowedError' });
    const t = setup({ micFails: error });
    t.session.start(TICKET);
    t.socket.open();
    t.socket.receive({ type: 'ready', sessionId: 's', language: 'es', remainingSeconds: 900 });
    await flush();
    expect(t.events).toContainEqual({ type: 'mic_failed', error: 'denied' });
    expect(t.socket.closed).toBe(true);
  });

  it('cleans up on dispose and emits nothing afterwards', async () => {
    const t = setup();
    t.session.start(TICKET);
    t.socket.open();
    t.socket.receive({ type: 'ready', sessionId: 's', language: 'es', remainingSeconds: 900 });
    await flush();
    const before = t.events.length;
    t.session.dispose();
    expect(t.socket.controls().at(-1)).toEqual({ type: 'stop' });
    expect(t.socket.closed).toBe(true);
    expect(t.mic.stop).toHaveBeenCalled();
    expect(t.output.interrupt).toHaveBeenCalled();
    t.socket.onclose?.({} as CloseEvent);
    expect(t.events).toHaveLength(before);
  });
});
