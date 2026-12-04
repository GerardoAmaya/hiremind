import type { ClientControlMessage, EngineMessage, Language } from '@hiremind/shared';
import { SpeechSynthesisTts, type BrowserTts } from './browser-tts';
import { CascadeVoice } from './cascade-voice';
import { micErrorKind } from './mic-check';
import type { MicCapture, MicFrame } from './microphone';
import { encodeControl, parseServerMessage } from './protocol';
import type { RoomEvent } from './room';
import type { SpeechOutput } from './speech-output';
import { EnergyVad } from './vad';

/** Lo que usamos de WebSocket (inyectable para probar sin red). */
export interface SocketLike {
  binaryType: BinaryType;
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent<ArrayBuffer | string>) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  send(data: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
}

const OPEN = 1;

export interface BehavioralSessionDeps {
  /** URL completa del WebSocket del gateway (sin ticket: el ticket va en el primer mensaje). */
  readonly url: string;
  readonly output: SpeechOutput;
  readonly startMic: (onFrame: (frame: MicFrame) => void) => Promise<MicCapture>;
  readonly onEvent: (event: RoomEvent) => void;
  readonly createSocket?: (url: string) => SocketLike;
  /** F7 · Voz del navegador para la cascada (inyectable en los tests). */
  readonly createTts?: () => BrowserTts;
}

/**
 * Una sesión de voz de la ronda conductual: abre el WebSocket, manda `start {ticket}` como primer
 * mensaje, abre el micrófono solo tras `ready`, reproduce el audio del entrevistador y traduce cada
 * mensaje del gateway en un evento para el reducer de la sala (room.ts).
 * Silenciar deja el micrófono abierto pero no envía nada; no termina la ronda.
 *
 * F7 · Si el gateway anuncia la cascada (`engine` con `clientTurns`), además marca los turnos con
 * un VAD local (`vad start/end`) y, con `tts: 'browser'`, dice las frases `speak` con la voz del
 * navegador y avisa cuándo terminó de sonar (`playback end`). La sala se ve igual.
 */
export class BehavioralSession {
  private socket: SocketLike | null = null;
  private mic: MicCapture | null = null;
  private muted = false;
  private disposed = false;
  private level = 0;
  private engine: EngineMessage | null = null;
  private language: Language | null = null;
  private readonly vad = new EnergyVad();
  private tts: BrowserTts | null = null;
  private voice: CascadeVoice | null = null;

  constructor(private readonly deps: BehavioralSessionDeps) {}

  start(ticket: string): void {
    const create = this.deps.createSocket ?? ((url: string) => new WebSocket(url) as SocketLike);
    const socket = create(this.deps.url);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;

    socket.onopen = () => {
      if (this.disposed) return;
      this.send({ type: 'start', ticket });
      this.emit({ type: 'socket_open' });
    };
    socket.onmessage = (event) => {
      if (this.disposed) return;
      if (typeof event.data === 'string') {
        this.onControl(event.data);
      } else {
        this.deps.output.push(event.data);
      }
    };
    socket.onclose = () => {
      // Solo el micrófono: lo ya recibido (p. ej. la despedida) termina de sonar.
      this.releaseMic();
      this.emit({ type: 'socket_closed' });
    };
    socket.onerror = () => {
      // El cierre llega después por onclose; no hay detalle útil que mostrar aquí.
    };
  }

  /** El candidato pulsó "Terminar": el gateway cierra la ronda y responde `closed`. */
  finish(): void {
    this.send({ type: 'finish' });
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.level = 0;
      // Silenciar cierra el turno que estuviera abierto.
      const event = this.vad.cut();
      if (event) this.send({ type: 'vad', event });
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** Nivel del micrófono [0, 1] para el medidor (0 si está silenciado). */
  micLevel(): number {
    return this.muted ? 0 : this.level;
  }

  /** Cierra todo sin emitir más eventos (desmontar, ocultar la página). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.socket && this.socket.readyState === OPEN) this.send({ type: 'stop' });
    this.socket?.close(1000, 'client_closed');
    this.socket = null;
    this.releaseAudio();
  }

  private onControl(raw: string): void {
    const message = parseServerMessage(raw);
    if (!message) return; // Desconocido o inválido: se ignora.
    switch (message.type) {
      case 'ready':
        this.tts?.setLanguage(message.language);
        this.language = message.language;
        void this.openMic();
        break;
      case 'engine':
        this.onEngine(message);
        break;
      case 'speak':
        this.voice?.speak(message.text);
        break;
      case 'interrupted':
        this.deps.output.interrupt();
        this.voice?.interrupt();
        break;
      case 'turn_complete':
        this.deps.output.endTurn();
        break;
      case 'state':
        this.deps.output.cue(message.value);
        break;
      case 'closed':
        this.releaseMic();
        break;
      case 'error':
        if (message.code !== 'bad_message') this.releaseMic();
        break;
      case 'transcript':
      case 'time':
      case 'show_code':
      case 'show_evidence':
        break;
    }
    this.emit({ type: 'server', message });
  }

  /** Motor activo (llega antes de `ready` y otra vez si el gateway cambia de motor). */
  private onEngine(message: EngineMessage): void {
    this.engine = message;
    if (message.tts === 'browser') {
      if (!this.voice) {
        this.tts ??= (this.deps.createTts ?? (() => new SpeechSynthesisTts()))();
        if (this.language) this.tts.setLanguage(this.language);
        this.voice = new CascadeVoice(this.tts, this.deps.output, (event) => {
          this.send({ type: 'playback', event });
        });
      }
    } else {
      this.voice?.interrupt();
      this.voice = null;
    }
    if (!message.clientTurns) this.vad.cut();
  }

  private async openMic(): Promise<void> {
    try {
      const mic = await this.deps.startMic(({ pcm, rms }) => {
        this.level = Math.min(1, rms * 6);
        if (this.muted || this.disposed) return;
        if (this.socket?.readyState !== OPEN) return;
        this.socket.send(pcm);
        if (this.engine?.clientTurns) {
          // PCM 16-bit a 16 kHz: 32 bytes por milisegundo.
          const event = this.vad.push(rms, pcm.byteLength / 32, {
            ttsPlaying: this.voice?.isSpeaking() ?? false,
          });
          if (event) this.send({ type: 'vad', event });
        }
      });
      if (this.disposed) {
        mic.stop();
        return;
      }
      this.mic = mic;
    } catch (error) {
      this.emit({ type: 'mic_failed', error: micErrorKind(error) });
      this.dispose();
    }
  }

  private send(message: ClientControlMessage): void {
    if (this.socket?.readyState === OPEN) this.socket.send(encodeControl(message));
  }

  private emit(event: RoomEvent): void {
    if (!this.disposed) this.deps.onEvent(event);
  }

  private releaseMic(): void {
    this.mic?.stop();
    this.mic = null;
    this.level = 0;
  }

  private releaseAudio(): void {
    this.releaseMic();
    this.deps.output.interrupt();
    this.voice?.interrupt();
    this.voice = null;
  }
}
