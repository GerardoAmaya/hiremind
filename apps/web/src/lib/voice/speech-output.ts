import { VOICE_OUTPUT_SAMPLE_RATE, type InterviewerState } from '@hiremind/shared';
import { int16ToFloat32 } from './pcm';

/** Salida de voz del entrevistador: avatar 3D o reproductor de audio 2D (fallback). */
export interface SpeechOutput {
  readonly kind: 'avatar' | 'audio';
  /** Llamar tras un gesto del usuario (política de autoplay). */
  start(): Promise<void>;
  push(pcm24k: ArrayBuffer): void;
  /** El candidato interrumpió: callar de inmediato. */
  interrupt(): void;
  /** Fin del turno: ya no llega más audio. */
  endTurn(): void;
  isPlaying(): boolean;
  /** Estado del entrevistador (mensaje `state`): anima el avatar si lo hay. */
  cue(state: InterviewerState): void;
  /** Nivel de audio [0, 1] para visualizaciones. */
  level(): number;
  /**
   * F7 · Cascada con voz del navegador: no hay audio que analizar, así que la boca (avatar) o el
   * anillo (2D) se mueven con cada palabra que empieza a sonar. Aproximación, no lip sync exacto.
   */
  articulate?(word: string, durationMs: number): void;
  dispose(): void;
}

/** Vocal dominante de una palabra -> visema de TalkingHead (Oculus). */
const VOWEL_VISEMES: Record<string, string> = {
  a: 'viseme_aa',
  á: 'viseme_aa',
  e: 'viseme_E',
  é: 'viseme_E',
  i: 'viseme_I',
  í: 'viseme_I',
  y: 'viseme_I',
  o: 'viseme_O',
  ó: 'viseme_O',
  u: 'viseme_U',
  ú: 'viseme_U',
};

/** Secuencia de visemas (uno por vocal) para una palabra; consonantes labiales cierran la boca. */
export function visemesForWord(word: string): string[] {
  const out: string[] = [];
  for (const char of word.toLowerCase()) {
    const viseme = VOWEL_VISEMES[char];
    if (viseme) out.push(viseme);
    else if (char === 'm' || char === 'b' || char === 'p') out.push('viseme_PP');
  }
  return out.length > 0 ? out : ['viseme_aa'];
}

/** Reproductor PCM con Web Audio: encola bloques sin huecos. */
export class PcmPlayer implements SpeechOutput {
  readonly kind = 'audio' as const;
  private readonly ctx = new AudioContext();
  private readonly analyser = this.ctx.createAnalyser();
  private readonly sources = new Set<AudioBufferSourceNode>();
  private readonly levelBuf = new Float32Array(512);
  private nextTime = 0;
  private articulateUntil = 0;

  constructor() {
    this.analyser.fftSize = 512;
    this.analyser.connect(this.ctx.destination);
  }

  async start(): Promise<void> {
    await this.ctx.resume();
  }

  push(pcm24k: ArrayBuffer): void {
    const samples = int16ToFloat32(pcm24k);
    if (samples.length === 0) return;
    const buffer = this.ctx.createBuffer(1, samples.length, VOICE_OUTPUT_SAMPLE_RATE);
    buffer.copyToChannel(samples, 0);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.analyser);
    const startAt = Math.max(this.ctx.currentTime + 0.01, this.nextTime);
    source.start(startAt);
    this.nextTime = startAt + buffer.duration;
    this.sources.add(source);
    source.onended = () => this.sources.delete(source);
  }

  interrupt(): void {
    for (const source of this.sources) source.stop();
    this.sources.clear();
    this.nextTime = 0;
  }

  endTurn(): void {
    // Nada que hacer: lo encolado termina de sonar solo.
  }

  isPlaying(): boolean {
    return this.sources.size > 0;
  }

  cue(): void {
    // Sin avatar: el estado lo pinta la UI (anillo 2D y etiqueta).
  }

  level(): number {
    this.analyser.getFloatTimeDomainData(this.levelBuf);
    let sum = 0;
    for (const v of this.levelBuf) sum += v * v;
    const audio = Math.min(1, Math.sqrt(sum / this.levelBuf.length) * 4);
    // Voz del navegador: pulso suave mientras suena una palabra.
    const synthetic = performance.now() < this.articulateUntil ? 0.35 : 0;
    return Math.max(audio, synthetic);
  }

  articulate(_word: string, durationMs: number): void {
    this.articulateUntil = performance.now() + durationMs;
  }

  dispose(): void {
    this.interrupt();
    void this.ctx.close();
  }
}

