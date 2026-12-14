import { randomUUID } from 'node:crypto';
import {
  END_INTERVIEW_TOOL,
  endInterviewToolDescription,
  SHOW_CODE_PARAMETERS,
  SHOW_EVIDENCE_PARAMETERS,
  showCodeToolDescription,
  showEvidenceToolDescription,
  voiceEngineSwitchNote,
  voiceKickoffNote,
  voiceWrapUpNote,
  type VoiceEvent,
  type VoiceProvider,
  type VoiceSession,
  type VoiceSessionOptions,
  type VoiceToolDeclaration,
} from '@hiremind/ai';
import {
  VOICE_MAX_REPORTED_DURATION_MS,
  DEMO_LIVE_ROUND_SECONDS,
  clientControlMessageSchema,
  DEFENSE_HIGHLIGHTS_MAX,
  SHOW_CODE_TOOL,
  SHOW_EVIDENCE_TOOL,
  type DefenseHighlightInput,
  VOICE_INPUT_SAMPLE_RATE,
  VOICE_MAX_AUDIO_FRAME_BYTES,
  VOICE_MAX_CONTROL_MESSAGE_BYTES,
  type InterviewerState,
  type ServerMessage,
  type VoiceCompleteRequest,
  type VoiceEndReason,
  type VoiceRedeemResponse,
} from '@hiremind/shared';
import { checkHighlight } from '../defense/highlight-guard.js';
import { capabilitiesOf, type VoiceEngineSelector } from '../engine/engine-selector.js';
import {
  InternalApiError,
  InternalApiUnauthorizedError,
  type InternalApiClient,
} from '../internal-api/internal-api.client.js';
import type { AudioEncoder } from '../recording/audio-encoder.js';
import type { RecordingStore } from '../recording/recording-store.js';
import { RECORDING_SAMPLE_RATE, RecordingTimeline } from '../recording/timeline.js';
import { captureUnexpected } from '../observability/sentry.js';
import { LatencyMeter } from '../session/latency.js';
import { SpeechDetector } from '../session/speech-detector.js';
import { TranscriptAggregator, type TranscriptMessage } from '../session/transcript-aggregator.js';

/** Lo mínimo que necesitamos de un WebSocket (permite probar sin red). */
export interface ClientSocket {
  send(data: string | Buffer): void;
  close(code?: number, reason?: string): void;
}

export interface ConnectionLogger {
  log(message: string): void;
  warn(message: string): void;
}

export interface ConnectionDeps {
  /** F7 · Motores de voz en orden (Gemini Live, cascada) con sus cortacircuitos. */
  readonly engines: VoiceEngineSelector;
  readonly internalApi: InternalApiClient;
  readonly encoder: AudioEncoder;
  readonly store: RecordingStore;
  readonly logger: ConnectionLogger;
  readonly now?: () => number;
}

export interface ConnectionConfig {
  /** VOICE_MAX_SESSION_SECONDS: acota el `maxSeconds` que devuelve la API. */
  readonly maxSessionSeconds: number;
  /** Espera máxima del primer mensaje `start`. */
  readonly startTimeoutMs?: number;
  /** Sin mensajes del navegador durante este tiempo, la sesión se da por caída. */
  readonly idleTimeoutMs?: number;
  /** Segundos restantes en los que se le pide al modelo empezar a cerrar. */
  readonly wrapUpSeconds?: number;
  /** Tras `end_interview`: silencio del entrevistador que damos por despedida terminada. */
  readonly farewellGraceMs?: number;
  /** Tras `end_interview`: espera máxima antes de colgar pase lo que pase. */
  readonly farewellMaxMs?: number;
  /** Margen para fragmentos tardíos de la transcripción del candidato. */
  readonly candidateCloseGraceMs?: number;
  /** Turnos: 'manual' (el gateway marca inicio/fin del habla) o 'provider' (VAD del proveedor). */
  readonly turnDetection?: 'manual' | 'provider';
  /** Modo manual: silencio que cierra el turno del candidato. */
  readonly turnHangoverMs?: number;
  /** Modo manual: audio previo que se reenvía al detectar habla (no perder la primera sílaba). */
  readonly turnPreRollMs?: number;
}

type Phase = 'awaiting_start' | 'redeeming' | 'connecting' | 'active' | 'closed';
type ErrorCode = Extract<ServerMessage, { type: 'error' }>['code'];

// Códigos de cierre de aplicación (4000-4999).
export const CLOSE_NORMAL = 1000;
export const CLOSE_BAD_MESSAGE = 4400;
export const CLOSE_UNAUTHORIZED = 4401;
export const CLOSE_TIMEOUT = 4408;
export const CLOSE_PROVIDER = 4503;

// La ronda más larga (conductual o entrevista técnica) más un minuto de holgura.
const MAX_REPORTED_DURATION_MS = VOICE_MAX_REPORTED_DURATION_MS;
// La grabación guarda hasta 60 s más que el límite (despedida en curso, desfase de reproducción).
const RECORDING_SLACK_MS = 60_000;
/** Espera máxima del socket abierto mientras se guarda la grabación al terminar la ronda. */
export const RECORDING_CLOSE_WAIT_MS = 25_000;
// Margen tras el último audio del entrevistador antes de colgar.
const PLAYBACK_MARGIN_MS = 500;
// Voz del navegador (cascada): duración estimada de una frase si el navegador no avisa del fin.
const BROWSER_TTS_MS_PER_CHAR = 70;
const BROWSER_TTS_MIN_MS = 400;

