import type { Language } from '@hiremind/shared';
import type { VersionedPrompt } from './types.js';

/**
 * Notas del sistema que el gateway de voz le manda al modelo durante una sesión, como turnos de
 * texto del cliente (el candidato nunca las ve ni las oye). El prompt principal del entrevistador
 * lo arma la API; estas notas solo controlan el arranque, el cierre por tiempo y la tool de cierre.
 */

/** Nombre de la función que el entrevistador llama cuando ya se despidió. */
export const END_INTERVIEW_TOOL = 'end_interview';

const languageName = (language: Language) => (language === 'es' ? 'Spanish' : 'English');

export const endInterviewToolDescription: VersionedPrompt<Record<string, never>> = {
  id: 'voice-end-interview-tool',
  version: 2,
  render() {
    return [
      'Ends the interview and hangs up the call.',
      'Call it only once, right after you have said a short goodbye to the candidate.',
      'Never call it while the candidate is still answering a question.',
      'After calling it, say nothing else: the call is closing.',
    ].join(' ');
  },
};

export interface VoiceKickoffInput {
  readonly language: Language;
  /** true si es una reconexión dentro de la misma ronda. */
  readonly resumed: boolean;
}

export const voiceKickoffNote: VersionedPrompt<VoiceKickoffInput> = {
  id: 'voice-kickoff-note',
  version: 1,
  render({ language, resumed }) {
    const lead = resumed
      ? 'The candidate has reconnected after a dropped call. Briefly acknowledge it and continue the interview where you left off.'
      : 'The candidate has joined the call. Start the interview now with your greeting.';
    return `[System note, not said by the candidate] ${lead} Speak in ${languageName(language)}.`;
  },
};

export interface VoiceWrapUpInput {
  readonly language: Language;
  readonly secondsLeft: number;
}

export const voiceWrapUpNote: VersionedPrompt<VoiceWrapUpInput> = {
  id: 'voice-wrap-up-note',
  version: 1,
  render({ language, secondsLeft }) {
    return [
      `[System note, not said by the candidate] About ${secondsLeft} seconds of interview time remain.`,
      'Do not start a new question. Let the candidate finish the current answer, thank them,',
      `say a short goodbye in ${languageName(language)} and then call ${END_INTERVIEW_TOOL}.`,
    ].join(' ');
  },
};

export interface VoiceEngineSwitchInput {
  readonly language: Language;
}

/**
 * F7 · El gateway cambió de motor de voz a mitad de la sesión (p. ej. Gemini Live -> cascada).
 * El nuevo motor recibe la conversación previa como historial; esta nota le pide retomar.
 */
export const voiceEngineSwitchNote: VersionedPrompt<VoiceEngineSwitchInput> = {
  id: 'voice-engine-switch-note',
  version: 1,
  render({ language }) {
    return [
      '[System note, not said by the candidate] The call audio was briefly interrupted and is back.',
      'Apologise in one short sentence and continue the interview exactly where it stopped,',
      'using the conversation so far. Do not repeat questions the candidate already answered.',
      `Speak in ${languageName(language)}.`,
    ].join(' ');
  },
};
