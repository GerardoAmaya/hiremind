import { Inject, Injectable } from '@nestjs/common';
import {
  buildCandidateFeedbackRequest,
  buildVerdictRequest,
  candidateFeedbackPrompt,
  promptRef,
  technicalVerdictPrompt,
  verdictPrompt,
  type AiService,
  type CandidateFeedbackInput,
  type StructuredRequest,
  type VerdictInput,
} from '@hiremind/ai';
import {
  suggestedVerdict,
  type CandidateFeedbackOutput,
  type Language,
  type ReportEvidenceRef,
  type VerdictOutput,
} from '@hiremind/shared';
import { AI_SERVICE, AiQuotaService } from '../ai/ai.providers.js';
import type { EvidenceCatalog } from './report-evidence.js';

export interface ReportAiResult<T> {
  data: T;
  provider: string;
  model: string;
  promptRef: string;
}

export interface ReportAiContext {
  organizationId: string;
  /** `report:<id>:<attempt>` o `feedback:<id>`: liga las filas AiCall. */
  correlationId: string;
  /** Atribución del gasto en AiCall (opcionales). */
  jobId?: string;
  interviewId?: string;
}

/** Entrada del veredicto: la del prompt más el catálogo completo (el modo fixture lo usa). */
export interface VerdictRequestInput extends VerdictInput {
  readonly fullCatalog: EvidenceCatalog;
}

/**
 * IA del informe detrás de una interfaz: la real (AiService con cuota por empresa, tope de gasto,
 * cortacircuitos y AiCall) y la de demo local (`REPORT_AI_SOURCE=fixture`, prohibida en
 * producción), que arma veredictos y resúmenes deterministas con enlaces reales del catálogo.
 */
export abstract class ReportAi {
  abstract readonly mode: 'ai' | 'fixture';
  abstract verdict(
    input: VerdictRequestInput,
    ctx: ReportAiContext,
  ): Promise<ReportAiResult<VerdictOutput>>;
  abstract feedback(
    input: CandidateFeedbackInput,
    ctx: ReportAiContext,
  ): Promise<ReportAiResult<CandidateFeedbackOutput>>;
}

@Injectable()
export class ServiceReportAi extends ReportAi {
  readonly mode = 'ai';

  constructor(
    @Inject(AI_SERVICE) private readonly ai: AiService,
    private readonly quota: AiQuotaService,
  ) {
    super();
  }

  private async run<T>(
    request: StructuredRequest<T>,
    ctx: ReportAiContext,
  ): Promise<ReportAiResult<T>> {
    await this.quota.assertAvailable(ctx.organizationId);
    const result = await this.ai.runDetailed(request, {
      organizationId: ctx.organizationId,
      correlationId: ctx.correlationId,
      ...(ctx.jobId === undefined ? {} : { jobId: ctx.jobId }),
      ...(ctx.interviewId === undefined ? {} : { interviewId: ctx.interviewId }),
    });
    return {
      data: result.data,
      provider: result.provider,
      model: result.model,
      promptRef: request.promptRef,
    };
  }

  verdict(input: VerdictRequestInput, ctx: ReportAiContext) {
    // El catálogo completo no viaja al prompt (lleva datos que la IA no necesita).
    const prompt: VerdictInput = {
      language: input.language,
      job: input.job,
      score: input.score,
      allowedVerdicts: input.allowedVerdicts,
      parts: input.parts,
      summaries: input.summaries,
      catalog: input.catalog,
    };
    return this.run(buildVerdictRequest(prompt), ctx);
  }

  feedback(input: CandidateFeedbackInput, ctx: ReportAiContext) {
    return this.run(buildCandidateFeedbackRequest(input), ctx);
  }
}

// ---------------------------------------------------------------------------------------------
// Modo fixture (demo local sin IA)
// ---------------------------------------------------------------------------------------------

const FIXTURE = { provider: 'fixture', model: 'fixture' } as const;

const T: Record<
  Language,
  {
    strength: string;
    concern: string;
    voice: string;
    test: string;
    testFail: string;
    review: string;
    rubric: string;
    bug: string;
    justification: (score: number) => string;
    growth: string;
    growthText: string;
    strengthText: string;
    closing: string;
  }
> = {
  es: {
    strength: 'Respuesta concreta en la entrevista',
    concern: 'Punto a profundizar',
    voice: 'Lo dijo con sus palabras y se puede contrastar con la grabación.',
    test: 'Criterio cumplido por los tests ocultos.',
    testFail: 'Criterio con tests ocultos que no pasan.',
    review: 'Comentario verificado del code review.',
    rubric: 'Criterio de la rúbrica con su justificación.',
    bug: 'Falla sembrada relacionada.',
    justification: (score) =>
      `Informe de demostración generado sin IA (modo fixture). El puntaje determinista es ${score.toFixed(1)} sobre 100 y el veredicto se eligió dentro de la banda permitida.\n\nCada fortaleza y preocupación enlaza evidencia real de esta entrevista: segmentos del candidato, criterios de los tests, comentarios del review o criterios de la rúbrica.`,
    growth: 'Área de crecimiento',
    growthText: 'Profundizar en cómo validarías y probarías tus decisiones con casos reales.',
    strengthText: 'Explicaste tu trabajo con ejemplos concretos y propios.',
    closing: 'Gracias por tu tiempo y por compartir tu forma de trabajar con nosotros.',
  },
  en: {
    strength: 'Concrete answer in the interview',
    concern: 'Point to probe further',
    voice: 'Said in their own words and verifiable against the recording.',
    test: 'Criterion met by the hidden tests.',
    testFail: 'Criterion with failing hidden tests.',
    review: 'Verified code review comment.',
    rubric: 'Rubric criterion with its justification.',
    bug: 'Related seeded bug.',
    justification: (score) =>
      `Demo report generated without AI (fixture mode). The deterministic score is ${score.toFixed(1)} out of 100 and the verdict was picked inside the allowed band.\n\nEvery strength and concern links real evidence from this interview: candidate segments, test criteria, review comments or rubric criteria.`,
    growth: 'Growth area',
    growthText: 'Go deeper into how you would validate and test your decisions with real cases.',
    strengthText: 'You explained your work with concrete examples of your own.',
    closing: 'Thank you for your time and for sharing how you work with us.',
  },
};