/**
 * Maneja UNA conexión del navegador durante una ronda de voz (conductual o, en F6, defensa):
 * 1. espera `start {ticket}` y lo canjea con la API (firma HMAC);
 * 2. abre la sesión del proveedor con el prompt que armó la API;
 * 3. reenvía audio, arma subtítulos y estados, mide latencias, controla el tiempo y graba;
 * 4. al terminar sube la grabación y reporta la sesión a la API exactamente una vez.
 * Nunca registra el ticket, el prompt ni el texto de la transcripción.
 */
export class VoiceConnectionHandler {
  private readonly connectionId = randomUUID();
  private readonly now: () => number;
  private readonly cfg: Required<ConnectionConfig>;

  private phase: Phase = 'awaiting_start';
  private socketClosed = false;
  private abortReason: VoiceEndReason | undefined;
  private redeem: VoiceRedeemResponse | undefined;
  private session: VoiceSession | undefined;
  // F7 · Motor activo, generación de su sesión (descarta eventos de una sesión ya reemplazada)
  // y modelo del primer motor (si hubo cambio a mitad de la ronda).
  private engine: VoiceProvider | undefined;
  private firstEngineModel: string | undefined;
  private sessionGen = 0;
  private switching = false;
  private sessionOptions: VoiceSessionOptions | undefined;
  // Cascada: el navegador marca los turnos (`vad`) y avisa el fin de la voz sintetizada.
  private clientVadSeen = false;
  private browserSpeechEndMs = 0;
  private farewellEndTimer: NodeJS.Timeout | undefined;
  private limitMs = 0;
  private startedAt = 0;
  private lastInboundAt: number;

  private timeline: RecordingTimeline | undefined;
  private readonly detector = new SpeechDetector();
  // Modo manual: detector de turnos (margen largo, umbral adaptativo) y audio previo al habla.
  private readonly turnDetector: SpeechDetector;
  private candidateActive = false;
  private preRoll: Buffer[] = [];
  private preRollBytes = 0;
  private readonly latency = new LatencyMeter();
  private readonly transcript = new TranscriptAggregator();

  private state: InterviewerState | undefined;
  private interviewerSpeaking = false;
  private interviewerTurnStartMs = 0;
  private candidateSpeechStartMs: number | undefined;
  private pendingSpeechEndMs: number | undefined;
  private wrapUpSent = false;
  private nextTimeMark = 0;
  private endRequested = false;
  private farewellTriggered = false;
  /**
   * La despedida ya terminó (turno completo tras `end_interview`). Lo que el modelo genere después
   * no es parte de la entrevista: a veces reacciona a la respuesta de la función y vuelve a saludar.
   */
  private farewellTurnDone = false;
  /** Ya se descartó audio posterior a la despedida: su transcripción tampoco se guarda. */
  private afterFarewellOutput = false;
  // F6 · Resaltados relayados al navegador (línea de tiempo de la repetición).
  private readonly highlights: DefenseHighlightInput[] = [];

  private readonly timers = new Set<NodeJS.Timeout>();
  private startTimer: NodeJS.Timeout | undefined;
  private listeningTimer: NodeJS.Timeout | undefined;
  private candidateCloseTimer: NodeJS.Timeout | undefined;
  private farewellGraceTimer: NodeJS.Timeout | undefined;

  /** Se resuelve cuando la sesión terminó y se reportó (o no había nada que reportar). */
  done: Promise<void> = Promise.resolve();

  constructor(
    private readonly socket: ClientSocket,
    private readonly deps: ConnectionDeps,
    config: ConnectionConfig,
  ) {
    this.now = deps.now ?? Date.now;
    this.cfg = {
      maxSessionSeconds: config.maxSessionSeconds,
      startTimeoutMs: config.startTimeoutMs ?? 10_000,
      idleTimeoutMs: config.idleTimeoutMs ?? 120_000,
      wrapUpSeconds: config.wrapUpSeconds ?? 90,
      farewellGraceMs: config.farewellGraceMs ?? 3_000,
      farewellMaxMs: config.farewellMaxMs ?? 20_000,
      candidateCloseGraceMs: config.candidateCloseGraceMs ?? 800,
      turnDetection: config.turnDetection ?? 'provider',
      turnHangoverMs: config.turnHangoverMs ?? 1300,
      turnPreRollMs: config.turnPreRollMs ?? 300,
    };
    this.turnDetector = new SpeechDetector({
      adaptive: true,
      hangoverMs: this.cfg.turnHangoverMs,
      minSpeechMs: 160,
    });
    this.lastInboundAt = this.now();
    this.startTimer = this.after(this.cfg.startTimeoutMs, () => {
      if (this.phase === 'awaiting_start')
        this.reject('bad_message', 'Start timeout', CLOSE_TIMEOUT);
    });
  }

  /** Id para logs: el de la sesión de voz cuando existe; antes, uno aleatorio de la conexión. */
  get sessionId(): string {
    return this.redeem?.voiceSessionId ?? this.connectionId;
  }

  async onMessage(data: Buffer, isBinary: boolean): Promise<void> {
    if (this.phase === 'closed') return;
    this.lastInboundAt = this.now();
    if (isBinary) {
      this.onAudio(data);
      return;
    }
    await this.onControl(data);
  }

  /** El navegador cerró el socket. */
  onSocketClosed(): void {
    if (this.socketClosed) return;
    this.socketClosed = true;
    switch (this.phase) {
      case 'awaiting_start':
        this.phase = 'closed';
        this.clearTimers();
        return;
      case 'redeeming':
      case 'connecting':
        // Se resuelve al terminar el canje o la conexión (puede que ya exista la sesión).
        this.abortReason ??= 'disconnected';
        return;
      case 'active':
        this.end('disconnected', CLOSE_NORMAL);
        return;
      case 'closed':
        return;
    }
  }

