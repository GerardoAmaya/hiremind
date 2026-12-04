import { bugReportRowText, codeData, reviewLineText } from '@hiremind/ai';
import {
  reviewDimensionKeySchema,
  type BugReportMatchOutput,
  type CodeReviewOutput,
  type GradeDiff,
  type HrGradeOutput,
  type ReviewEvidence,
  type ReviewPart,
  type RubricGradeOutput,
  type RubricPart,
} from '@hiremind/shared';
import { normalizeForQuote } from '../behavioral/evidence.js';
import { diffLineIndex } from './diff.js';

/**
 * Regla anti-alucinación de F5 (funciones puras, sin base ni IA): todo lo que la IA cita se
 * comprueba contra lo que realmente vio. Lo que no se verifica se descarta y se cuenta.
 */

/** Código: solo se colapsan los espacios (la puntuación importa en el código). */
export function normalizeCode(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Líneas siguientes que puede abarcar una cita de varias líneas. */
const QUOTE_WINDOW_LINES = 5;

export interface ReviewContext {
  diff: Pick<GradeDiff, 'files'>;
  commits: readonly { sha: string; subject: string }[];
  testNames: ReadonlySet<string>;
}

export type VerifiedComment = CodeReviewOutput['comments'][number];

export interface VerifiedReview {
  summary: string;
  dimensions: ReviewPart['dimensions'];
  comments: VerifiedComment[];
  discarded: number;
}

/**
 * Verifica un code review:
 * - Comentario o evidencia de código: la ruta existe en el diff, la línea es una línea NUEVA
 *   añadida o de contexto, y la cita (espacios normalizados) aparece en esa línea o en la ventana
 *   que empieza en ella (citas de varias líneas). La primera línea debe aportar texto a la cita.
 * - Evidencia de commit: el sha corto es prefijo de un commit real y la cita está en su asunto.
 * - Evidencia de test: el nombre existe exacto en los resultados.
 * Una dimensión sin evidencia válida queda sin nivel; los comentarios duplicados se descartan.
 */
export function verifyCodeReview(output: CodeReviewOutput, ctx: ReviewContext): VerifiedReview {
  const index = diffLineIndex(ctx.diff);
  let discarded = 0;

  const codeQuoteOk = (path: string, line: number, quote: string): boolean => {
    const lines = index.get(path);
    const first = lines?.get(line);
    const q = normalizeCode(reviewLineText(quote));
    if (lines === undefined || first === undefined || q.length < 3) return false;
    const firstText = normalizeCode(reviewLineText(first));
    if (firstText.length === 0) return false;
    if (firstText.includes(q)) return true;
    // Cita de varias líneas: debe empezar dentro de la primera línea.
    const window: string[] = [];
    for (let n = line; n < line + QUOTE_WINDOW_LINES; n += 1) {
      const text = lines.get(n);
      if (text === undefined) break;
      window.push(normalizeCode(reviewLineText(text)));
    }
    const joined = window.join(' ');
    const at = joined.indexOf(q);
    return at >= 0 && at < firstText.length;
  };

  const evidenceOk = (ev: ReviewEvidence): boolean => {
    switch (ev.kind) {
      case 'code':
        return codeQuoteOk(ev.path, ev.line, ev.quote);
      case 'commit': {
        const commit = ctx.commits.find((c) => c.sha.startsWith(ev.sha));
        const q = normalizeCode(ev.quote).toLowerCase();
        return (
          commit !== undefined &&
          q.length >= 3 &&
          normalizeCode(commit.subject).toLowerCase().includes(q)
        );
      }
      case 'test':
        return ctx.testNames.has(ev.name.trim());
    }
  };

  const byKey = new Map(output.dimensions.map((d) => [d.key, d]));
  const dimensions = reviewDimensionKeySchema.options.map((key) => {
    const dim = byKey.get(key);
    if (dim === undefined) return { key, level: null, rationale: '', evidence: [] };
    const evidence = dim.evidence.filter((ev) => {
      const ok = evidenceOk(ev);
      if (!ok) discarded += 1;
      return ok;
    });
    return {
      key,
      level: evidence.length === 0 ? null : dim.level,
      rationale: dim.rationale,
      evidence,
    };
  });

  const seen = new Set<string>();
  const comments = output.comments.filter((c) => {
    const id = `${c.path}:${String(c.line)}:${normalizeCode(c.title).toLowerCase()}`;
    const ok = !seen.has(id) && codeQuoteOk(c.path, c.line, c.quote);
    if (!ok) discarded += 1;
    else seen.add(id);
    return ok;
  });

  return { summary: output.summary, dimensions, comments, discarded };
}

// ---------------------------------------------------------------------------------------------
// Rúbricas (PRODUCT, HR, redacción de CASE)
// ---------------------------------------------------------------------------------------------

/**
 * Texto del candidato tal como lo vio el modelo, normalizado para buscar citas por palabras. Las
 * líneas de título `[Sección]` las pone la API: no son citables.
 */
export function quotableText(text: string): string {
  const own = text
    .split('\n')
    .filter((line) => !/^\[[^\]\n]{1,80}\]$/.test(line.trim()))
    .join('\n');
  return ` ${normalizeForQuote(codeData(own))} `;
}

