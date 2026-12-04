import {
  REDACTED_QUOTE,
  type Language,
  type ReportEvidenceRef,
  type ReportFinding,
  type ResolvedEvidence,
  type VerdictOutput,
} from '@hiremind/shared';
import { normalizeForQuote } from '../behavioral/evidence.js';

/** Segmento del candidato: `index` es su posición en la transcripción completa de la ronda. */
export interface CatalogSegment {
  index: number;
  text: string;
  startMs: number;
}

/**
 * Catálogo de evidencia de UNA entrevista: lo único a lo que puede apuntar un enlace de la IA.
 * Lo arma la API desde la base (transcripciones, calificación y comentarios verificados).
 */
export interface EvidenceCatalog {
  language: Language;
  behavioral: CatalogSegment[];
  defense: CatalogSegment[];
  /** Modo TECHNICAL_INTERVIEW: segmentos del candidato en la entrevista técnica. */
  technical: CatalogSegment[];
  tests: { storyKey: string; criterionKey: string; passed: number; total: number }[];
  comments: {
    id: string;
    path: string;
    line: number;
    severity: string;
    dimension: string;
    title: string;
    quote: string;
  }[];
  rubric: { key: string; title: string; level: number | null; justification: string }[];
  qaBugs: { key: string; title: string; severity: string; caught: boolean }[];
}

export function emptyCatalog(language: Language): EvidenceCatalog {
  return {
    language,
    behavioral: [],
    defense: [],
    technical: [],
    tests: [],
    comments: [],
    rubric: [],
    qaBugs: [],
  };
}

/** Llave canónica de un enlace (sin la cita): dos enlaces al mismo ítem son el mismo. */
export function evidenceKey(ref: ReportEvidenceRef): string {
  switch (ref.kind) {
    case 'behavioral_quote':
    case 'defense_quote':
    case 'technical_quote':
      return `${ref.kind}:${String(ref.segmentIndex)}`;
    case 'test_criterion':
      return `${ref.kind}:${ref.storyKey}/${ref.criterionKey}`;
    case 'review_comment':
      return `${ref.kind}:${ref.commentId}`;
    case 'rubric_criterion':
      return `${ref.kind}:${ref.key}`;
    case 'qa_bug':
      return `${ref.kind}:${ref.bugKey}`;
  }
}

const L: Record<
  Language,
  {
    behavioral: string;
    defense: string;
    technical: string;
    segment: string;
    tests: string;
    level: string;
    caught: string;
    missed: string;
  }
> = {
  es: {
    behavioral: 'Ronda conductual',
    defense: 'Defensa',
    technical: 'Entrevista técnica',
    segment: 'segmento',
    tests: 'tests',
    level: 'nivel',
    caught: 'detectada',
    missed: 'no detectada',
  },
  en: {
    behavioral: 'Behavioral round',
    defense: 'Defense',
    technical: 'Technical interview',
    segment: 'segment',
    tests: 'tests',
    level: 'level',
    caught: 'caught',
    missed: 'missed',
  },
};

/** mm:ss desde el inicio de la ronda. */
export function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** La cita aparece (normalizada, por palabras completas) dentro del texto del segmento. */
export function quoteInText(quote: string, text: string): boolean {
  const q = normalizeForQuote(quote);
  return q.length >= 3 && ` ${normalizeForQuote(text)} `.includes(` ${q} `);
}

/**
 * Regla anti-alucinación del informe: el enlace vale solo si resuelve a un ítem existente de ESTA
 * entrevista (y, en las citas, si la cita aparece textual en ese segmento del candidato). Devuelve
 * la evidencia resuelta (etiqueta legible y extracto) o null si se descarta.
 */
