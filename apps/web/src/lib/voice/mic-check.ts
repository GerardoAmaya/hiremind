/** Por qué no se pudo abrir el micrófono, para mostrar una salida concreta al candidato. */
export type MicErrorKind = 'denied' | 'no_device' | 'in_use' | 'unsupported' | 'unknown';

const DENIED = ['NotAllowedError', 'PermissionDeniedError', 'SecurityError'];
const NO_DEVICE = ['NotFoundError', 'DevicesNotFoundError', 'OverconstrainedError'];
const IN_USE = ['NotReadableError', 'TrackStartError', 'AbortError'];

/** Traduce el error de getUserMedia (DOMException, por nombre) a un caso de la UI. */
export function micErrorKind(error: unknown): MicErrorKind {
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name: unknown }).name)
      : '';
  if (DENIED.includes(name)) return 'denied';
  if (NO_DEVICE.includes(name)) return 'no_device';
  if (IN_USE.includes(name)) return 'in_use';
  if (name === 'TypeError') return 'unsupported';
  return 'unknown';
}

export type SupportGap = 'secure_context' | 'media_devices' | 'audio_worklet' | 'websocket';

/** Lo mínimo de window que necesita la comprobación (inyectable en tests). */
export interface SupportEnv {
  readonly isSecureContext: boolean;
  readonly navigator: { readonly mediaDevices?: { readonly getUserMedia?: unknown } | undefined };
  readonly AudioWorkletNode?: unknown;
  readonly WebSocket?: unknown;
}

/** Comprueba que el navegador puede hacer la ronda. Devuelve lo que falta (vacío = todo bien). */
export function browserSupportGaps(env: SupportEnv): SupportGap[] {
  const gaps: SupportGap[] = [];
  if (!env.isSecureContext) gaps.push('secure_context');
  if (typeof env.navigator.mediaDevices?.getUserMedia !== 'function') gaps.push('media_devices');
  if (typeof env.AudioWorkletNode !== 'function') gaps.push('audio_worklet');
  if (typeof env.WebSocket !== 'function') gaps.push('websocket');
  return gaps;
}
