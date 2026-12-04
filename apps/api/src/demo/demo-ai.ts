import type { AiRunContext, AiRunResult, AiService, StructuredRequest } from '@hiremind/ai';
import {
  behavioralCompetencySchema,
  type BehavioralEvaluation,
  type CandidateProfile,
  type JobDraft,
  type Speaker,
} from '@hiremind/shared';
import { DemoAiBlockedError } from '../platform/org-policy.errors.js';

/**
 * Proveedor y modelo que quedan registrados en lo que produce el modo demo (sin IA real).
 * `fake` es el id de proveedor sin red de packages/ai.
 */
export const DEMO_AI = { provider: 'fake', model: 'demo-fixture' } as const;

/** Dice si una empresa es demo (OrgPolicyService.isDemo, con caché). */
export type DemoLookup = (orgId: string) => Promise<boolean>;

/** Perfil de CV fijo para la demo: nunca se manda el PDF del visitante a un proveedor. */
export const DEMO_CV_PROFILE: CandidateProfile = {
  headline: 'Software engineer (demo profile)',
  yearsOfExperience: 4,
  seniority: 'MID',
  skills: ['TypeScript', 'Node.js', 'PostgreSQL', 'REST APIs'],
  languages: ['es', 'en'],
  experience: [
    {
      company: 'Example Corp (fictional)',
      role: 'Backend developer',
      years: 4,
      highlights: ['Demo profile generated without AI'],
    },
  ],
  summary: 'Demo profile generated without AI: the uploaded file was not sent to any AI provider.',
};

export const DEMO_JOB_DRAFT: JobDraft = {
  title: 'Backend Engineer',
  description:
    'Design, build and maintain REST APIs with Node.js and PostgreSQL. Demo draft generated without AI.',
  level: 'MID',
  stack: ['TypeScript', 'NestJS', 'PostgreSQL'],
  template: 'API',
};

/**
 * AiService de la app con la garantía de la demo: una petición de una empresa demo NUNCA llega al
 * proveedor real (cero costo). Las tareas con salida fija (borrador de vacante, perfil del CV)
 * responden lo de arriba; el resto ya va por su implementación fixture (calificación, defensa,
 * informe, conductual) y, si algo se escapara, falla de forma controlada (DemoAiBlockedError).
 */
export class DemoAwareAiService implements AiService {
  constructor(
    private readonly inner: AiService,
    private readonly isDemo: DemoLookup,
  ) {}

  async run<T>(request: StructuredRequest<T>, context: AiRunContext): Promise<T> {
    return (await this.runDetailed(request, context)).data;
  }

  async runDetailed<T>(
    request: StructuredRequest<T>,
    context: AiRunContext,
  ): Promise<AiRunResult<T>> {
    if (context.organizationId !== null && (await this.isDemo(context.organizationId))) {
      const canned = cannedOutput(request.task);
      if (canned === undefined) throw new DemoAiBlockedError();
      const parsed = request.schema.safeParse(canned);
      if (!parsed.success) throw new DemoAiBlockedError();
      return { data: parsed.data, provider: DEMO_AI.provider, model: DEMO_AI.model };
    }
    return this.inner.runDetailed(request, context);
  }
}

function cannedOutput(task: StructuredRequest<unknown>['task']): unknown {
  switch (task) {
    case 'cv_profile':
      return DEMO_CV_PROFILE;
    case 'job_draft':
      return DEMO_JOB_DRAFT;
    default:
      return undefined;
  }
}

/** Primeras palabras completas de un texto (la verificación de citas compara por palabras). */
function leadingWords(text: string, maxWords: number): string {
  return text.trim().split(/\s+/).slice(0, maxWords).join(' ');
}

const COPY = {
  es: {
    rationale: 'Nivel estimado en modo demo (sin IA) a partir de la cita del candidato.',
    noEvidence: 'Sin evidencia suficiente en la transcripción (modo demo).',
    question: 'Respuesta del candidato',
    strength: 'Respondió con ejemplos propios (evaluación de demo sin IA).',
    concern: 'Evaluación de demostración: no reemplaza una evaluación real.',
    summary:
      'Evaluación generada en modo demo, sin IA: cada competencia cita textualmente lo que dijo el candidato.',
  },
  en: {
    rationale: "Level estimated in demo mode (no AI) from the candidate's quote.",
    noEvidence: 'Not enough evidence in the transcript (demo mode).',
    question: 'Candidate answer',
    strength: 'Answered with their own examples (demo evaluation without AI).',
    concern: 'Demo evaluation: it does not replace a real assessment.',
    summary:
      'Evaluation generated in demo mode, without AI: every competency quotes what the candidate said.',
  },
} as const;

/**
 * Evaluación STAR determinista para la ronda en vivo de la demo: cada competencia cita las
 * primeras palabras de un segmento real del candidato (pasa la verificación anti-alucinación),
 * con niveles fijos. Pura: sin red ni base.
 */
export function fixtureBehavioralEvaluation(input: {
  language: 'es' | 'en';
  segments: readonly { speaker: Speaker; text: string }[];
}): BehavioralEvaluation {
  const t = COPY[input.language];
  const candidate = input.segments.flatMap((s, index) =>
    s.speaker === 'candidate' && leadingWords(s.text, 12).length >= 3
      ? [{ index, quote: leadingWords(s.text, 12) }]
      : [],
  );
  const competencies = behavioralCompetencySchema.options.map((key, i) => {
    const evidence = candidate.length === 0 ? undefined : candidate[i % candidate.length];
    return {
      key,
      score: evidence === undefined ? null : 3 + (i % 2),
      rationale: evidence === undefined ? t.noEvidence : t.rationale,
      evidence:
        evidence === undefined ? [] : [{ segmentIndex: evidence.index, quote: evidence.quote }],
    };
  });
  const stories = candidate.slice(0, 3).map((item) => ({
    question: t.question,
    situation: item.quote.slice(0, 400),
    task: '',
    action: '',
    result: '',
    completeness: 0.5,
    evidence: [{ segmentIndex: item.index, quote: item.quote }],
  }));
  return {
    competencies,
    stories,
    strengths: candidate.length === 0 ? [] : [t.strength],
    concerns: [t.concern],
    summary: t.summary,
    recommendation: 'mixed',
  };
}
