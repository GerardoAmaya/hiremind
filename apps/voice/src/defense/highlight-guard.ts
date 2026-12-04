import {
  SHOW_CODE_TOOL,
  SHOW_EVIDENCE_TOOL,
  showCodeArgsSchema,
  showEvidenceArgsSchema,
  type VoiceRedeemDefense,
} from '@hiremind/shared';

/** Motivo de rechazo que se le devuelve al modelo (texto fijo, nunca datos del candidato). */
export type HighlightRejection =
  | 'invalid_arguments'
  | 'wrong_tool_for_mode'
  | 'unknown_question'
  | 'path_not_in_snapshot'
  | 'range_outside_anchor'
  | 'range_outside_file'
  | 'ref_not_allowed';

/** Resaltado aceptado (sin el tiempo: lo pone el gateway al relayarlo). */
export type HighlightTarget =
  | {
      readonly kind: 'code';
      readonly questionId: string;
      readonly path: string;
      readonly startLine: number;
      readonly endLine: number;
    }
  | { readonly kind: 'evidence'; readonly questionId: string; readonly ref: string };

export type HighlightDecision =
  | { readonly ok: true; readonly highlight: HighlightTarget }
  | { readonly ok: false; readonly reason: HighlightRejection };

const reject = (reason: HighlightRejection): HighlightDecision => ({ ok: false, reason });

/**
 * Valida una llamada de `show_code` / `show_evidence` del modelo contra la lista blanca que la API
 * dio en el canje. Nunca se confía en rutas, rangos ni referencias del modelo:
 * - los argumentos pasan el esquema estricto (sin campos extra, rutas simples, rango acotado);
 * - la pregunta existe en el banco de esta sesión;
 * - code: la ruta es un archivo del snapshot; si es la ruta del ancla de esa pregunta, el rango
 *   queda dentro del ancla; si es otro archivo del snapshot, dentro de sus líneas;
 * - evidence: la ref es la del ancla de la pregunta o una sección permitida de la entrega.
 * Función pura: el gateway relaya y registra solo lo que devuelve `ok: true`.
 */
export function checkHighlight(
  name: string,
  args: Readonly<Record<string, unknown>> | undefined,
  defense: VoiceRedeemDefense,
): HighlightDecision {
  if (name === SHOW_CODE_TOOL) {
    if (defense.mode !== 'code') return reject('wrong_tool_for_mode');
    const parsed = showCodeArgsSchema.safeParse(args ?? {});
    if (!parsed.success) return reject('invalid_arguments');
    const { questionId, path, startLine, endLine } = parsed.data;
    const question = defense.questions.find((q) => q.id === questionId);
    if (question === undefined) return reject('unknown_question');
    const file = defense.files.find((f) => f.path === path);
    if (file === undefined) return reject('path_not_in_snapshot');
    const anchor = question.anchor;
    if (anchor.kind === 'code' && anchor.path === path) {
      if (startLine < anchor.startLine || endLine > anchor.endLine) {
        return reject('range_outside_anchor');
      }
    } else if (endLine > file.lines) {
      return reject('range_outside_file');
    }
    return { ok: true, highlight: { kind: 'code', questionId, path, startLine, endLine } };
  }
  if (name === SHOW_EVIDENCE_TOOL) {
    if (defense.mode !== 'evidence') return reject('wrong_tool_for_mode');
    const parsed = showEvidenceArgsSchema.safeParse(args ?? {});
    if (!parsed.success) return reject('invalid_arguments');
    const { questionId, ref } = parsed.data;
    const question = defense.questions.find((q) => q.id === questionId);
    if (question === undefined) return reject('unknown_question');
    const isAnchor = question.anchor.kind === 'evidence' && question.anchor.ref === ref;
    if (!isAnchor && !defense.refs.includes(ref)) return reject('ref_not_allowed');
    return { ok: true, highlight: { kind: 'evidence', questionId, ref } };
  }
  return reject('invalid_arguments');
}