/**
 * Tono de piel algo más cálido: la textura del modelo es clara y el mapa de entorno la lavaba
 * (se veía pálida). Multiplica el color base solo de la piel; el video de la landing usa el mismo.
 */
export const SKIN_TINT = 0xf0d2bc;

function warmSkin(head: import('@met4citizen/talkinghead').TalkingHead): void {
  head.armature.traverse((o) => {
    const materials = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of materials) {
      if (m.name === 'Body' || m.name === 'Head') m.color?.setHex(SKIN_TINT);
    }
  });
}

/** Avatar 3D (TalkingHead) con lip sync guiado por el audio (HeadAudio). */
export class TalkingHeadOutput implements SpeechOutput {
  readonly kind = 'avatar' as const;
  private playing = false;
  private streaming = false;
  private visemeTimers: ReturnType<typeof setTimeout>[] = [];

  private analyser: AnalyserNode | null = null;

  private constructor(
    private readonly head: import('@met4citizen/talkinghead').TalkingHead,
    private readonly reducedMotion: boolean,
  ) {}

  static async create(
    container: HTMLElement,
    avatarUrl: string,
    options: { reducedMotion?: boolean } = {},
  ): Promise<TalkingHeadOutput> {
    const [{ TalkingHead }, { HeadAudio }] = await Promise.all([
      import('@met4citizen/talkinghead'),
      import('@met4citizen/headaudio/modules/headaudio.mjs'),
    ]);
    const head = new TalkingHead(container, {
      ttsEndpoint: null,
      lipsyncModules: [],
      cameraView: 'upper',
      // Más cerca: la cara ocupa más cuadro (el plano "upper" por defecto la dejaba pequeña).
      cameraDistance: -0.6,
      cameraRotateEnable: false,
      avatarMood: 'neutral',
      // Nitidez: por defecto TalkingHead dibuja a 1x y en pantallas retina se veía borroso.
      // Tope en 2x para no castigar la GPU de equipos modestos.
      modelPixelRatio: Math.min(2, window.devicePixelRatio || 1),
      modelFPS: options.reducedMotion ? 30 : 60,
      // Luz de estudio en tres puntos: ambiente cálido bajo (da contraste), principal cálida
      // lateral a intensidad moderada (a 20+ quemaba piel y camisa) y contraluz cian que
      // separa el pelo y los hombros del fondo.
      lightAmbientColor: 0xfff4ea,
      lightAmbientIntensity: 1,
      lightDirectColor: 0xffe9d6,
      lightDirectIntensity: 11,
      lightDirectPhi: 1.1,
      lightDirectTheta: 1.2,
      lightSpotColor: 0x5fd4e6,
      lightSpotIntensity: 25,
      lightSpotPhi: 0.9,
      lightSpotTheta: 4.2,
      lightSpotDispersion: 0.6,
      // Mira más a la cámara: en una entrevista el contacto visual es lo que da presencia.
      avatarIdleEyeContact: 0.7,
      avatarSpeakingEyeContact: 0.85,
    });
    await head.showAvatar({ url: avatarUrl, body: 'F', avatarMood: 'neutral', lipsyncLang: 'en' });
    warmSkin(head);

    const output = new TalkingHeadOutput(head, options.reducedMotion ?? false);
    // Importante: streamStart a 24 kHz RECREA el AudioContext y sus nodos (initAudioGraph) si la
    // tasa difiere de la del navegador. Todo lo que se conecte al grafo va DESPUÉS de esto;
    // antes, HeadAudio quedaba colgado del grafo viejo y la boca nunca se movía.
    await output.ensureStream();

    // Lip sync desde el audio: funciona igual en español e inglés.
    await head.audioCtx.audioWorklet.addModule('/vendor/headaudio/headworklet.min.mjs');
    const headaudio = new HeadAudio(head.audioCtx, {
      parameterData: { vadGateActiveDb: -40, vadGateInactiveDb: -60 },
    });
    await headaudio.loadModel('/vendor/headaudio/model-en-mixed.bin');
    head.audioStreamGainNode.connect(headaudio);
    headaudio.onvalue = (key, value) => {
      const target = head.mtAvatar[key];
      if (target) Object.assign(target, { newvalue: value, needsUpdate: true });
    };
    head.opt.update = headaudio.update.bind(headaudio);

    output.analyser = head.audioCtx.createAnalyser();
    head.audioStreamGainNode.connect(output.analyser);
    return output;
  }

