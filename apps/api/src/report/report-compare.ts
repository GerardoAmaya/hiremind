import {
  COMPARE_EVIDENCE_PER_FINDING,
  COMPARE_TOP_FINDINGS,
  reportNarrativeSchema,
  verdictSchema,
  type CompareFinding,
  type JobCandidateCompareItem,
  type ReportFinding,
  type Verdict,
} from '@hiremind/shared';
import { storedParts } from './report-data.js';

/** Lo que la comparación lee de cada entrevista con informe READY (ya filtrado por empresa). */
export interface CompareSourceRow {
  id: string;
  status: JobCandidateCompareItem['interviewStatus'];
  decision: JobCandidateCompareItem['decision'];
  decidedAt: Date | null;
  dataPurgedAt: Date | null;
  candidate: { id: string; name: string };
  report: {
    score: number | null;
    computedScore: number | null;
    verdict: string | null;
    verdictAdjusted: boolean;
    needsHumanReview: boolean;
    renormalized: boolean;
    parts: unknown;
    narrative: unknown;
    generatedAt: Date | null;
  };
}

const verdictOrNull = (value: string | null): Verdict | null => {
  const parsed = verdictSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

/** Los primeros hallazgos con sus primeras evidencias, conservando las posiciones del informe. */
export function topFindings(findings: readonly ReportFinding[]): CompareFinding[] {
  return findings.slice(0, COMPARE_TOP_FINDINGS).map((finding, index) => ({
    index,
    title: finding.title,
    evidence: finding.evidence
      .slice(0, COMPARE_EVIDENCE_PER_FINDING)
      .map((evidence, evidenceIndex) => ({ evidenceIndex, evidence })),
  }));
}

/**
 * Fila del informe -> columna de la comparación. Copia lo ya calculado (partes, totales,
 * veredicto, narrativa); no recalcula nada ni llama a la IA.
 */
export function toCompareItem(row: CompareSourceRow): JobCandidateCompareItem {
  const narrative = reportNarrativeSchema.safeParse(row.report.narrative);
  const strengths = narrative.success ? narrative.data.strengths : [];
  const concerns = narrative.success ? narrative.data.concerns : [];
  return {
    interviewId: row.id,
    candidateId: row.candidate.id,
    candidateName: row.candidate.name,
    interviewStatus: row.status,
    decision: row.decision,
    decidedAt: row.decision === 'PENDING' ? null : (row.decidedAt?.toISOString() ?? null),
    score: row.report.score,
    computedScore: row.report.computedScore,
    verdict: verdictOrNull(row.report.verdict),
    verdictAdjusted: row.report.verdictAdjusted,
    needsHumanReview: row.report.needsHumanReview,
    renormalized: row.report.renormalized,
    parts: storedParts(row.report.parts),
    strengths: topFindings(strengths),
    concerns: topFindings(concerns),
    strengthCount: strengths.length,
    concernCount: concerns.length,
    narrativeMissing: !narrative.success,
    dataPurged: row.dataPurgedAt !== null,
    generatedAt: row.report.generatedAt?.toISOString() ?? null,
  };
}

/** Puntaje desc (sin puntaje al final), luego nombre: el mismo orden que el comparador. */
export function sortCompareItems(items: JobCandidateCompareItem[]): JobCandidateCompareItem[] {
  return [...items].sort((a, b) => {
    const diff = (b.score ?? -1) - (a.score ?? -1);
    return diff !== 0 ? diff : a.candidateName.localeCompare(b.candidateName);
  });
}