export function resolveEvidence(
  ref: ReportEvidenceRef,
  catalog: EvidenceCatalog,
): ResolvedEvidence | null {
  const t = L[catalog.language];
  switch (ref.kind) {
    case 'behavioral_quote':
    case 'defense_quote':
    case 'technical_quote': {
      const segments =
        ref.kind === 'behavioral_quote'
          ? catalog.behavioral
          : ref.kind === 'defense_quote'
            ? catalog.defense
            : catalog.technical;
      const segment = segments.find((s) => s.index === ref.segmentIndex);
      if (segment === undefined || !quoteInText(ref.quote, segment.text)) return null;
      const round =
        ref.kind === 'behavioral_quote'
          ? t.behavioral
          : ref.kind === 'defense_quote'
            ? t.defense
            : t.technical;
      return {
        ref,
        label: `${round}, ${t.segment} ${String(segment.index)} (${clock(segment.startMs)})`,
        excerpt: cut(segment.text, 600),
        startMs: segment.startMs,
      };
    }
    case 'test_criterion': {
      const c = catalog.tests.find(
        (x) => x.storyKey === ref.storyKey && x.criterionKey === ref.criterionKey,
      );
      if (c === undefined) return null;
      return {
        ref,
        label: `${c.storyKey} / ${c.criterionKey}: ${String(c.passed)}/${String(c.total)} ${t.tests}`,
        excerpt: null,
        startMs: null,
      };
    }
    case 'review_comment': {
      const c = catalog.comments.find((x) => x.id === ref.commentId);
      if (c === undefined) return null;
      return {
        ref,
        label: cut(`${c.path}:${String(c.line)} · ${c.severity} · ${c.title}`, 300),
        excerpt: cut(c.quote, 600),
        startMs: null,
      };
    }
    case 'rubric_criterion': {
      const c = catalog.rubric.find((x) => x.key === ref.key);
      if (c === undefined) return null;
      const level = c.level === null ? 'n/a' : `${String(c.level)}/4`;
      return {
        ref,
        label: cut(`${c.key} · ${c.title} (${t.level} ${level})`, 300),
        excerpt: cut(c.justification, 600) || null,
        startMs: null,
      };
    }
    case 'qa_bug': {
      const b = catalog.qaBugs.find((x) => x.key === ref.bugKey);
      if (b === undefined) return null;
      return {
        ref,
        label: cut(`${b.key} · ${b.title} (${b.severity}, ${b.caught ? t.caught : t.missed})`, 300),
        excerpt: null,
        startMs: null,
      };
    }
  }
}

export interface VerifiedNarrative {
  justification: string;
  strengths: ReportFinding[];
  concerns: ReportFinding[];
  /** Enlaces verificados (únicos por ítem). */
  verifiedLinks: number;
  /** Enlaces descartados por no resolver. */
  discarded: number;
}

/**
 * Verifica todos los enlaces de la narrativa: descarta los que no resuelven y los duplicados
 * dentro de un mismo hallazgo; un hallazgo sin enlaces válidos se descarta entero.
 */
export function verifyNarrative(
  output: VerdictOutput,
  catalog: EvidenceCatalog,
): VerifiedNarrative {
  let discarded = 0;
  const unique = new Set<string>();
  const keep = (findings: VerdictOutput['strengths']): ReportFinding[] =>
    findings.flatMap((finding) => {
      const seen = new Set<string>();
      const evidence = finding.evidence.flatMap((ref) => {
        const key = evidenceKey(ref);
        const resolved = seen.has(key) ? null : resolveEvidence(ref, catalog);
        if (resolved === null) {
          discarded += 1;
          return [];
        }
        seen.add(key);
        unique.add(key);
        return [resolved];
      });
      return evidence.length === 0
        ? []
        : [{ title: finding.title, detail: finding.detail, evidence }];
    });
  const strengths = keep(output.strengths);
  const concerns = keep(output.concerns);
  return {
    justification: output.justification,
    strengths,
    concerns,
    verifiedLinks: unique.size,
    discarded,
  };
}

/**
 * Purga (retención o pedido del candidato): reemplaza las citas y los extractos de transcripción
 * por REDACTED_QUOTE / null. Recorre cualquier JSON (narrativa del informe, resultados de las
 * evaluaciones) y toca solo las llaves de cita, sin cambiar la forma.
 */
export function redactQuotes<T>(value: T): T {
  const walk = (node: unknown, parentKind: string | undefined): unknown => {
    if (Array.isArray(node)) return node.map((item) => walk(item, parentKind));
    if (node === null || typeof node !== 'object') return node;
    const entries = Object.entries(node as Record<string, unknown>);
    const kind = (node as { kind?: unknown }).kind;
    const ownKind = typeof kind === 'string' ? kind : parentKind;
    return Object.fromEntries(
      entries.map(([key, child]) => {
        if ((key === 'quote' || key === 'evidenceQuote') && typeof child === 'string') {
          // Las citas de código (comentarios del review) no son datos de voz: se conservan.
          return [key, ownKind === 'review_comment' || ownKind === 'code' ? child : REDACTED_QUOTE];
        }
        if (key === 'excerpt' && typeof child === 'string' && isTranscriptEvidence(node)) {
          return [key, null];
        }
        return [key, walk(child, ownKind)];
      }),
    );
  };
  return walk(value, undefined) as T;
}

function isTranscriptEvidence(node: object): boolean {
  const ref = (node as { ref?: { kind?: unknown } }).ref;
  return (
    ref?.kind === 'behavioral_quote' ||
    ref?.kind === 'defense_quote' ||
    ref?.kind === 'technical_quote'
  );
}
