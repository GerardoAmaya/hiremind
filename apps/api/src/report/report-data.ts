import {
  behavioralEvaluationSchema,
  casePartSchema,
  challengeTemplateKeySchema,
  defenseEvaluationResultSchema,
  gradePartSummarySchema,
  qaPartSchema,
  reportPartSchema,
  reviewPartSchema,
  roundWeightsSchema,
  rubricPartSchema,
  speakerSchema,
  technicalInterviewEvaluationResultSchema,
  technicalInterviewWeightsSchema,
  testsPartSchema,
  DEFAULT_ROUND_WEIGHTS,
  DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS,
  type ChallengeTemplateKey,
  type EvaluationMode,
  type JobCategory,
  type Language,
  type ReportPart,
  type RoundWeights,
  type TechnicalInterviewWeights,
} from '@hiremind/shared';
import { z } from 'zod';
import type { Tx } from '../db/db.service.js';
import { type CatalogSegment, type EvidenceCatalog, emptyCatalog } from './report-evidence.js';

/** Topes del catálogo que ve la IA (lo que sobra no se puede citar). */
export const CATALOG_MAX_SEGMENTS = 200;
export const CATALOG_MAX_ITEMS = 60;

export const reportPartsSchema = z.array(reportPartSchema);
const gradePartsSchema = z.array(gradePartSummarySchema);

/** Todo lo que el informe lee de una entrevista (ya dentro de la transacción de su empresa). */
export interface InterviewForReport {
  id: string;
  status: string;
  candidateId: string;
  candidateName: string;
  dataPurgedAt: Date | null;
  job: {
    id: string;
    title: string;
    level: 'JUNIOR' | 'MID' | 'SENIOR';
    language: Language;
    category: JobCategory;
    evaluationMode: EvaluationMode;
  };
  weights: RoundWeights;
  technicalWeights: TechnicalInterviewWeights;
  template: ChallengeTemplateKey | null;
  behavioralScore: number | null;
  defenseScore: number | null;
  technicalScore: number | null;
  gradeParts: z.infer<typeof gradePartsSchema> | null;
  gradePartial: boolean;
  summaries: {
    behavioral: string | null;
    challenge: string | null;
    defense: string | null;
    technical: string | null;
  };
  catalog: EvidenceCatalog;
  candidateFeedbackEnabled: boolean;
}

async function candidateSegments(tx: Tx, roundId: string | undefined): Promise<CatalogSegment[]> {
  if (roundId === undefined) return [];
  const rows = await tx.transcriptSegment.findMany({
    where: { roundId },
    orderBy: { seq: 'asc' },
    select: { speaker: true, text: true, startMs: true },
  });
  // El índice es la posición en la transcripción COMPLETA (como la ven los evaluadores).
  return rows
    .flatMap((row, index) => {
      const speaker = speakerSchema.safeParse(row.speaker);
      return speaker.success && speaker.data === 'candidate'
        ? [{ index, text: row.text, startMs: row.startMs }]
        : [];
    })
    .slice(0, CATALOG_MAX_SEGMENTS);
}

