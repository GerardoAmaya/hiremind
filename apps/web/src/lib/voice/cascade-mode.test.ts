import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { BehavioralSession, type SocketLike } from './behavioral-session';
import { pickVoice, SpeechSynthesisTts, type BrowserTts, type SpeakHooks } from './browser-tts';
import type { MicFrame } from './microphone';
import { initialRoomState, roomReducer, type RoomEvent } from './room';
import { visemesForWord, type SpeechOutput } from './speech-output';
import { EnergyVad } from './vad';

// F7 · Modo cascada en la web con audio, VAD, voz y WebSocket simulados.

class FakeSocket implements SocketLike {
  binaryType: BinaryType = 'blob';
  readyState = 0;
  sent: (string | ArrayBuffer)[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent<ArrayBuffer | string>) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  send(data: string | ArrayBuffer) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }
  receive(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent<string>);
  }
  controls() {
    return this.sent
      .filter((d): d is string => typeof d === 'string')
      .map((d) => JSON.parse(d) as { type: string; event?: string });
  }
  binaryCount() {
    return this.sent.filter((d) => typeof d !== 'string').length;
  }
}

class FakeTts implements BrowserTts {
  readonly available = true;
  language: string | null = null;
  readonly spoken: string[] = [];
  readonly hooks: SpeakHooks[] = [];
  cancelled = 0;
  setLanguage(language: 'es' | 'en') {
    this.language = language;
  }
  speak(text: string, hooks: SpeakHooks) {
    this.spoken.push(text);
    this.hooks.push(hooks);
  }
  cancel() {
    this.cancelled++;
  }
}

function fakeOutput(): SpeechOutput & { articulate: Mock<(word: string, ms: number) => void> } {
  return {
    kind: 'audio',
    start: vi.fn(() => Promise.resolve()),
    push: vi.fn(),
    interrupt: vi.fn(),
    endTurn: vi.fn(),
    isPlaying: vi.fn(() => false),
    cue: vi.fn(),
    level: vi.fn(() => 0),
    articulate: vi.fn<(word: string, ms: number) => void>(),
    dispose: vi.fn(),
  };
}

const FRAME = new ArrayBuffer(1_280); // 40 ms de PCM 16 kHz
const flush = () => new Promise((r) => setTimeout(r, 0));

async function setup() {
  const socket = new FakeSocket();
  const output = fakeOutput();
  const tts = new FakeTts();
  const events: RoomEvent[] = [];
  let onFrame: ((frame: MicFrame) => void) | null = null;
  const session = new BehavioralSession({
    url: 'ws://voice.test/v1/voice',
    output,
    startMic: (cb) => {
      onFrame = cb;
      return Promise.resolve({ stop: vi.fn() });
    },
    onEvent: (e) => events.push(e),
    createSocket: () => socket,
    createTts: () => tts,
  });
  session.start('k'.repeat(48));
  socket.open();
  socket.receive({ type: 'engine', name: 'cascade', tts: 'browser', clientTurns: true });
  socket.receive({ type: 'ready', sessionId: 's', language: 'es', remainingSeconds: 600 });
  await flush();
  const frames = (rms: number, count: number) => {
    for (let i = 0; i < count; i++) onFrame?.({ pcm: FRAME, rms });
  };
  return { socket, output, tts, events, session, frames };
}