  // -------------------------------------------------------------------------------------------
  // Entrada del navegador
  // -------------------------------------------------------------------------------------------

  private onAudio(data: Buffer): void {
    // PCM 16-bit: longitud par y acotada.
    if (data.length === 0 || data.length > VOICE_MAX_AUDIO_FRAME_BYTES || data.length % 2 !== 0) {
      this.badMessage('Invalid audio frame');
      return;
    }
    // Audio antes de `ready`: se descarta.
    if (this.phase !== 'active' || !this.session) return;

    const t = this.elapsed();
    this.timeline?.addCandidate(data, t);
    const clientTurns = this.clientTurns();
    if (clientTurns && this.clientVadSeen) {
      this.forwardClientTurns(data);
    } else if (clientTurns || this.cfg.turnDetection === 'manual') {
      // La cascada necesita turnos marcados: mientras el navegador no mande `vad`, los marca el
      // detector del gateway.
      this.forwardManual(data, t);
    } else {
      this.session.sendAudio(data);
    }
    for (const event of this.detector.push(data, t)) {
      if (event.type === 'speech_start') {
        this.candidateSpeechStartMs = event.atMs;
      } else {
        this.pendingSpeechEndMs = event.atMs;
        if (!this.interviewerSpeaking) this.setState('thinking');
      }
    }
  }

  private async onControl(data: Buffer): Promise<void> {
    if (data.length > VOICE_MAX_CONTROL_MESSAGE_BYTES) {
      this.badMessage('Message too large');
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(data.toString('utf8'));
    } catch {
      this.badMessage('Invalid JSON');
      return;
    }
    const parsed = clientControlMessageSchema.safeParse(json);
    if (!parsed.success) {
      this.badMessage('Unknown message');
      return;
    }
    const message = parsed.data;

    if (this.phase === 'awaiting_start') {
      if (message.type !== 'start') {
        this.badMessage('Expected start');
        return;
      }
      await this.start(message.ticket);
      return;
    }

    switch (message.type) {
      case 'start':
        this.badMessage('Session already started');
        return;
      case 'stop':
        if (this.phase === 'active') this.session?.endAudio();
        return;
      case 'finish':
        if (this.phase === 'active') this.end('candidate_finished', CLOSE_NORMAL);
        else this.abortReason ??= 'candidate_finished';
        return;
      case 'vad':
        this.onClientVad(message.event);
        return;
      case 'playback':
        if (message.event === 'end') this.onBrowserPlaybackEnd();
        return;
    }
  }

  // -------------------------------------------------------------------------------------------
  // Arranque: canje del ticket y conexión con el proveedor
  // -------------------------------------------------------------------------------------------

  private async start(ticket: string): Promise<void> {
    this.cancel(this.startTimer);
    this.phase = 'redeeming';
    let redeem: VoiceRedeemResponse;
    try {
      redeem = await this.deps.internalApi.redeem(ticket);
    } catch (error) {
      if (error instanceof InternalApiUnauthorizedError) {
        this.deps.logger.warn(`voice connection ${this.connectionId} ticket rejected`);
        this.reject('unauthorized', 'Invalid or expired ticket', CLOSE_UNAUTHORIZED);
      } else if (error instanceof InternalApiError && error.status === 409) {
        // F8: la API rechazó la sesión por su tope (p. ej. la ronda en vivo de la demo ya se usó).
        this.deps.logger.warn(`voice connection ${this.connectionId} session limit reached`);
        this.reject('session_limit', 'No live sessions left', CLOSE_UNAUTHORIZED);
      } else {
        this.deps.logger.warn(
          `voice connection ${this.connectionId} redeem failed: ${error instanceof Error ? error.name : 'UnknownError'}`,
        );
        captureUnexpected(error);
        this.reject('provider_unavailable', 'Voice service unavailable', CLOSE_PROVIDER);
      }
      return;
    }

    this.redeem = redeem;
    // F8: una sesión de demo pública nunca pasa de su tope propio (ni del de la plataforma),
    // aunque la API devolviera un maxSeconds mayor por error.
    const demoCapSeconds =
      redeem.demo === undefined
        ? Number.POSITIVE_INFINITY
        : Math.min(redeem.demo.maxSeconds, DEMO_LIVE_ROUND_SECONDS);
    this.limitMs = Math.min(redeem.maxSeconds, this.cfg.maxSessionSeconds, demoCapSeconds) * 1000;
    this.timeline = new RecordingTimeline(this.limitMs + RECORDING_SLACK_MS);
    // A partir de aquí la sesión existe en la API: todo camino termina en `end` (un reporte).
    this.startedAt = this.now();
    const abortedEarly = this.pendingAbort();
    if (abortedEarly) {
      this.end(abortedEarly, CLOSE_NORMAL);
      return;
    }

    this.phase = 'connecting';
    let session: VoiceSession;
    this.sessionOptions = {
      language: redeem.language,
      systemInstruction: redeem.systemPrompt,
      voiceName: redeem.voiceName,
      tools: toolsFor(redeem),
      transcription: { input: true, output: true },
      turnDetection: this.cfg.turnDetection,
    };
    try {
      const gen = ++this.sessionGen;
      const connected = await this.deps.engines.connect(this.sessionOptions, (_provider, event) => {
        if (gen === this.sessionGen) this.onProviderEvent(event);
      });
      session = connected.session;
      this.engine = connected.provider;
      this.firstEngineModel = connected.provider.model;
    } catch {
      this.send({
        type: 'error',
        code: 'provider_unavailable',
        message: 'Voice provider unavailable',
      });
      this.end('provider_error', CLOSE_PROVIDER);
      return;
    }
    this.session = session;
    // El socket pudo cerrarse (o pedirse terminar) mientras conectábamos.
    const aborted = this.pendingAbort();
    if (aborted) {
      this.end(aborted, CLOSE_NORMAL);
      return;
    }

    this.phase = 'active';
    // La sesión empieza ahora: todos los tiempos (subtítulos, grabación) son relativos a este punto.
    this.startedAt = this.now();
    const remainingSeconds = Math.floor(this.limitMs / 1000);
    this.nextTimeMark = nextTimeMark(remainingSeconds);
    this.sendEngine();
    this.send({
      type: 'ready',
      sessionId: redeem.voiceSessionId,
      language: redeem.language,
      remainingSeconds,
    });
    this.setState('thinking');
    session.sendText(
      voiceKickoffNote.render({ language: redeem.language, resumed: redeem.resumed }),
      {
        respond: true,
      },
    );
    this.every(1_000, () => {
      this.tick();
    });
    this.after(this.limitMs, () => {
      this.end('time_limit', CLOSE_NORMAL);
    });
    this.every(Math.min(5_000, this.cfg.idleTimeoutMs), () => {
      if (this.now() - this.lastInboundAt >= this.cfg.idleTimeoutMs) {
        this.end('disconnected', CLOSE_TIMEOUT);
      }
    });
    this.deps.logger.log(
      `voice session ${redeem.voiceSessionId} started provider=${this.engineName()} limit=${remainingSeconds}s resumed=${String(redeem.resumed)}`,
    );
  }

