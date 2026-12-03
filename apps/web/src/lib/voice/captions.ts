import type { Speaker } from '@hiremind/shared';

/** Una línea de subtítulos: un turno de un hablante dentro de una sesión de voz. */
export interface Caption {
  /** `${epoch}:${speaker}:${turnId}`: los turnId se reinician en cada sesión (reconexión). */
  readonly key: string;
  readonly speaker: Speaker;
  readonly text: string;
  readonly final: boolean;
}

export interface CaptionUpdate {
  readonly speaker: Speaker;
  readonly text: string;
  readonly turnId: number;
  readonly final: boolean;
}

/** Líneas que se conservan en memoria (la transcripción real la guarda el gateway). */
export const MAX_CAPTIONS = 200;

/**
 * Fusiona un mensaje `transcript` en la lista de subtítulos.
 * - Los parciales del mismo turno comparten turnId. El contrato no fija si llegan acumulados o como
 *   fragmentos, así que se aceptan ambos: si el texto nuevo empieza con el anterior, lo reemplaza;
 *   si no, se concatena.
 * - El final reemplaza el texto del turno. Un parcial que llegue después del final se ignora.
 */
export function mergeCaption(
  captions: readonly Caption[],
  update: CaptionUpdate,
  epoch = 0,
): readonly Caption[] {
  const key = `${epoch}:${update.speaker}:${update.turnId}`;
  const index = captions.findIndex((c) => c.key === key);

  if (index === -1) {
    const text = update.text.trimStart();
    if (text.trim() === '') return captions;
    const next = [...captions, { key, speaker: update.speaker, text, final: update.final }];
    return next.length > MAX_CAPTIONS ? next.slice(next.length - MAX_CAPTIONS) : next;
  }

  const current = captions[index];
  if (!current || (current.final && !update.final)) return captions;
  let text: string;
  if (update.final) {
    text = update.text.trim() || current.text;
  } else if (update.text.startsWith(current.text)) {
    text = update.text;
  } else {
    text = current.text + update.text;
  }
  const merged: Caption = { ...current, text, final: update.final };
  return captions.map((c, i) => (i === index ? merged : c));
}