/** Primeras palabras del segmento (la verificación compara por palabras completas). */
function firstWords(text: string, n = 8): string {
  return text.split(/\s+/).filter(Boolean).slice(0, n).join(' ');
}

@Injectable()
export class FixtureReportAi extends ReportAi {
  readonly mode = 'fixture';

  verdict(input: VerdictRequestInput): Promise<ReportAiResult<VerdictOutput>> {
    const c = input.fullCatalog;
    const t = T[input.language];
    const strengths: VerdictOutput['strengths'] = [];
    const concerns: VerdictOutput['concerns'] = [];
    const voice = (
      kind: 'behavioral_quote' | 'defense_quote' | 'technical_quote',
      seg: (typeof c.behavioral)[0],
    ) => ({
      kind,
      segmentIndex: seg.index,
      quote: firstWords(seg.text),
    });
    const usable = (s: (typeof c.behavioral)[0]) => firstWords(s.text).length >= 3;
    for (const seg of c.behavioral.filter(usable).slice(0, 2)) {
      strengths.push({
        title: t.strength,
        detail: t.voice,
        evidence: [voice('behavioral_quote', seg)],
      });
    }
    const passed = c.tests.filter((x) => x.total > 0 && x.passed === x.total).slice(0, 2);
    if (passed.length > 0) {
      strengths.push({
        title: t.test,
        detail: t.test,
        evidence: passed.map((x) => ({
          kind: 'test_criterion' as const,
          storyKey: x.storyKey,
          criterionKey: x.criterionKey,
        })),
      });
    }
    const rubric = c.rubric.filter((r) => r.level !== null).slice(0, 2);
    if (rubric.length > 0) {
      strengths.push({
        title: t.rubric,
        detail: t.rubric,
        evidence: rubric.map((r) => ({ kind: 'rubric_criterion' as const, key: r.key })),
      });
    }
    const failed = c.tests.filter((x) => x.passed < x.total).slice(0, 2);
    if (failed.length > 0) {
      concerns.push({
        title: t.testFail,
        detail: t.testFail,
        evidence: failed.map((x) => ({
          kind: 'test_criterion' as const,
          storyKey: x.storyKey,
          criterionKey: x.criterionKey,
        })),
      });
    }
    if (c.comments.length > 0) {
      concerns.push({
        title: t.review,
        detail: t.review,
        evidence: c.comments
          .slice(0, 2)
          .map((x) => ({ kind: 'review_comment' as const, commentId: x.id })),
      });
    }
    const missed = c.qaBugs.filter((b) => !b.caught).slice(0, 2);
    if (missed.length > 0) {
      concerns.push({
        title: t.bug,
        detail: t.bug,
        evidence: missed.map((b) => ({ kind: 'qa_bug' as const, bugKey: b.key })),
      });
    }
    const defense = c.defense.filter(usable)[0];
    if (defense !== undefined) {
      concerns.push({
        title: t.concern,
        detail: t.voice,
        evidence: [voice('defense_quote', defense)],
      });
    }
    // Modo TECHNICAL_INTERVIEW: una fortaleza con la primera respuesta citable de la entrevista.
    const technical = c.technical.filter(usable)[0];
    if (technical !== undefined) {
      strengths.push({
        title: t.strength,
        detail: t.voice,
        evidence: [voice('technical_quote', technical)],
      });
    }
    const suggested = suggestedVerdict(input.score);
    const ref =
      input.job.evaluationMode === 'TECHNICAL_INTERVIEW' ? technicalVerdictPrompt : verdictPrompt;
    return Promise.resolve({
      data: {
        verdict: input.allowedVerdicts.includes(suggested)
          ? suggested
          : (input.allowedVerdicts[0] ?? suggested),
        justification: t.justification(input.score),
        strengths: strengths.slice(0, 6),
        concerns: concerns.slice(0, 6),
      },
      ...FIXTURE,
      promptRef: `${promptRef(ref)}#fixture`,
    });
  }

  feedback(input: CandidateFeedbackInput): Promise<ReportAiResult<CandidateFeedbackOutput>> {
    const t = T[input.language];
    const pick = (list: CandidateFeedbackInput['strengths']): ReportEvidenceRef[] =>
      list.flatMap((f) => f.evidence).slice(0, 1);
    const strengthRefs = pick(input.strengths);
    const growthRefs = pick(input.concerns).length > 0 ? pick(input.concerns) : strengthRefs;
    return Promise.resolve({
      data: {
        strengths: [{ text: t.strengthText, evidence: strengthRefs }],
        growthAreas: [{ text: t.growthText, evidence: growthRefs }],
        closing: t.closing,
      },
      ...FIXTURE,
      promptRef: `${promptRef(candidateFeedbackPrompt)}#fixture`,
    });
  }
}