  // -------------------------------------------------------------------------------------------
  // Eventos del proveedor
  // -------------------------------------------------------------------------------------------

  private onProviderEvent(event: VoiceEvent): void {
    // Antes de `ready` el arranque decide; después de cerrar, nada importa.
    if (this.phase !== 'active') return;
    switch (event.type) {
      case 'audio':
        this.onInterviewerAudio(event.pcm24k);
        return;
      case 'speak':
        this.onInterviewerSpeak(event.text);
        return;
      case 'transcript':
        this.onTranscript(event.speaker, event.text);
        return;
      case 'tool_call':
        this.onToolCall(event.id, event.name, event.args);
        return;
      case 'interrupted':
        this.onInterrupted();
        return;
      case 'turn_complete':
        this.onTurnComplete();
        return;
      case 'error':
        this.onEngineFailure(event.kind);
        return;
      case 'closed':
        // El proveedor cerró por su cuenta (nosotros no lo cerramos: seguimos activos).
        this.onEngineFailure('provider_unavailable');
        return;
    }
  }

  // -------------------------------------------------------------------------------------------
  // F7 · Cambio de motor (Gemini Live -> cascada) a mitad de la ronda
  // -------------------------------------------------------------------------------------------

  /**
   * El motor activo falló (429/cuota, error o cierre inesperado). Se anota en su cortacircuitos
   * y, si hay otro motor disponible y no estamos despidiéndonos, se cambia sin cortar la sala:
   * misma sesión, mismo reloj, misma transcripción y grabación. Si no, se termina como antes
   * (`provider_error`: el candidato puede reconectar).
   */
  private onEngineFailure(kind: 'quota_exceeded' | 'provider_unavailable'): void {
    const failed = this.engine;
    if (failed) {
      this.deps.engines.reportFailure(failed, kind === 'quota_exceeded' ? 'quota' : 'failure');
    }
    if (this.switching) return;
    if (!failed || this.endRequested || !this.deps.engines.hasAlternative(failed)) {
      this.failWith(kind);
      return;
    }
    void this.failover(failed, kind);
  }

  private failWith(kind: 'quota_exceeded' | 'provider_unavailable'): void {
    this.send({
      type: 'error',
      code: kind,
      message: kind === 'quota_exceeded' ? 'Voice quota exhausted' : 'Voice provider unavailable',
    });
    this.end('provider_error', CLOSE_PROVIDER);
  }

  private async failover(
    failed: VoiceProvider,
    kind: 'quota_exceeded' | 'provider_unavailable',
  ): Promise<void> {
    const options = this.sessionOptions;
    const redeem = this.redeem;
    if (!options || !redeem) {
      this.failWith(kind);
      return;
    }
    this.switching = true;
    // Desde aquí los eventos de la sesión vieja se descartan.
    const gen = ++this.sessionGen;
    const old = this.session;
    this.session = undefined;
    old?.close();

    const t = this.elapsed();
    if (this.interviewerSpeaking) {
      this.send({ type: 'interrupted' });
      this.timeline?.interrupt(t);
    }
    this.interviewerSpeaking = false;
    this.candidateActive = false;
    this.preRoll = [];
    this.preRollBytes = 0;
    this.browserSpeechEndMs = 0;
    this.cancel(this.listeningTimer);
    this.cancel(this.candidateCloseTimer);
    this.candidateCloseTimer = undefined;
    // Los turnos abiertos se cierran: el motor nuevo los recibe como historial.
    for (const message of this.transcript.closeAll()) this.send(message);
    this.setState('thinking');
    const history = this.transcript
      .segments()
      .map((segment) => ({ speaker: segment.speaker, text: segment.text }));

    let connected: { provider: VoiceProvider; session: VoiceSession };
    try {
      connected = await this.deps.engines.connect(
        { ...options, history },
        (_provider, event) => {
          if (gen === this.sessionGen) this.onProviderEvent(event);
        },
        failed,
      );
    } catch {
      this.switching = false;
      if (this.phase === 'active') this.failWith(kind);
      return;
    }
    if (this.phase !== 'active' || gen !== this.sessionGen) {
      connected.session.close();
      return;
    }
    this.switching = false;
    this.engine = connected.provider;
    this.session = connected.session;
    this.deps.logger.log(
      `voice session ${this.sessionId} engine failover from=${failed.name} to=${connected.provider.name} reason=${kind} atMs=${String(Math.round(t))}`,
    );
    this.sendEngine();
    connected.session.sendText(voiceEngineSwitchNote.render({ language: redeem.language }), {
      respond: true,
    });
  }

