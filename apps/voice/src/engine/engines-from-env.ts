import {
  BROWSER_SPEECH_TTS,
  CascadeVoiceProvider,
  GeminiLiveProvider,
  GroqChatLlm,
  GroqWhisperStt,
  type VoiceProvider,
} from '@hiremind/ai';
import type { VoiceEnv } from '@hiremind/shared';
import { CircuitBreaker } from './circuit-breaker.js';
import { VoiceEngineSelector, type EngineLogger, type VoiceEngine } from './engine-selector.js';

type EngineEnv = Pick<
  VoiceEnv,
  | 'GEMINI_API_KEY'
  | 'GEMINI_LIVE_MODEL'
  | 'GEMINI_VAD_SILENCE_MS'
  | 'GROQ_API_KEY'
  | 'GROQ_STT_MODEL'
  | 'GROQ_CHAT_MODEL'
  | 'VOICE_ENGINE_ORDER'
>;

/**
 * Arma los motores en el orden de VOICE_ENGINE_ORDER. Sin GROQ_API_KEY la cascada se omite con
 * una línea de log clara (sin fallar el arranque). Si el orden deja la lista vacía, se usa Gemini.
 * Los cortacircuitos viven aquí: uno por motor, compartidos por todas las conexiones.
 */
export function enginesFromEnv(env: EngineEnv, logger: EngineLogger): VoiceEngineSelector {
  const engines: VoiceEngine[] = [];
  const gemini = () =>
    new GeminiLiveProvider(env.GEMINI_API_KEY, env.GEMINI_LIVE_MODEL, {
      silenceDurationMs: env.GEMINI_VAD_SILENCE_MS,
    });
  for (const name of env.VOICE_ENGINE_ORDER) {
    let provider: VoiceProvider | undefined;
    if (name === 'gemini') {
      provider = gemini();
    } else if (env.GROQ_API_KEY) {
      provider = new CascadeVoiceProvider({
        stt: new GroqWhisperStt({ apiKey: env.GROQ_API_KEY, model: env.GROQ_STT_MODEL }),
        llm: new GroqChatLlm({ apiKey: env.GROQ_API_KEY, model: env.GROQ_CHAT_MODEL }),
        tts: BROWSER_SPEECH_TTS,
      });
    } else {
      logger.warn('voice cascade disabled: GROQ_API_KEY is not set (only Gemini Live is used)');
    }
    if (provider) engines.push({ provider, breaker: new CircuitBreaker() });
  }
  if (engines.length === 0) {
    logger.warn('voice engine order left no engine available; falling back to Gemini Live');
    engines.push({ provider: gemini(), breaker: new CircuitBreaker() });
  }
  logger.log(`voice engines order=${engines.map((e) => e.provider.name).join(',')}`);
  return new VoiceEngineSelector(engines, logger);
}
