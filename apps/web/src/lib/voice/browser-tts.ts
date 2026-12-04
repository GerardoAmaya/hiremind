import type { Language } from '@hiremind/shared';

/**
 * F7 · Texto a voz en el navegador del candidato para la cascada de respaldo (costo cero).
 * Es el lado web del `TtsProvider` con `target: 'browser'` (packages/ai). Hoy: Web Speech API
 * (`speechSynthesis`), que trae voces en español e inglés en todos los sistemas operativos y no
 * pide cambios de CSP. Kokoro en el navegador se evaluó y quedó fuera (ver el PR de F7): ~90 MB
 * de modelo por bajar en el momento del corte, sin español en su API y con eSpeak (GPL) adentro.
 */
export interface SpeakHooks {
  /** Palabra que empieza a sonar y su duración estimada (lip sync aproximado del avatar). */
  readonly onWord?: (word: string, durationMs: number) => void;
  /** La frase terminó (o falló): siempre se llama exactamente una vez. */
  readonly onEnd: () => void;
}

export interface BrowserTts {
  /** false si el navegador no tiene síntesis de voz: se simula el tiempo y quedan los subtítulos. */
  readonly available: boolean;
  setLanguage(language: Language): void;
  speak(text: string, hooks: SpeakHooks): void;
  /** Calla todo lo encolado. Las frases canceladas no llaman a `onEnd`. */
  cancel(): void;
}

// Ritmo aproximado del habla sintetizada (para estimar duraciones y simular palabras).
export const MS_PER_CHAR = 70;

export function estimateSpeechMs(text: string): number {
  return Math.max(400, text.length * MS_PER_CHAR);
}

type SynthLike = Pick<SpeechSynthesis, 'speak' | 'cancel' | 'getVoices'>;
type UtteranceCtor = new (text: string) => SpeechSynthesisUtterance;

/**
 * Elige una voz del idioma: primero las locales (sin red, menor latencia), luego las de nombre
 * conocido por calidad. Devuelve null si no hay ninguna (el navegador usa la por defecto).
 */
export function pickVoice(
  voices: readonly Pick<SpeechSynthesisVoice, 'lang' | 'localService' | 'name'>[],
  language: Language,
): number | null {
  let best = -1;
  let bestScore = -1;
  voices.forEach((voice, index) => {
    const lang = voice.lang.toLowerCase();
    if (!lang.startsWith(language)) return;
    let score = 1;
    if (voice.localService) score += 2;
    if (/google|natural|neural|premium|enhanced/i.test(voice.name)) score += 1;
    if (language === 'es' && /^es-(us|mx|419)/.test(lang)) score += 1;
    if (language === 'en' && lang === 'en-us') score += 1;
    if (score > bestScore) {
      best = index;
      bestScore = score;
    }
  });
  return best >= 0 ? best : null;
}

export class SpeechSynthesisTts implements BrowserTts {
  readonly available: boolean;
  private language: Language = 'es';
  private generation = 0;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly live = new Set<SpeechSynthesisUtterance>();

  constructor(
    private readonly synth: SynthLike | undefined = typeof window === 'undefined'
      ? undefined
      : window.speechSynthesis,
    private readonly Utterance: UtteranceCtor | undefined = typeof window === 'undefined'
      ? undefined
      : window.SpeechSynthesisUtterance,
  ) {
    this.available = Boolean(synth && Utterance);
  }

  setLanguage(language: Language): void {
    this.language = language;
  }

  speak(text: string, hooks: SpeakHooks): void {
    const gen = this.generation;
    let ended = false;
    const end = () => {
      if (ended || gen !== this.generation) return;
      ended = true;
      hooks.onEnd();
    };
    if (!this.synth || !this.Utterance) {
      // Sin síntesis: se respeta el ritmo para que el turno no termine antes de leerse.
      this.simulateWords(text, hooks, gen);
      this.later(estimateSpeechMs(text), end);
      return;
    }
    const utterance = new this.Utterance(text);
    utterance.lang = this.language === 'es' ? 'es-US' : 'en-US';
    const voices = this.synth.getVoices();
    const index = pickVoice(voices, this.language);
    const voice = index === null ? undefined : voices[index];
    if (voice) utterance.voice = voice;
    let sawBoundary = false;
    utterance.onstart = () => {
      // Algunas voces (remotas) no emiten límites de palabra: se simulan.
      this.later(350, () => {
        if (!sawBoundary && !ended) this.simulateWords(text, hooks, gen);
      });
    };
    utterance.onboundary = (event) => {
      if (event.name !== 'word' || gen !== this.generation) return;
      sawBoundary = true;
      const word = wordAt(text, event.charIndex, event.charLength);
      if (word) hooks.onWord?.(word, word.length * MS_PER_CHAR);
    };
    // Chrome suelta utterances sin referencia (y nunca llama a onend): se guardan hasta el final,
    // con una red de seguridad por si el evento no llega.
    this.live.add(utterance);
    const done = () => {
      this.live.delete(utterance);
      end();
    };
    utterance.onend = done;
    utterance.onerror = done;
    this.later(estimateSpeechMs(text) * 2 + 3_000, done);
    this.synth.speak(utterance);
  }

  cancel(): void {
    this.generation++;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.live.clear();
    this.synth?.cancel();
  }

  private simulateWords(text: string, hooks: SpeakHooks, gen: number): void {
    if (!hooks.onWord) return;
    let at = 0;
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const duration = word.length * MS_PER_CHAR;
      this.later(at, () => {
        if (gen === this.generation) hooks.onWord?.(word, duration);
      });
      at += duration + MS_PER_CHAR;
    }
  }

  private later(ms: number, fn: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      fn();
    }, ms);
    this.timers.add(timer);
  }
}

function wordAt(text: string, index: number, length: number | undefined): string {
  if (length && length > 0) return text.slice(index, index + length);
  const rest = text.slice(index);
  const match = /^\S+/.exec(rest);
  return match ? match[0] : '';
}
