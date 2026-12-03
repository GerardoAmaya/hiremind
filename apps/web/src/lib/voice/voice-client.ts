import {
  serverMessageSchema,
  type Language,
  type ServerMessage,
  type Speaker,
} from '@hiremind/shared';
import { TurnLatencyTracker, type LatencySummary } from './latency';
import { startMicrophone, type MicCapture } from './microphone';
import type { SpeechOutput } from './speech-output';

export type VoiceStatus = 'idle' | 'connecting' | 'live' | 'ended' | 'error';

export interface TranscriptLine {
  readonly id: number;
  readonly speaker: Speaker;
  readonly text: string;
}

export interface VoiceClientCallbacks {
  onStatus(status: VoiceStatus, error?: string): void;
  onTranscript(lines: readonly TranscriptLine[]): void;
  onLatency(summary: LatencySummary): void;
}

const ERROR_TEXT: Record<Extract<ServerMessage, { type: 'error' }>['code'], string> = {
  bad_message: 'La conexión envió un mensaje inválido.',
  provider_unavailable: 'El servicio de voz no está disponible. Intenta de nuevo en unos minutos.',
  quota_exceeded: 'Se agotó la cuota de voz de hoy. La entrevista se puede reprogramar.',
  session_limit: 'Se alcanzó el tiempo máximo de la sesión.',
};

/** Orquesta micrófono -> gateway -> salida de voz, y mide la latencia por turno. */
export class VoiceClient {
  private ws: WebSocket | null = null;
  private mic: MicCapture | null = null;
  private readonly tracker = new TurnLatencyTracker();
  private lines: TranscriptLine[] = [];
  private nextLineId = 0;
  private status: VoiceStatus = 'idle';

  constructor(
    private readonly url: string,
    private readonly output: SpeechOutput,
    private readonly callbacks: VoiceClientCallbacks,
  ) {}

  async start(language: Language): Promise<void> {
    this.setStatus('connecting');
    await this.output.start();

    const ws = new WebSocket(this.url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'start', language }));
    };
    ws.onmessage = (event: MessageEvent<ArrayBuffer | string>) => {
      if (typeof event.data === 'string') {
        void this.onControl(event.data);
      } else {
        this.onAudio(event.data);
      }
    };
    ws.onclose = () => {
      this.teardown();
      if (this.status !== 'error') this.setStatus('ended');
    };
    ws.onerror = () => {
      this.setStatus('error', 'No se pudo conectar con el gateway de voz.');
    };
  }

  stop(): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'stop' }));
    }
    this.ws?.close();
    this.teardown();
    if (this.status !== 'error') this.setStatus('ended');
  }

  private async onControl(raw: string): Promise<void> {
    let parsed: ServerMessage;
    try {
      parsed = serverMessageSchema.parse(JSON.parse(raw));
    } catch {
      return; // Mensaje desconocido: se ignora.
    }
    switch (parsed.type) {
      case 'ready':
        await this.openMic();
        this.setStatus('live');
        return;
      case 'transcript':
        this.appendTranscript(parsed.speaker, parsed.text);
        return;
      case 'interrupted':
        this.output.interrupt();
        this.tracker.onModelTurnEnd();
        return;
      case 'turn_complete':
        this.output.endTurn();
        this.tracker.onModelTurnEnd();
        return;
      case 'error':
        this.setStatus('error', ERROR_TEXT[parsed.code]);
        return;
      case 'closed':
        return;
    }
  }

  private onAudio(pcm: ArrayBuffer): void {
    const latency = this.tracker.onModelAudio(performance.now());
    if (latency !== null) this.callbacks.onLatency(this.tracker.summary());
    this.output.push(pcm);
  }

  private async openMic(): Promise<void> {
    try {
      this.mic = await startMicrophone(({ pcm, rms }) => {
        this.tracker.onMicFrame(rms, performance.now(), this.output.isPlaying());
        if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(pcm);
      });
    } catch {
      this.setStatus('error', 'No hay acceso al micrófono. Revisa los permisos del navegador.');
      this.stop();
    }
  }

  private appendTranscript(speaker: Speaker, text: string): void {
    const last = this.lines.at(-1);
    if (last?.speaker === speaker) {
      this.lines = [...this.lines.slice(0, -1), { ...last, text: last.text + text }];
    } else {
      this.lines = [...this.lines, { id: this.nextLineId++, speaker, text: text.trimStart() }];
    }
    this.callbacks.onTranscript(this.lines);
  }

  private teardown(): void {
    this.mic?.stop();
    this.mic = null;
    this.output.interrupt();
  }

  private setStatus(status: VoiceStatus, error?: string): void {
    this.status = status;
    this.callbacks.onStatus(status, error);
  }
}
