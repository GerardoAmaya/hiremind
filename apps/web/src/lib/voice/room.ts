import {
  ROUND_CLOSING_END_REASONS,
  voiceEndReasonSchema,
  type BehavioralRoundSummary,
  type InterviewerState,
  type ServerMessage,
  type VoiceEndReason,
  type VoiceEngineName,
} from '@hiremind/shared';
import { mergeCaption, type Caption } from './captions';
import type { MicErrorKind } from './mic-check';

type ServerErrorCode = Extract<ServerMessage, { type: 'error' }>['code'];
type ClosingReason = 'completed' | 'candidate_finished' | 'time_limit';

/**
 * Cómo terminó el intento de conversación, visto desde la UI:
 * - finished: la ronda quedó cerrada (grabada y en cola de evaluación).
 * - dropped: se cortó sin cerrar la ronda; se puede pedir un ticket nuevo si quedan reconexiones.
 * - quota: la empresa agotó sus minutos de voz del día.
 * - mic: el micrófono falló ya dentro de la sala.
 */
export type RoomOutcome =
  | { readonly kind: 'finished'; readonly reason: ClosingReason }
  | {
      readonly kind: 'dropped';
      readonly reason: 'disconnected' | 'provider_error' | 'error' | ServerErrorCode;
    }
  | { readonly kind: 'quota' }
  | { readonly kind: 'mic'; readonly error: MicErrorKind };

export type RoomPhase = 'connecting' | 'live' | 'ended';
export type InterviewerMode = 'idle' | InterviewerState;

export interface RoomState {
  readonly phase: RoomPhase;
  /** WebSocket abierto (indicador de conexión). */
  readonly connected: boolean;
  readonly interviewer: InterviewerMode;
  readonly remainingSeconds: number | null;
  readonly captions: readonly Caption[];
  /** Sesión de voz dentro de la ronda: sube en cada reconexión (los turnId se reinician). */
  readonly epoch: number;
  readonly finishing: boolean;
  readonly outcome: RoomOutcome | null;
  /** F7 · Motor de voz activo: con 'cascade' la sala muestra el indicador de voz de respaldo. */
  readonly engine: VoiceEngineName | null;
}

export type RoomEvent =
  | { readonly type: 'connect' }
  | { readonly type: 'socket_open' }
  | { readonly type: 'server'; readonly message: ServerMessage }
  | { readonly type: 'socket_closed' }
  | { readonly type: 'finish_requested' }
  | { readonly type: 'mic_failed'; readonly error: MicErrorKind }
  /** Segundo local entre los mensajes `time` del gateway (que llegan cada 15 s o 5 s). */
  | { readonly type: 'tick' };

export const initialRoomState: RoomState = {
  phase: 'connecting',
  connected: false,
  interviewer: 'idle',
  remainingSeconds: null,
  captions: [],
  epoch: 0,
  finishing: false,
  outcome: null,
  engine: null,
};

/** Motivo de `closed` -> resultado. `reason` es un VoiceEndReason o 'error' (texto libre en el contrato). */
export function outcomeFromClose(reason: string): RoomOutcome {
  const parsed = voiceEndReasonSchema.safeParse(reason);
  if (!parsed.success) return { kind: 'dropped', reason: 'error' };
  const value: VoiceEndReason = parsed.data;
  if (ROUND_CLOSING_END_REASONS.includes(value)) {
    return { kind: 'finished', reason: value as ClosingReason };
  }
  return { kind: 'dropped', reason: value as 'disconnected' | 'provider_error' };
}

export function outcomeFromError(code: ServerErrorCode): RoomOutcome {
  return code === 'quota_exceeded' ? { kind: 'quota' } : { kind: 'dropped', reason: code };
}

/**
 * El primer resultado manda, salvo que llegue la confirmación de que la ronda sí se cerró
 * (p. ej. `error` seguido de `closed: completed`): eso siempre gana.
 */
