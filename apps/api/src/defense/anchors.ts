import type { DefenseBankSection } from '@hiremind/ai';
import {
  DEFENSE_ANCHOR_MAX_LINES,
  DEFENSE_QUESTIONS,
  DEFENSE_SNAPSHOT_FILE_MAX_BYTES,
  DEFENSE_SNAPSHOT_MAX_FILES,
  DEFENSE_SNAPSHOT_MAX_TOTAL_BYTES,
  type DefenseBankOutput,
  type DefenseDiscardReason,
  type DefenseMode,
  type DefenseQuestion,
  type DefenseQuestionKind,
} from '@hiremind/shared';
import { normalizeForQuote } from '../behavioral/evidence.js';
import { normalizeCode } from '../grading/verify.js';

/** Archivo del repo en el SHA entregado, ya acotado por los topes del snapshot. */
export interface SnapshotFile {
  path: string;
  content: string;
  lines: number;
  bytes: number;
  truncated: boolean;
}

export interface VerifiedBank {
  /** Todas las candidatas: elegidas (order 1..3), alternas y descartadas con su motivo. */
  questions: DefenseQuestion[];
  discarded: number;
  /** Rutas de los archivos que usan las preguntas verificadas (lo que va al snapshot). */
  usedPaths: string[];
}

/** Líneas de un archivo (sin la línea vacía final que deja el último salto). */
export function splitLines(content: string): string[] {
  const lines = content.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * Acota un archivo a DEFENSE_SNAPSHOT_FILE_MAX_BYTES (cortando en el último salto de línea para no
 * dejar una línea a medias ni un carácter UTF-8 partido).
 */
export function capFile(path: string, raw: string): SnapshotFile {
  const buffer = Buffer.from(raw, 'utf8');
  let content = raw;
  let truncated = false;
  if (buffer.byteLength > DEFENSE_SNAPSHOT_FILE_MAX_BYTES) {
    const cut = buffer.subarray(0, DEFENSE_SNAPSHOT_FILE_MAX_BYTES).toString('utf8');
    const lastBreak = cut.lastIndexOf('\n');
    content = lastBreak > 0 ? cut.slice(0, lastBreak + 1) : cut.replace(/�$/u, '');
    truncated = true;
  }
  return {
    path,
    content,
    lines: splitLines(content).length,
    bytes: Buffer.byteLength(content, 'utf8'),
    truncated,
  };
}

/**
 * Rutas a bajar de GitHub: las de las anclas de código en el orden en que las propuso la IA,
 * sin repetir y hasta DEFENSE_SNAPSHOT_MAX_FILES. Las demás anclas quedan como file_not_found.
 */
export function pathsToFetch(output: DefenseBankOutput): string[] {
  const paths: string[] = [];
  for (const q of output.questions) {
    if (q.anchor.kind !== 'code' || paths.includes(q.anchor.path)) continue;
    if (paths.length >= DEFENSE_SNAPSHOT_MAX_FILES) break;
    paths.push(q.anchor.path);
  }
  return paths;
}

/** Aplica el tope total del snapshot: los archivos que ya no caben quedan fuera (null). */
export function capTotal(files: readonly (SnapshotFile | null)[]): (SnapshotFile | null)[] {
  let total = 0;
  return files.map((file) => {
    if (file === null) return null;
    if (total + file.bytes > DEFENSE_SNAPSHOT_MAX_TOTAL_BYTES) return null;
    total += file.bytes;
    return file;
  });
}

type Check =
  { ok: true; excerpt: string; label: string } | { ok: false; reason: DefenseDiscardReason };

function checkCode(
  anchor: { path: string; startLine: number; endLine: number; quote: string },
  files: ReadonlyMap<string, SnapshotFile>,
): Check {
  const file = files.get(anchor.path);
  if (file === undefined) return { ok: false, reason: 'file_not_found' };
  const span = anchor.endLine - anchor.startLine;
  if (span < 0 || span >= DEFENSE_ANCHOR_MAX_LINES || anchor.endLine > file.lines) {
    return { ok: false, reason: 'range_not_found' };
  }
  const lines = splitLines(file.content).slice(anchor.startLine - 1, anchor.endLine);
  const quote = normalizeCode(anchor.quote);
  if (quote.length < 3 || !normalizeCode(lines.join('\n')).includes(quote)) {
    return { ok: false, reason: 'quote_not_found' };
  }
  return { ok: true, excerpt: lines.join('\n'), label: anchor.path };
}

function checkEvidence(
  anchor: { ref: string; quote: string },
  sections: ReadonlyMap<string, DefenseBankSection>,
): Check {
  const section = sections.get(anchor.ref);
  if (section === undefined) return { ok: false, reason: 'section_not_found' };
  const quote = normalizeForQuote(anchor.quote);
  // Por palabras completas, como la verificación de la evaluación conductual.
  if (quote.length < 3 || !` ${normalizeForQuote(section.text)} `.includes(` ${quote} `)) {
    return { ok: false, reason: 'quote_not_found' };
  }
  return { ok: true, excerpt: section.text, label: section.label };
}

const KIND_ORDER: readonly DefenseQuestionKind[] = ['decision', 'scenario', 'missing'];

/**
 * Regla anti-alucinación del banco (función pura). Cada ancla se verifica contra el snapshot:
 * - code: el archivo se bajó, el rango existe (máx. DEFENSE_ANCHOR_MAX_LINES) y la cita normalizada
 *   aparece dentro de esas líneas;
 * - evidence: la sección existe en la entrega y la cita aparece textual (por palabras completas).
 * Una ancla repetida con el mismo tipo se descarta como `duplicate`. De las verificadas se eligen
 * 3: la primera de decisión, de escenario y de lo que falta; si falta un tipo, se completa con las
 * demás verificadas en orden. Ids q1..qN por la posición que propuso la IA.
 */
export function verifyBank(
  output: DefenseBankOutput,
  context: {
    mode: DefenseMode;
    files: ReadonlyMap<string, SnapshotFile>;
    sections: readonly DefenseBankSection[];
  },
): VerifiedBank {
  const sections = new Map(context.sections.map((s) => [s.ref, s]));
  const seen = new Set<string>();
  const questions: DefenseQuestion[] = output.questions.map((q, index) => {
    const id = `q${String(index + 1)}`;
    const base = {
      id,
      kind: q.kind,
      question: q.question,
      rationale: q.rationale,
      keyPoints: q.keyPoints,
      followUps: q.followUps,
      order: null,
    };
    let check: Check;
    if (q.anchor.kind !== context.mode) {
      // Ancla del otro modo (código en un caso de entregable o al revés): no se puede verificar.
      check = {
        ok: false,
        reason: q.anchor.kind === 'code' ? 'file_not_found' : 'section_not_found',
      };
    } else {
      check =
        q.anchor.kind === 'code'
          ? checkCode(q.anchor, context.files)
          : checkEvidence(q.anchor, sections);
    }
    const anchorKey =
      q.anchor.kind === 'code'
        ? `${q.kind}|code|${q.anchor.path}:${String(q.anchor.startLine)}-${String(q.anchor.endLine)}`
        : `${q.kind}|evidence|${q.anchor.ref}`;
    if (check.ok) {
      if (seen.has(anchorKey)) check = { ok: false, reason: 'duplicate' };
      else seen.add(anchorKey);
    }
    const anchor =
      q.anchor.kind === 'code'
        ? {
            kind: 'code' as const,
            path: q.anchor.path,
            startLine: q.anchor.startLine,
            endLine: q.anchor.endLine,
            quote: q.anchor.quote,
            excerpt: check.ok ? check.excerpt : '',
          }
        : {
            kind: 'evidence' as const,
            ref: q.anchor.ref,
            label: check.ok ? check.label : '',
            quote: q.anchor.quote,
            excerpt: check.ok ? check.excerpt : '',
          };
    return check.ok
      ? { ...base, anchor, status: 'alternate' as const, discardReason: null }
      : { ...base, anchor, status: 'discarded' as const, discardReason: check.reason };
  });

  const verified = questions.filter((q) => q.status !== 'discarded');
  const picked: DefenseQuestion[] = [];
  for (const kind of KIND_ORDER) {
    const first = verified.find((q) => q.kind === kind && !picked.includes(q));
    if (first !== undefined) picked.push(first);
  }
  for (const q of verified) {
    if (picked.length >= DEFENSE_QUESTIONS) break;
    if (!picked.includes(q)) picked.push(q);
  }
  const selected = new Map(picked.slice(0, DEFENSE_QUESTIONS).map((q, i) => [q.id, i + 1]));
  const final = questions.map((q) => {
    const order = selected.get(q.id);
    return order === undefined ? q : { ...q, status: 'selected' as const, order };
  });
  const usedPaths = [
    ...new Set(
      final.flatMap((q) =>
        q.status !== 'discarded' && q.anchor.kind === 'code' ? [q.anchor.path] : [],
      ),
    ),
  ];
  return {
    questions: final,
    discarded: final.filter((q) => q.status === 'discarded').length,
    usedPaths,
  };
}

/** Las 3 preguntas elegidas, en el orden de la llamada. */
export function selectedQuestions(questions: readonly DefenseQuestion[]): DefenseQuestion[] {
  return questions
    .filter((q) => q.status === 'selected' && q.order !== null)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}