  private sendEngine(): void {
    const engine = this.engine;
    if (!engine) return;
    const caps = capabilitiesOf(engine);
    this.send({ type: 'engine', name: engine.name, tts: caps.tts, clientTurns: caps.clientTurns });
  }

  private engineName(): VoiceProvider['name'] {
    return (this.engine ?? this.deps.engines.primary).name;
  }

  private clientTurns(): boolean {
    return this.engine !== undefined && capabilitiesOf(this.engine).clientTurns;
  }

  private browserTts(): boolean {
    return this.engine !== undefined && capabilitiesOf(this.engine).tts === 'browser';
  }

  /** Cascada: el navegador marca inicio / fin del habla (VAD local o pulsar para hablar). */
  private onClientVad(event: 'start' | 'end'): void {
    const session = this.session;
    if (this.phase !== 'active' || !session || !this.clientTurns()) return;
    this.clientVadSeen = true;
    const t = this.elapsed();
    if (event === 'start') {
      if (this.candidateActive) return;
      this.candidateActive = true;
      this.candidateSpeechStartMs = t;
      session.activityStart();
      for (const frame of this.preRoll) session.sendAudio(frame);
      this.preRoll = [];
      this.preRollBytes = 0;
      return;
    }
    if (!this.candidateActive) return;
    this.candidateActive = false;
    session.activityEnd();
    this.pendingSpeechEndMs = t;
    if (!this.interviewerSpeaking) this.setState('thinking');
  }

  private forwardClientTurns(data: Buffer): void {
    if (this.candidateActive) {
      this.session?.sendAudio(data);
      return;
    }
    this.keepPreRoll(data);
  }

  /** Cascada con voz del navegador: frase para sintetizar allá (y estimación de su duración). */
  private onInterviewerSpeak(text: string): void {
    if (this.farewellTurnDone) {
      this.afterFarewellOutput = true;
      return;
    }
    this.send({ type: 'speak', text });
    const t = this.elapsed();
    if (!this.interviewerSpeaking) this.beginInterviewerTurn(t);
    this.browserSpeechEndMs =
      Math.max(this.browserSpeechEndMs, t) +
      Math.max(BROWSER_TTS_MIN_MS, text.length * BROWSER_TTS_MS_PER_CHAR);
    if (this.endRequested && !this.farewellTriggered) this.armFarewellGrace();
  }

  /** El navegador terminó de decir todo lo encolado. */
  private onBrowserPlaybackEnd(): void {
    if (this.phase !== 'active' || !this.browserTts()) return;
    this.browserSpeechEndMs = this.elapsed();
    if (!this.interviewerSpeaking) {
      this.cancel(this.listeningTimer);
      this.setState('listening');
    }
    if (this.farewellTriggered) {
      this.cancel(this.farewellEndTimer);
      this.farewellEndTimer = this.after(PLAYBACK_MARGIN_MS, () => {
        this.end('completed', CLOSE_NORMAL);
      });
    }
  }

  /** Fin estimado de lo que el candidato está oyendo (audio del servidor o voz del navegador). */
  private interviewerPlaybackEnd(t: number): number {
    if (this.browserTts()) return Math.max(t, this.browserSpeechEndMs);
    return this.timeline?.interviewerEndMs(t) ?? t;
  }

  /**
   * Modo manual: el audio solo viaja al proveedor entre `activityStart` y `activityEnd`
   * (con el audio previo al inicio), así el modelo responde cuando el candidato de verdad
   * terminó y no en cada pausa. Hablar encima del entrevistador lo interrumpe.
   */
  private forwardManual(data: Buffer, t: number): void {
    const session = this.session;
    if (!session) return;
    for (const event of this.turnDetector.push(data, t)) {
      if (event.type === 'speech_start' && !this.candidateActive) {
        this.candidateActive = true;
        session.activityStart();
        for (const frame of this.preRoll) session.sendAudio(frame);
        this.preRoll = [];
        this.preRollBytes = 0;
      } else if (event.type === 'speech_end' && this.candidateActive) {
        session.sendAudio(data);
        session.activityEnd();
        this.candidateActive = false;
        return;
      }
    }
    if (this.candidateActive) {
      session.sendAudio(data);
      return;
    }
    this.keepPreRoll(data);
  }

  /** Fuera del habla: guardamos solo los últimos `turnPreRollMs` de audio. */
  private keepPreRoll(data: Buffer): void {
    this.preRoll.push(data);
    this.preRollBytes += data.length;
    const maxBytes = (VOICE_INPUT_SAMPLE_RATE * 2 * this.cfg.turnPreRollMs) / 1000;
    while (this.preRollBytes > maxBytes && this.preRoll.length > 1) {
      this.preRollBytes -= this.preRoll.shift()?.length ?? 0;
    }
  }