function settle(state: RoomState, outcome: RoomOutcome): RoomState {
  const keep = state.outcome !== null && outcome.kind !== 'finished';
  return {
    ...state,
    phase: 'ended',
    connected: false,
    interviewer: 'idle',
    finishing: false,
    outcome: keep ? state.outcome : outcome,
  };
}

export function roomReducer(state: RoomState, event: RoomEvent): RoomState {
  switch (event.type) {
    case 'connect':
      return {
        ...state,
        phase: 'connecting',
        connected: false,
        interviewer: 'idle',
        finishing: false,
        outcome: null,
        engine: null,
        epoch: state.epoch + 1,
      };
    case 'socket_open':
      return state.phase === 'ended' ? state : { ...state, connected: true };
    case 'socket_closed':
      return state.phase === 'ended'
        ? state
        : settle(state, { kind: 'dropped', reason: 'disconnected' });
    case 'finish_requested':
      return state.phase === 'live' ? { ...state, finishing: true } : state;
    case 'mic_failed':
      return settle(state, { kind: 'mic', error: event.error });
    case 'tick':
      if (state.phase !== 'live' || state.remainingSeconds === null) return state;
      return { ...state, remainingSeconds: Math.max(0, state.remainingSeconds - 1) };
    case 'server':
      return onServer(state, event.message);
  }
}

function onServer(state: RoomState, message: ServerMessage): RoomState {
  // Tras el cierre solo cuenta la confirmación de que la ronda terminó.
  if (state.phase === 'ended' && message.type !== 'closed') return state;
  switch (message.type) {
    case 'ready':
      return {
        ...state,
        phase: 'live',
        connected: true,
        interviewer: 'listening',
        remainingSeconds: message.remainingSeconds,
      };
    case 'transcript':
      return { ...state, captions: mergeCaption(state.captions, message, state.epoch) };
    case 'state':
      return { ...state, interviewer: message.value };
    case 'time':
      return { ...state, remainingSeconds: message.remainingSeconds };
    case 'interrupted':
      return { ...state, interviewer: 'listening' };
    case 'turn_complete':
      return state;
    case 'engine':
      return { ...state, engine: message.name };
    // F7: las frases para la voz del navegador las consume la sesión (BehavioralSession).
    case 'speak':
      return state;
    // F6: los resaltados de la defensa no cambian la sala; los consume quien escucha (useVoiceRoom).
    case 'show_code':
    case 'show_evidence':
      return state;
    case 'closed':
      return settle(state, outcomeFromClose(message.reason));
    case 'error':
      // Un mensaje nuestro mal formado no corta una sesión ya en vivo.
      if (message.code === 'bad_message' && state.phase === 'live') return state;
      return settle(state, outcomeFromError(message.code));
  }
}

/** Qué pantalla de cierre corresponde a un resultado. */
export type OutcomeView = 'thanks' | 'recover' | 'quota' | 'mic';

export function outcomeView(outcome: RoomOutcome): OutcomeView {
  switch (outcome.kind) {
    case 'finished':
      return 'thanks';
    case 'dropped':
      return 'recover';
    case 'quota':
      return 'quota';
    case 'mic':
      return 'mic';
  }
}

/**
 * Tras un corte, con el resumen fresco de GET /candidate/interview:
 * - reconnect: la ronda sigue abierta y quedan reconexiones (o nunca empezó).
 * - finished: la API ya la dio por cerrada.
 * - contact: no quedan reconexiones; el candidato debe escribir a la empresa.
 * Sin resumen (fallo de red) se ofrece reconectar: el ticket responde 409 si ya no se puede.
 */
export type RecoveryDecision = 'reconnect' | 'finished' | 'contact';

export function recoveryDecision(summary: BehavioralRoundSummary | null): RecoveryDecision {
  if (!summary) return 'reconnect';
  switch (summary.status) {
    case 'PENDING':
      return 'reconnect';
    case 'IN_PROGRESS':
      return summary.reconnectsLeft > 0 ? 'reconnect' : 'contact';
    case 'COMPLETED':
    case 'EVALUATING':
    case 'EVALUATED':
    case 'FAILED':
      return 'finished';
  }
}
