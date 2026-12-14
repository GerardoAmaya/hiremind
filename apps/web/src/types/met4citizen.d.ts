// Tipos mínimos para las librerías de avatar (no traen declaraciones). Solo lo que usamos.
declare module '@met4citizen/talkinghead' {
  export interface TalkingHeadOptions {
    ttsEndpoint?: string | null;
    lipsyncModules?: string[];
    lipsyncLang?: string;
    cameraView?: 'full' | 'mid' | 'upper' | 'head';
    cameraRotateEnable?: boolean;
    avatarMood?: string;
    modelFPS?: number;
    modelPixelRatio?: number;
    cameraDistance?: number;
    lightAmbientColor?: number;
    lightAmbientIntensity?: number;
    lightDirectColor?: number;
    lightDirectIntensity?: number;
    lightDirectPhi?: number;
    lightDirectTheta?: number;
    lightSpotColor?: number;
    lightSpotIntensity?: number;
    lightSpotPhi?: number;
    lightSpotTheta?: number;
    lightSpotDispersion?: number;
    avatarIdleEyeContact?: number;
    avatarSpeakingEyeContact?: number;
    update?: ((dt: number) => void) | null;
  }

  export interface AvatarConfig {
    url: string;
    body?: 'M' | 'F';
    avatarMood?: string;
    lipsyncLang?: string;
  }

  export interface MorphTarget {
    newvalue: number;
    needsUpdate: boolean;
  }

  /** Material de three.js, solo lo que tocamos (nombre y color base). */
  export interface TintableMaterial {
    name: string;
    color?: { setHex(hex: number): void };
  }

  export class TalkingHead {
    constructor(node: HTMLElement, opt?: TalkingHeadOptions);
    opt: TalkingHeadOptions;
    /** Esqueleto del avatar cargado (un Object3D de three.js). */
    armature: {
      traverse(cb: (o: { material?: TintableMaterial | TintableMaterial[] }) => void): void;
    };
    audioCtx: AudioContext;
    audioStreamGainNode: GainNode;
    mtAvatar: Record<string, MorphTarget>;
    isSpeaking: boolean;
    showAvatar(
      avatar: AvatarConfig,
      onprogress?: ((ev: ProgressEvent) => void) | null,
    ): Promise<void>;
    streamStart(
      opt?: {
        sampleRate?: number;
        lipsyncType?: 'visemes' | 'words' | 'blendshapes';
        waitForAudioChunks?: boolean;
        gain?: number;
      },
      onAudioStart?: (() => void) | null,
      onAudioEnd?: (() => void) | null,
    ): Promise<void>;
    streamAudio(r: { audio: ArrayBuffer | Int16Array }): void;
    streamNotifyEnd(): void;
    streamInterrupt(): void;
    streamStop(): void;
    lookAtCamera(t: number): void;
    /** Mira hacia otro lado un rato (lo usamos para "pensando"). */
    lookAhead(t: number): void;
    makeEyeContact(t: number): void;
    /** Gestos y animaciones con nombre; 'yes' es un asentimiento con la cabeza. */
    playGesture(name: string, dur?: number, mirror?: boolean, ms?: number): void;
    speakWithHands(): void;
    start(): void;
    stop(): void;
    dispose(): void;
  }
}

declare module '@met4citizen/headaudio/modules/headaudio.mjs' {
  export class HeadAudio extends AudioWorkletNode {
    constructor(
      ctx: BaseAudioContext,
      opt?: { visemeMinMs?: number; parameterData?: Record<string, number> },
    );
    loadModel(url: string): Promise<void>;
    update(dt: number): void;
    onvalue: ((key: string, value: number) => void) | null;
    onstarted: (() => void) | null;
    onended: (() => void) | null;
  }
}