  private onInterviewerAudio(pcm: Buffer): void {
    if (this.farewellTurnDone) {
      this.afterFarewellOutput = true;
      return;
    }
    this.sendRaw(pcm);
    const t = this.elapsed();
    if (!this.interviewerSpeaking) this.beginInterviewerTurn(t);
    this.timeline?.addInterviewer(pcm, t);
    if (this.endRequested && !this.farewellTriggered) this.armFarewellGrace();
  }

  /** Primer audio (o primera frase para el navegador) de una respuesta del entrevistador. */
  private beginInterviewerTurn(t: number): void {
    this.interviewerSpeaking = true;
    this.interviewerTurnStartMs = t;
    // Latencia: fin del habla del candidato -> primer audio de la respuesta. Con turnos del
    // navegador manda su marca de fin; si no, la del detector del gateway.
    const flushed = this.detector.flush();
    const speechEnd = this.clientVadSeen
      ? (this.pendingSpeechEndMs ?? flushed)
      : (flushed ?? this.pendingSpeechEndMs);
    this.pendingSpeechEndMs = undefined;
    if (speechEnd !== undefined) this.latency.record(t - speechEnd);
    this.scheduleCandidateClose(speechEnd);
    this.cancel(this.listeningTimer);
    this.setState('speaking');
  }

  private onTranscript(speaker: 'candidate' | 'interviewer', text: string): void {
    // Texto de un turno que empezó después de la despedida: no se muestra ni se guarda.
    if (speaker === 'interviewer' && this.afterFarewellOutput) return;
    const t = this.elapsed();
    let hint: number | undefined;
    if (speaker === 'candidate') {
      if (!this.transcript.isOpen('candidate')) {
        hint = this.candidateSpeechStartMs;
        this.candidateSpeechStartMs = undefined;
      }
    } else {
      if (this.interviewerSpeaking) hint = this.interviewerTurnStartMs;
      // Si el entrevistador ya habla, el turno del candidato se cierra (con margen).
      this.scheduleCandidateClose(undefined);
    }
    const message = this.transcript.append(speaker, text, t, hint);
    if (message) this.send(message);
  }

  private onToolCall(
    id: string,
    name: string,
    args: Readonly<Record<string, unknown>> | undefined,
  ): void {
    if (name === SHOW_CODE_TOOL || name === SHOW_EVIDENCE_TOOL) {
      this.onHighlight(id, name, args);
      return;
    }
    if (name !== END_INTERVIEW_TOOL) {
      this.session?.sendToolResponse(id, name, { error: 'unknown_function' });
      return;
    }
    // La respuesta le recuerda al modelo que ya no debe hablar (si no, suele seguir generando).
    this.session?.sendToolResponse(id, name, {
      output: 'ok',
      note: 'The interview is closed. Do not say anything else.',
    });
    if (this.endRequested) return;
    this.endRequested = true;
    this.deps.logger.log(`voice session ${this.sessionId} interviewer requested end`);
    // Despedida: esperamos a que termine el turno (o un silencio) y a que suene el audio pendiente.
    this.after(this.cfg.farewellMaxMs, () => {
      this.end('completed', CLOSE_NORMAL);
    });
    this.armFarewellGrace();
  }

  /**
   * F6 · `show_code` / `show_evidence`: solo se relaya (y se registra) lo que pasa la lista blanca
   * de la sesión. Si no, el modelo recibe un error y el navegador no se entera. Sin sesión de
   * defensa (ronda conductual) toda llamada se rechaza.
   */
  private onHighlight(
    id: string,
    name: string,
    args: Readonly<Record<string, unknown>> | undefined,
  ): void {
    const defense = this.redeem?.defense;
    if (defense === undefined) {
      this.session?.sendToolResponse(id, name, { error: 'unknown_function' });
      return;
    }
    const decision = checkHighlight(name, args, defense);
    if (!decision.ok) {
      this.session?.sendToolResponse(id, name, { error: decision.reason });
      return;
    }
    const atMs = Math.max(0, Math.round(this.elapsed()));
    const highlight = decision.highlight;
    if (highlight.kind === 'code') {
      this.send({
        type: 'show_code',
        questionId: highlight.questionId,
        path: highlight.path,
        startLine: highlight.startLine,
        endLine: highlight.endLine,
        atMs,
      });
      if (this.highlights.length < DEFENSE_HIGHLIGHTS_MAX)
        this.highlights.push({ ...highlight, atMs });
    } else {
      this.send({
        type: 'show_evidence',
        questionId: highlight.questionId,
        ref: highlight.ref,
        atMs,
      });
      if (this.highlights.length < DEFENSE_HIGHLIGHTS_MAX)
        this.highlights.push({ ...highlight, atMs });
    }
    this.session?.sendToolResponse(id, name, { output: 'ok' });
  }

  private onInterrupted(): void {
    this.send({ type: 'interrupted' });
    const t = this.elapsed();
    this.timeline?.interrupt(t);
    this.browserSpeechEndMs = t;
    this.closeTurn('interviewer', t);
    this.interviewerSpeaking = false;
    this.cancel(this.listeningTimer);
    this.setState('listening');
  }

  private onTurnComplete(): void {
    this.send({ type: 'turn_complete' });
    const t = this.elapsed();
    const playbackEnd = this.interviewerPlaybackEnd(t);
    this.closeTurn('interviewer', playbackEnd);
    this.interviewerSpeaking = false;
    // El avatar escucha cuando el navegador termina de reproducir, no cuando el modelo termina.
    this.cancel(this.listeningTimer);
    this.listeningTimer = this.after(Math.max(0, playbackEnd - t), () => {
      if (!this.interviewerSpeaking) this.setState('listening');
    });
    if (this.endRequested) {
      this.farewellTurnDone = true;
      this.finishFarewell();
    }
  }