describe('BehavioralSession · cascade mode', () => {
  it('streams audio and marks turns with the local VAD (start/end)', async () => {
    const { socket, frames } = await setup();
    frames(0.001, 10); // silencio: aprende el piso de ruido
    frames(0.2, 10); // 400 ms de voz
    frames(0.001, 40); // 1,6 s de silencio
    expect(socket.controls().filter((m) => m.type === 'vad')).toEqual([
      { type: 'vad', event: 'start' },
      { type: 'vad', event: 'end' },
    ]);
    // El audio sigue viajando entero (grabación y respaldo del gateway).
    expect(socket.binaryCount()).toBe(60);
  });

  it('speaks `speak` phrases with the browser voice, lip-syncs and reports playback', async () => {
    const { socket, output, tts } = await setup();
    expect(tts.language).toBe('es');
    socket.receive({ type: 'speak', text: 'Hola, soy Lucía.' });
    socket.receive({ type: 'speak', text: '¿Empezamos?' });
    expect(tts.spoken).toEqual(['Hola, soy Lucía.', '¿Empezamos?']);
    tts.hooks[0]?.onWord?.('Hola', 280);
    expect(output.articulate).toHaveBeenCalledWith('Hola', 280);
    tts.hooks[0]?.onEnd();
    tts.hooks[1]?.onEnd();
    expect(socket.controls().filter((m) => m.type === 'playback')).toEqual([
      { type: 'playback', event: 'start' },
      { type: 'playback', event: 'end' },
    ]);
  });

  it('interrupted silences the browser voice', async () => {
    const { socket, tts, output } = await setup();
    socket.receive({ type: 'speak', text: 'Una frase larga.' });
    socket.receive({ type: 'interrupted' });
    expect(tts.cancelled).toBe(1);
    expect(output.interrupt).toHaveBeenCalled();
  });

  it('while the interviewer speaks, echo-level audio does not open a turn but loud speech does', async () => {
    const { socket, frames } = await setup();
    frames(0.004, 10);
    socket.receive({ type: 'speak', text: 'Pregunta en curso.' });
    frames(0.03, 10); // eco del altavoz: por encima del umbral normal, debajo del de barge-in
    expect(socket.controls().filter((m) => m.type === 'vad')).toEqual([]);
    frames(0.2, 10);
    expect(socket.controls().filter((m) => m.type === 'vad')).toEqual([
      { type: 'vad', event: 'start' },
    ]);
  });

  it('muting closes an open turn', async () => {
    const { socket, session, frames } = await setup();
    frames(0.2, 10);
    session.setMuted(true);
    expect(
      socket
        .controls()
        .filter((m) => m.type === 'vad')
        .map((m) => m.event),
    ).toEqual(['start', 'end']);
  });

  it('with Gemini Live there is no local VAD nor browser voice', async () => {
    const socket = new FakeSocket();
    const tts = new FakeTts();
    const mic: { onFrame: ((frame: MicFrame) => void) | null } = { onFrame: null };
    const session = new BehavioralSession({
      url: 'ws://voice.test',
      output: fakeOutput(),
      startMic: (cb) => {
        mic.onFrame = cb;
        return Promise.resolve({ stop: vi.fn() });
      },
      onEvent: () => undefined,
      createSocket: () => socket,
      createTts: () => tts,
    });
    session.start('k'.repeat(48));
    socket.open();
    socket.receive({ type: 'engine', name: 'gemini-live', tts: 'server', clientTurns: false });
    socket.receive({ type: 'ready', sessionId: 's', language: 'en', remainingSeconds: 600 });
    await flush();
    for (let i = 0; i < 20; i++) mic.onFrame?.({ pcm: FRAME, rms: 0.3 });
    socket.receive({ type: 'speak', text: 'ignored' });
    expect(socket.controls().filter((m) => m.type === 'vad')).toEqual([]);
    expect(tts.spoken).toEqual([]);
  });

  it('switching to the cascade mid-round flips the room into backup voice', () => {
    let state = roomReducer(initialRoomState, { type: 'connect' });
    state = roomReducer(state, {
      type: 'server',
      message: { type: 'engine', name: 'gemini-live', tts: 'server', clientTurns: false },
    });
    expect(state.engine).toBe('gemini-live');
    state = roomReducer(state, {
      type: 'server',
      message: { type: 'engine', name: 'cascade', tts: 'browser', clientTurns: true },
    });
    expect(state.engine).toBe('cascade');
    expect(roomReducer(state, { type: 'connect' }).engine).toBeNull();
  });
});