/** Lee la entrevista y arma el catálogo de evidencia. null si no existe. */
export async function loadInterviewForReport(
  tx: Tx,
  interviewId: string,
): Promise<InterviewForReport | null> {
  const row = await tx.interview.findUnique({
    where: { id: interviewId },
    select: {
      id: true,
      status: true,
      candidateId: true,
      dataPurgedAt: true,
      candidate: { select: { name: true } },
      organization: { select: { candidateFeedback: true } },
      job: {
        select: {
          id: true,
          title: true,
          level: true,
          language: true,
          category: true,
          template: true,
          weights: true,
          evaluationMode: true,
          technicalInterviewWeights: true,
        },
      },
      rounds: {
        select: {
          id: true,
          type: true,
          status: true,
          score: true,
          evaluation: { select: { result: true } },
        },
      },
      grade: {
        select: {
          id: true,
          status: true,
          partial: true,
          attempt: true,
          template: true,
          parts: true,
          tests: true,
          review: true,
          qa: true,
          rubric: true,
          casePart: true,
        },
      },
    },
  });
  if (row === null) return null;
  const weights = roundWeightsSchema.safeParse(row.job.weights);
  const behavioral = row.rounds.find((r) => r.type === 'BEHAVIORAL');
  const defense = row.rounds.find((r) => r.type === 'DEFENSE');
  const technical = row.rounds.find((r) => r.type === 'TECHNICAL');
  const technicalWeights = technicalInterviewWeightsSchema.safeParse(
    row.job.technicalInterviewWeights,
  );
  const grade = row.grade?.status === 'READY' ? row.grade : null;
  const template = challengeTemplateKeySchema.safeParse(grade?.template ?? row.job.template);
  const language = row.job.language;

  const catalog = emptyCatalog(language);
  catalog.behavioral = await candidateSegments(tx, behavioral?.id);
  catalog.defense = await candidateSegments(tx, defense?.id);
  catalog.technical = await candidateSegments(tx, technical?.id);

  let challengeSummary: string | null = null;
  if (grade !== null) {
    const tests = testsPartSchema.safeParse(grade.tests);
    if (tests.success) {
      catalog.tests = tests.data.stories
        .flatMap((s) =>
          s.criteria.map((c) => ({
            storyKey: s.storyKey,
            criterionKey: c.criterionKey,
            passed: c.passed,
            total: c.total,
          })),
        )
        .slice(0, CATALOG_MAX_ITEMS);
    }
    const review = reviewPartSchema.safeParse(grade.review);
    if (review.success) challengeSummary = review.data.summary;
    const comments = await tx.codeReviewComment.findMany({
      where: { gradeId: grade.id, attempt: grade.attempt },
      orderBy: [{ path: 'asc' }, { line: 'asc' }],
      select: {
        id: true,
        path: true,
        line: true,
        severity: true,
        dimension: true,
        title: true,
        quote: true,
      },
      take: CATALOG_MAX_ITEMS,
    });
    catalog.comments = comments;
    const casePart = casePartSchema.safeParse(grade.casePart);
    const rubricSource = rubricPartSchema.safeParse(grade.rubric);
    const rubric = rubricSource.success
      ? rubricSource.data
      : casePart.success
        ? casePart.data.writing
        : null;
    if (rubric !== null) {
      challengeSummary ??= rubric.summary;
      catalog.rubric = rubric.criteria.map((c) => ({
        key: c.key,
        title: c.title,
        level: c.level,
        justification: c.justification,
      }));
    }
    const qa = qaPartSchema.safeParse(grade.qa);
    if (qa.success) {
      catalog.qaBugs = qa.data.bugs.map((b) => ({
        key: b.key,
        title: b.title,
        severity: b.severity,
        caught: b.caught,
      }));
    }
  }

  const behavioralEval = behavioralEvaluationSchema.safeParse(behavioral?.evaluation?.result);
  const defenseEval = defenseEvaluationResultSchema.safeParse(defense?.evaluation?.result);
  const technicalEval = technicalInterviewEvaluationResultSchema.safeParse(
    technical?.evaluation?.result,
  );
  const gradeParts = grade === null ? null : gradePartsSchema.safeParse(grade.parts);
  return {
    id: row.id,
    status: row.status,
    candidateId: row.candidateId,
    candidateName: row.candidate.name,
    dataPurgedAt: row.dataPurgedAt,
    job: {
      id: row.job.id,
      title: row.job.title,
      level: row.job.level,
      language,
      category: row.job.category,
      evaluationMode: row.job.evaluationMode,
    },
    weights: weights.success ? weights.data : DEFAULT_ROUND_WEIGHTS,
    technicalWeights: technicalWeights.success
      ? technicalWeights.data
      : DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS,
    template: template.success ? template.data : null,
    behavioralScore: behavioral?.status === 'EVALUATED' ? (behavioral.score ?? null) : null,
    defenseScore: defense?.status === 'EVALUATED' ? (defense.score ?? null) : null,
    technicalScore: technical?.status === 'EVALUATED' ? (technical.score ?? null) : null,
    gradeParts: gradeParts?.success === true ? gradeParts.data : null,
    gradePartial: grade?.partial === true,
    summaries: {
      behavioral: behavioralEval.success ? behavioralEval.data.summary : null,
      challenge: challengeSummary,
      defense: defenseEval.success ? defenseEval.data.summary : null,
      technical: technicalEval.success ? technicalEval.data.summary : null,
    },
    catalog,
    candidateFeedbackEnabled: row.organization.candidateFeedback,
  };
}

/** Partes guardadas en el informe (validadas; vacío si el JSON no cuadra). */
export function storedParts(value: unknown): ReportPart[] {
  const parsed = reportPartsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}