  // -------------------------------------------------------------------------------------------
  // Tiempo
  // -------------------------------------------------------------------------------------------

  private tick(): void {
    const remaining = Math.max(0, Math.ceil((this.limitMs - this.elapsed()) / 1000));
    if (remaining <= 0) {
      this.end('time_limit', CLOSE_NORMAL);
      return;
    }
    if (!this.wrapUpSent && remaining <= this.cfg.wrapUpSeconds && this.redeem) {
      this.wrapUpSent = true;
      // Nota invisible para el candidato; no fuerza respuesta para no interrumpirlo.
      this.session?.sendText(
        voiceWrapUpNote.render({ language: this.redeem.language, secondsLeft: remaining }),
        { respond: false },
      );
    }
    if (remaining <= this.nextTimeMark) {
      this.send({ type: 'time', remainingSeconds: remaining });
      this.nextTimeMark = nextTimeMark(remaining);
    }
  }

  private armFarewellGrace(): void {
    this.cancel(this.farewellGraceTimer);
    this.farewellGraceTimer = this.after(this.cfg.farewellGraceMs, () => {
      this.finishFarewell();
    });
  }

  private finishFarewell(): void {
    if (this.farewellTriggered) return;
    this.farewellTriggered = true;
    this.cancel(this.farewellGraceTimer);
    const t = this.elapsed();
    const playbackEnd = this.interviewerPlaybackEnd(t);
    // Con voz del navegador, el aviso `playback end` puede adelantar este cierre.
    this.farewellEndTimer = this.after(playbackEnd - t + PLAYBACK_MARGIN_MS, () => {
      this.end('completed', CLOSE_NORMAL);
    });
  }

  // -------------------------------------------------------------------------------------------
  // Subtítulos y estado
  // -------------------------------------------------------------------------------------------

  private scheduleCandidateClose(endMs: number | undefined): void {
    if (!this.transcript.isOpen('candidate') || this.candidateCloseTimer) return;
    this.candidateCloseTimer = this.after(this.cfg.candidateCloseGraceMs, () => {
      this.candidateCloseTimer = undefined;
      this.closeTurn('candidate', endMs);
    });
  }

  private closeTurn(speaker: 'candidate' | 'interviewer', endMs: number | undefined): void {
    if (speaker === 'candidate') {
      this.cancel(this.candidateCloseTimer);
      this.candidateCloseTimer = undefined;
    }
    const message = this.transcript.close(speaker, endMs);
    if (message) this.send(message);
  }

  private setState(value: InterviewerState): void {
    if (this.state === value) return;
    this.state = value;
    this.send({ type: 'state', value });
  }

  // -------------------------------------------------------------------------------------------
  // Cierre y reporte
  // -------------------------------------------------------------------------------------------

  /** Mensaje inválido: sin sesión solo se cierra; con sesión, se termina como desconexión. */
  private badMessage(message: string): void {
    if (this.redeem) {
      this.send({ type: 'error', code: 'bad_message', message });
      this.end('disconnected', CLOSE_BAD_MESSAGE);
      return;
    }
    this.reject('bad_message', message, CLOSE_BAD_MESSAGE);
  }

  /** Cierre antes de que exista la sesión en la API: no hay nada que reportar. */
  private reject(code: ErrorCode, message: string, closeCode: number): void {
    if (this.phase === 'closed') return;
    this.phase = 'closed';
    this.clearTimers();
    this.send({ type: 'error', code, message });
    this.send({ type: 'closed', reason: 'error' });
    this.closeSocket(closeCode, code);
  }

  private end(reason: VoiceEndReason, closeCode: number): void {
    if (this.phase === 'closed') return;
    const redeem = this.redeem;
    if (!redeem) {
      this.reject('bad_message', 'Session not started', closeCode);
      return;
    }
    this.phase = 'closed';
    this.clearTimers();
    const durationMs = this.elapsed();
    for (const message of this.transcript.closeAll()) this.send(message);
    this.session?.close();
    // Sin audio no hay nada que guardar: se cierra en el acto, como siempre.
    if (!this.timeline || this.timeline.empty) {
      this.send({ type: 'closed', reason });
      this.closeSocket(closeCode, reason);
    }
    this.done = this.finish(redeem, reason, durationMs, closeCode);
  }

  /**
   * La grabación se codifica y se sube ANTES de cerrar el socket: Cloud Run le quita la CPU al
   * servicio cuando no hay conexiones abiertas, y ffmpeg agotaba su tope sin llegar a terminar.
   * El candidato espera como mucho RECORDING_CLOSE_WAIT_MS; pasado eso se cierra igual y la
   * grabación sigue por su cuenta (mejor esfuerzo, como antes).
   */
  private async finish(
    redeem: VoiceRedeemResponse,
    reason: VoiceEndReason,
    durationMs: number,
    closeCode: number,
  ): Promise<void> {
    const saving = this.saveRecording(redeem.recordingKey);
    let waited: NodeJS.Timeout | undefined;
    if (!this.socketClosed) {
      await Promise.race([
        saving,
        new Promise<void>((resolve) => {
          waited = setTimeout(resolve, RECORDING_CLOSE_WAIT_MS);
        }),
      ]);
      clearTimeout(waited);
    }
    this.send({ type: 'closed', reason });
    this.closeSocket(closeCode, reason);
    await this.report(redeem, reason, durationMs, await saving);
  }