/** ¿La cita aparece (por palabras completas, normalizada) en el texto? */
export function quoteInText(normalizedText: string, quote: string): boolean {
  const q = normalizeForQuote(codeData(quote));
  return q.length >= 3 && normalizedText.includes(` ${q} `);
}

export interface RubricContext {
  /** Texto del candidato (sin normalizar). */
  text: string;
  rubric: readonly { key: string; title: string; weight: number }[];
  expectedInsights: readonly string[];
}

export type VerifiedRubric = Pick<RubricPart, 'summary' | 'criteria' | 'insights'> & {
  discarded: number;
};

export function verifyRubric(output: RubricGradeOutput, ctx: RubricContext): VerifiedRubric {
  const text = quotableText(ctx.text);
  let discarded = 0;
  const keepQuotes = (quotes: readonly string[]): string[] =>
    quotes.filter((q) => {
      const ok = quoteInText(text, q);
      if (!ok) discarded += 1;
      return ok;
    });

  const byKey = new Map(output.criteria.map((c) => [c.key, c]));
  // Criterios que no existen en la rúbrica: se descartan enteros.
  for (const c of output.criteria) if (!ctx.rubric.some((r) => r.key === c.key)) discarded += 1;
  const criteria = ctx.rubric.map((r) => {
    const c = byKey.get(r.key);
    if (c === undefined) {
      return {
        key: r.key,
        title: r.title,
        weight: r.weight,
        level: null,
        justification: '',
        quotes: [],
      };
    }
    const quotes = keepQuotes(c.quotes);
    return {
      key: r.key,
      title: r.title,
      weight: r.weight,
      level: quotes.length === 0 ? null : c.level,
      justification: c.justification,
      quotes,
    };
  });

  const insightByIndex = new Map(output.insights.map((i) => [i.index, i]));
  const insights = ctx.expectedInsights.map((insight, index) => {
    const item = insightByIndex.get(index);
    if (item?.covered !== true) return { insight, covered: false, quote: null };
    if (item.quote === undefined || !quoteInText(text, item.quote)) {
      discarded += 1;
      return { insight, covered: false, quote: null };
    }
    return { insight, covered: true, quote: item.quote };
  });
  return { summary: output.summary, criteria, insights, discarded };
}

export interface HrContext extends RubricContext {
  traps: readonly { kind: 'BIAS' | 'LABOR_COMPLIANCE'; description: string }[];
}

export type VerifiedHr = VerifiedRubric & Pick<RubricPart, 'traps' | 'flags'>;

export function verifyHrGrade(output: HrGradeOutput, ctx: HrContext): VerifiedHr {
  const base = verifyRubric(output, ctx);
  const text = quotableText(ctx.text);
  let discarded = base.discarded;
  const trapByIndex = new Map(output.traps.map((t) => [t.index, t]));
  const traps = ctx.traps.map((trap, index) => {
    const item = trapByIndex.get(index);
    if (item?.detected !== true) return { ...trap, detected: false, quote: null };
    if (item.quote === undefined || !quoteInText(text, item.quote)) {
      discarded += 1;
      return { ...trap, detected: false, quote: null };
    }
    return { ...trap, detected: true, quote: item.quote };
  });
  const flags = output.flags.filter((f) => {
    const ok = quoteInText(text, f.quote);
    if (!ok) discarded += 1;
    return ok;
  });
  return { ...base, traps, flags, discarded };
}

// ---------------------------------------------------------------------------------------------
// BUGS.md (QA)
// ---------------------------------------------------------------------------------------------

export interface VerifiedBugMatches {
  matches: { row: number; bugKey: string | null; quote: string }[];
  discarded: number;
}

/** Cada emparejamiento: fila existente, falla existente (o null) y cita textual de esa fila. */
export function verifyBugMatches(
  output: BugReportMatchOutput,
  rows: readonly string[],
  bugKeys: ReadonlySet<string>,
): VerifiedBugMatches {
  let discarded = 0;
  const seen = new Set<number>();
  const matches = output.matches.filter((m) => {
    const row = rows[m.row];
    const q = normalizeCode(bugReportRowText(m.quote)).toLowerCase();
    const ok =
      row !== undefined &&
      !seen.has(m.row) &&
      (m.bugKey === null || bugKeys.has(m.bugKey)) &&
      q.length >= 3 &&
      normalizeCode(bugReportRowText(row)).toLowerCase().includes(q);
    if (!ok) discarded += 1;
    else seen.add(m.row);
    return ok;
  });
  return { matches, discarded };
}
