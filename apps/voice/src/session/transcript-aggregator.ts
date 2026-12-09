import type { Speaker, TranscriptSegmentInput } from '@hiremind/shared';

/** Mensaje de subtítulo listo para el navegador (mismo formato que `transcript` del protocolo). */
export interface TranscriptMessage {
  readonly type: 'transcript';
  readonly speaker: Speaker;
  readonly text: string;
  readonly turnId: number;
  readonly final: boolean;
}

interface OpenTurn {
  readonly turnId: number;
  readonly speaker: Speaker;
  readonly startMs: number;
  raw: string;
  lastMs: number;
}

const MAX_SEGMENT_CHARS = 4_000;
const MAX_SEGMENTS = 2_000;

/**
 * Marcas que la transcripción del proveedor mete cuando no hay habla ("<no speech>", "{pause}",
 * "<noise>"): no son palabras de nadie y ensucian los subtítulos y la evaluación.
 */
const TRANSCRIPT_MARKERS = /<\s*(?:no[ _]?speech|noise|silence)\s*>|\{\s*pause\s*\}/gi;

/** Quita las marcas sin habla, junta espacios y recorta: así llega el texto definitivo. */
export function normalizeTranscript(raw: string): string {
  return raw.replace(TRANSCRIPT_MARKERS, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Arma turnos de subtítulos a partir de los fragmentos del proveedor.
 * Puede haber a la vez un turno abierto por hablante (la transcripción del candidato llega con
 * retraso y se solapa con el inicio de la respuesta). Cada turno nuevo recibe un `turnId` mayor.
 * Todos los tiempos son milisegundos desde el inicio de la sesión.
 */
export class TranscriptAggregator {
  private nextTurnId = 0;
  private readonly open = new Map<Speaker, OpenTurn>();
  private readonly closed: TranscriptSegmentInput[] = [];

  isOpen(speaker: Speaker): boolean {
    return this.open.has(speaker);
  }

  /**
   * Agrega un fragmento. Abre el turno si hace falta (con `startHintMs` si se conoce un inicio
   * más preciso, p. ej. el primer audio). Devuelve el parcial acumulado, o null si no hay texto.
   */
  append(
    speaker: Speaker,
    chunk: string,
    atMs: number,
    startHintMs?: number,
  ): TranscriptMessage | null {
    let turn = this.open.get(speaker);
    if (!turn) {
      // Un fragmento vacío o que solo trae marcas sin habla no abre un turno.
      if (normalizeTranscript(chunk) === '') return null;
      const startMs = Math.max(0, Math.min(atMs, startHintMs ?? atMs));
      turn = { turnId: this.nextTurnId++, speaker, startMs, raw: '', lastMs: atMs };
      this.open.set(speaker, turn);
    }
    turn.raw += chunk;
    turn.lastMs = Math.max(turn.lastMs, atMs);
    return this.message(turn, normalizeTranscript(turn.raw), false);
  }

  /**
   * Cierra el turno abierto del hablante y devuelve el mensaje final (null si no había turno).
   * `endMs` por defecto es el último fragmento recibido.
   */
  close(speaker: Speaker, endMs?: number): TranscriptMessage | null {
    const turn = this.open.get(speaker);
    if (!turn) return null;
    this.open.delete(speaker);
    const text = normalizeTranscript(turn.raw);
    const end = Math.max(turn.startMs, Math.round(endMs ?? turn.lastMs));
    const segmentText = text.slice(0, MAX_SEGMENT_CHARS).trim();
    if (segmentText.length > 0 && this.closed.length < MAX_SEGMENTS) {
      this.closed.push({
        speaker,
        text: segmentText,
        startMs: Math.round(turn.startMs),
        endMs: end,
      });
    }
    return this.message(turn, text, true);
  }

  /** Cierra todo lo abierto (fin de sesión). */
  closeAll(): TranscriptMessage[] {
    const out: TranscriptMessage[] = [];
    for (const speaker of [...this.open.keys()]) {
      const msg = this.close(speaker);
      if (msg) out.push(msg);
    }
    return out;
  }

  /** Segmentos cerrados ordenados por inicio (solo texto definitivo, sin vacíos). */
  segments(): TranscriptSegmentInput[] {
    return [...this.closed].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  }

  private message(turn: OpenTurn, text: string, final: boolean): TranscriptMessage {
    return { type: 'transcript', speaker: turn.speaker, text, turnId: turn.turnId, final };
  }
}