  private async report(
    redeem: VoiceRedeemResponse,
    reason: VoiceEndReason,
    durationMs: number,
    recording: VoiceCompleteRequest['recording'],
  ): Promise<void> {
    const id = redeem.voiceSessionId;
    const latency = this.latency.summary();
    const segments = this.transcript.segments();
    const body: VoiceCompleteRequest = {
      endReason: reason,
      durationMs: Math.min(MAX_REPORTED_DURATION_MS, Math.max(0, Math.round(durationMs))),
      provider: this.engineName(),
      model: this.reportModel().slice(0, 100),
      latency,
      segments,
      recording,
      ...(redeem.defense === undefined ? {} : { highlights: [...this.highlights] }),
    };
    try {
      await this.deps.internalApi.complete(id, body);
    } catch (error) {
      this.deps.logger.warn(
        `voice session ${id} completion report failed: ${error instanceof Error ? error.name : 'UnknownError'}`,
      );
      captureUnexpected(error);
    }
    this.deps.logger.log(
      `voice session ${id} ended reason=${reason} durationMs=${body.durationMs} segments=${segments.length} latencyP50=${latency.p50Ms ?? 'n/a'} latencyP95=${latency.p95Ms ?? 'n/a'} recording=${recording ? 'yes' : 'no'}`,
    );
  }

  private async saveRecording(key: string): Promise<VoiceCompleteRequest['recording']> {
    const timeline = this.timeline;
    if (!timeline || timeline.empty) return null;
    try {
      const encoded = await this.deps.encoder.encode(timeline.interleaved(), {
        sampleRate: RECORDING_SAMPLE_RATE,
        channels: 2,
      });
      if (encoded.length === 0) return null;
      await this.deps.store.put(key, encoded, this.deps.encoder.mimeType);
      return {
        key,
        mimeType: this.deps.encoder.mimeType,
        durationMs: timeline.durationMs,
        bytes: encoded.length,
      };
    } catch (error) {
      // Sin la grabación la ronda sigue valiendo: se reporta `recording: null`.
      // El mensaje viene del codificador o del cliente S3 (código de salida, tope, estado HTTP):
      // nunca lleva datos del candidato ni credenciales.
      this.deps.logger.warn(
        `voice session ${this.sessionId} recording not saved: ${error instanceof Error ? `${error.name}: ${error.message.slice(0, 160)}` : 'UnknownError'}`,
      );
      return null;
    }
  }

  // -------------------------------------------------------------------------------------------
  // Utilidades
  // -------------------------------------------------------------------------------------------

  /** Modelo para el reporte; si hubo cambio de motor, `primero>actual` (trazabilidad). */
  private reportModel(): string {
    const current = (this.engine ?? this.deps.engines.primary).model;
    const first = this.firstEngineModel;
    return first !== undefined && first !== current ? `${first}>${current}` : current;
  }

  /** Motivo de cierre pedido mientras esperábamos (lo cambian eventos asíncronos). */
  private pendingAbort(): VoiceEndReason | undefined {
    return this.abortReason;
  }

  private elapsed(): number {
    return this.phase === 'awaiting_start' || this.startedAt === 0
      ? 0
      : this.now() - this.startedAt;
  }

  private send(message: ServerMessage | TranscriptMessage): void {
    this.sendRaw(JSON.stringify(message));
  }

  private sendRaw(data: string | Buffer): void {
    if (this.socketClosed) return;
    try {
      this.socket.send(data);
    } catch {
      // El socket se está cerrando: el evento close hará la limpieza.
    }
  }

  private closeSocket(code: number, reason: string): void {
    if (this.socketClosed) return;
    this.socketClosed = true;
    try {
      this.socket.close(code, reason);
    } catch {
      // Ya cerrado.
    }
  }

  private after(ms: number, fn: () => void): NodeJS.Timeout {
    const timer = setTimeout(
      () => {
        this.timers.delete(timer);
        fn();
      },
      Math.max(0, ms),
    );
    this.timers.add(timer);
    return timer;
  }

  private every(ms: number, fn: () => void): void {
    const timer = setInterval(fn, ms);
    this.timers.add(timer);
  }

  private cancel(timer: NodeJS.Timeout | undefined): void {
    if (!timer) return;
    clearTimeout(timer);
    this.timers.delete(timer);
  }

  private clearTimers(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.startTimer = undefined;
    this.listeningTimer = undefined;
    this.candidateCloseTimer = undefined;
    this.farewellGraceTimer = undefined;
    this.farewellEndTimer = undefined;
  }
}

/** Funciones del modelo: `end_interview` siempre; en la defensa, la de resaltar según el modo. */
export function toolsFor(redeem: VoiceRedeemResponse): VoiceToolDeclaration[] {
  const tools: VoiceToolDeclaration[] = [
    { name: END_INTERVIEW_TOOL, description: endInterviewToolDescription.render({}) },
  ];
  if (redeem.defense?.mode === 'code') {
    tools.push({
      name: SHOW_CODE_TOOL,
      description: showCodeToolDescription.render({}),
      parameters: SHOW_CODE_PARAMETERS,
    });
  } else if (redeem.defense?.mode === 'evidence') {
    tools.push({
      name: SHOW_EVIDENCE_TOOL,
      description: showEvidenceToolDescription.render({}),
      parameters: SHOW_EVIDENCE_PARAMETERS,
    });
  }
  return tools;
}

/** Próximo segundo restante en el que se avisa: cada 15 s y, en el último minuto, cada 5 s. */
export function nextTimeMark(remaining: number): number {
  return remaining > 60 ? Math.max(60, remaining - 15) : remaining - 5;
}