describe('EnergyVad', () => {
  it('ignores short clicks and keeps the turn open through short pauses', () => {
    const vad = new EnergyVad({ minSpeechMs: 160, hangoverMs: 400 });
    const run = (rms: number, n: number) =>
      Array.from({ length: n }, () => vad.push(rms, 40)).filter(Boolean);
    expect(run(0.2, 2)).toEqual([]); // 80 ms: clic
    expect(run(0.001, 5)).toEqual([]);
    expect(run(0.2, 5)).toEqual(['start']);
    expect(run(0.001, 5)).toEqual([]); // pausa de 200 ms
    expect(run(0.2, 2)).toEqual([]);
    expect(run(0.001, 10)).toEqual(['end']);
  });

  it('adapts to background noise', () => {
    const vad = new EnergyVad();
    for (let i = 0; i < 200; i++) vad.push(0.02, 40); // ventilador
    expect(Array.from({ length: 10 }, () => vad.push(0.025, 40)).filter(Boolean)).toEqual([]);
  });
});

describe('SpeechSynthesisTts', () => {
  class FakeUtterance {
    lang = '';
    voice: unknown = null;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onboundary: ((e: { name: string; charIndex: number; charLength?: number }) => void) | null =
      null;
    constructor(readonly text: string) {}
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function synth() {
    const spoken: FakeUtterance[] = [];
    return {
      spoken,
      api: {
        speak: (u: SpeechSynthesisUtterance) => spoken.push(u as unknown as FakeUtterance),
        cancel: vi.fn(),
        getVoices: () =>
          [
            { lang: 'en-US', localService: true, name: 'Samantha' },
            { lang: 'es-ES', localService: false, name: 'Google español' },
            { lang: 'es-MX', localService: true, name: 'Paulina' },
          ] as unknown as SpeechSynthesisVoice[],
      },
    };
  }

  it('picks a local voice of the language and reports words and the end once', () => {
    const { spoken, api } = synth();
    const tts = new SpeechSynthesisTts(
      api,
      FakeUtterance as unknown as typeof SpeechSynthesisUtterance,
    );
    tts.setLanguage('es');
    const words: string[] = [];
    const onEnd = vi.fn();
    tts.speak('Hola mundo', { onWord: (w) => words.push(w), onEnd });
    const u = spoken[0];
    expect(u?.lang).toBe('es-US');
    expect((u?.voice as { name: string }).name).toBe('Paulina');
    u?.onstart?.();
    u?.onboundary?.({ name: 'word', charIndex: 5, charLength: 5 });
    u?.onend?.();
    u?.onerror?.();
    expect(words).toEqual(['mundo']);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('simulates words when the voice emits no boundaries, and cancel silences callbacks', () => {
    const { spoken, api } = synth();
    const tts = new SpeechSynthesisTts(
      api,
      FakeUtterance as unknown as typeof SpeechSynthesisUtterance,
    );
    const words: string[] = [];
    const onEnd = vi.fn();
    tts.speak('uno dos', { onWord: (w) => words.push(w), onEnd });
    spoken[0]?.onstart?.();
    vi.advanceTimersByTime(1_000);
    expect(words).toEqual(['uno', 'dos']);
    tts.cancel();
    spoken[0]?.onend?.();
    expect(onEnd).not.toHaveBeenCalled();
    expect(api.cancel).toHaveBeenCalled();
  });

  it('without speech synthesis it keeps the pace and still ends', () => {
    const tts = new SpeechSynthesisTts(undefined, undefined);
    expect(tts.available).toBe(false);
    const onEnd = vi.fn();
    tts.speak('Hola', { onEnd });
    vi.advanceTimersByTime(399);
    expect(onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('pickVoice returns null when no voice matches', () => {
    expect(pickVoice([{ lang: 'fr-FR', localService: true, name: 'x' }], 'es')).toBeNull();
  });
});

describe('visemesForWord', () => {
  it('maps vowels and bilabials to TalkingHead visemes', () => {
    expect(visemesForWord('Mamá')).toEqual(['viseme_PP', 'viseme_aa', 'viseme_PP', 'viseme_aa']);
    expect(visemesForWord('sí')).toEqual(['viseme_I']);
    expect(visemesForWord('xyz')).toEqual(['viseme_I']);
    expect(visemesForWord('hmm')).toEqual(['viseme_PP', 'viseme_PP']);
    expect(visemesForWord('tsk')).toEqual(['viseme_aa']);
  });
});