  async start(): Promise<void> {
    await this.head.audioCtx.resume();
    await this.ensureStream();
  }

  private async ensureStream(): Promise<void> {
    if (this.streaming) return;
    this.streaming = true;
    await this.head.streamStart(
      { sampleRate: VOICE_OUTPUT_SAMPLE_RATE, lipsyncType: 'visemes', waitForAudioChunks: true },
      () => {
        this.playing = true;
      },
      () => {
        this.playing = false;
      },
    );
  }

  push(pcm24k: ArrayBuffer): void {
    this.playing = true;
    this.head.streamAudio({ audio: pcm24k });
  }

  interrupt(): void {
    this.head.streamInterrupt();
    this.playing = false;
    this.clearVisemes();
  }

  /** Abre la boca vocal por vocal durante la palabra y la cierra al final. */
  articulate(word: string, durationMs: number): void {
    if (this.reducedMotion) return;
    const visemes = visemesForWord(word);
    const step = Math.max(60, durationMs / visemes.length);
    let previous: string | undefined;
    visemes.forEach((viseme, index) => {
      const prev = previous;
      this.visemeTimers.push(
        setTimeout(() => {
          if (prev) this.setViseme(prev, 0);
          this.setViseme(viseme, viseme === 'viseme_PP' ? 0.4 : 0.6);
        }, index * step),
      );
      previous = viseme;
    });
    const last = previous;
    this.visemeTimers.push(
      setTimeout(() => {
        if (last) this.setViseme(last, 0);
      }, visemes.length * step),
    );
    if (this.visemeTimers.length > 64) this.visemeTimers = this.visemeTimers.slice(-64);
  }

  private setViseme(key: string, value: number): void {
    const target = this.head.mtAvatar[key];
    if (target) Object.assign(target, { newvalue: value, needsUpdate: true });
  }

  private clearVisemes(): void {
    for (const timer of this.visemeTimers) clearTimeout(timer);
    this.visemeTimers = [];
    for (const key of new Set(Object.values(VOWEL_VISEMES).concat('viseme_PP'))) {
      this.setViseme(key, 0);
    }
  }

  endTurn(): void {
    this.head.streamNotifyEnd();
  }

  isPlaying(): boolean {
    return this.playing;
  }

  /**
   * Escuchando: contacto visual y un asentimiento breve. Pensando: desvía la mirada.
   * Hablando: lo anima el propio lip sync. Con movimiento reducido no hay gestos de cabeza.
   */
  cue(state: InterviewerState): void {
    if (state === 'listening') {
      this.head.makeEyeContact(1500);
      if (!this.reducedMotion) this.head.playGesture('yes', 1.2);
    } else if (state === 'thinking') {
      if (!this.reducedMotion) this.head.lookAhead(1200);
    } else {
      this.head.lookAtCamera(400);
    }
  }

  level(): number {
    if (!this.analyser) return 0;
    const buf = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    return Math.min(1, Math.sqrt(sum / buf.length) * 4);
  }

  dispose(): void {
    this.head.streamStop();
    this.head.stop();
    this.head.dispose();
  }
}

export function supportsWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}
