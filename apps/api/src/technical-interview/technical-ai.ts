import { Inject, Injectable } from '@nestjs/common';
import {
  promptRef,
  technicalEvalPrompt,
  technicalQuestionsPrompt,
  behavioralQuestionsPrompt,
  type AiService,
  type StructuredRequest,
  type TechnicalEvalInput,
  type BehavioralQuestionsInput,
  type TechnicalQuestionsInput,
} from '@hiremind/ai';
import type {
  BehavioralQuestionsOutput,
  Language,
  TechnicalInterviewEvaluation,
  TechnicalQuestionsOutput,
} from '@hiremind/shared';
import {
  AI_REQUESTS,
  AI_SERVICE,
  AiQuotaService,
  type AiRequestBuilders,
} from '../ai/ai.providers.js';
import { normalizeForQuote } from '../behavioral/evidence.js';
import { OrgPolicyService } from '../platform/org-policy.service.js';

export interface TechnicalAiResult<T> {
  data: T;
  provider: string;
  model: string;
  promptRef: string;
}

export interface TechnicalAiContext {
  organizationId: string;
  /** `technical-questions:<orgId>` o `technical-eval:<roundId>`: liga las filas AiCall. */
  correlationId: string;
  /** Atribución del gasto en AiCall (opcionales). */
  jobId?: string;
  interviewId?: string;
}

/**
 * IA del modo TECHNICAL_INTERVIEW detrás de una interfaz: la real (AiService con cuota por
 * empresa, tope de gasto, cortacircuitos y AiCall) y la de demo local
 * (`TECHNICAL_AI_SOURCE=fixture`, prohibida en producción), que arma preguntas y evaluaciones
 * deterministas con citas reales, sin gastar IA. Las empresas demo siempre usan la de fixture.
 */
export abstract class TechnicalAi {
  abstract readonly mode: 'ai' | 'fixture';
  abstract questions(
    input: TechnicalQuestionsInput,
    ctx: TechnicalAiContext,
  ): Promise<TechnicalAiResult<TechnicalQuestionsOutput>>;
  /** Borrador de las preguntas cortas de la ronda conductual (`behavioral-technical-questions@1`). */
  abstract behavioralQuestions(
    input: BehavioralQuestionsInput,
    ctx: TechnicalAiContext,
  ): Promise<TechnicalAiResult<BehavioralQuestionsOutput>>;
  abstract evaluate(
    input: TechnicalEvalInput,
    ctx: TechnicalAiContext,
  ): Promise<TechnicalAiResult<TechnicalInterviewEvaluation>>;
}

@Injectable()
export class ServiceTechnicalAi extends TechnicalAi {
  readonly mode = 'ai';

  constructor(
    @Inject(AI_SERVICE) private readonly ai: AiService,
    @Inject(AI_REQUESTS) private readonly requests: AiRequestBuilders,
    private readonly quota: AiQuotaService,
  ) {
    super();
  }

  private async run<T>(
    request: StructuredRequest<T>,
    ctx: TechnicalAiContext,
  ): Promise<TechnicalAiResult<T>> {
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

  questions(input: TechnicalQuestionsInput, ctx: TechnicalAiContext) {
    return this.run(this.requests.technicalQuestions(input), ctx);
  }

  behavioralQuestions(input: BehavioralQuestionsInput, ctx: TechnicalAiContext) {
    return this.run(this.requests.behavioralQuestions(input), ctx);
  }

  evaluate(input: TechnicalEvalInput, ctx: TechnicalAiContext) {
    return this.run(this.requests.technicalEval(input), ctx);
  }
}

// ---------------------------------------------------------------------------------------------
// Modo fixture (demo local y empresas demo, sin IA)
// ---------------------------------------------------------------------------------------------

const FIXTURE = { provider: 'fixture', model: 'fixture' } as const;

/** Plantillas de demo: `{topic}` = una tecnología o herramienta de la vacante, `{title}` = el puesto. */
const QUESTION_TEMPLATES: Record<Language, readonly string[]> = {
  es: [
    'Cuéntame de una situación real en la que usaste {topic}: qué problema resolviste y qué decidiste.',
    '¿Qué criterio usas para decidir cuándo {topic} es la herramienta adecuada y cuándo no?',
    'Si en tu primera semana como {title} encuentras un error importante en un proceso con {topic}, ¿cómo lo abordas?',
    '¿Cómo priorizarías tu trabajo si tienes tres pedidos urgentes al mismo tiempo en un rol de {title}?',
    '¿Qué riesgos ves al trabajar con {topic} y cómo los mitigarías?',
    '¿Cómo explicarías una decisión técnica sobre {topic} a alguien que no es del área?',
    '¿Qué harías para comprobar que tu trabajo con {topic} quedó bien antes de entregarlo?',
    '¿Qué aprendiste del último error profesional importante que cometiste como {title}?',
  ],
  en: [
    'Tell me about a real situation where you used {topic}: what problem you solved and what you decided.',
    'What criteria do you use to decide when {topic} is the right tool and when it is not?',
    'If in your first week as {title} you find a major error in a process involving {topic}, how do you approach it?',
    'How would you prioritize your work with three urgent requests at the same time in a {title} role?',
    'What risks do you see when working with {topic}, and how would you mitigate them?',
    'How would you explain a technical decision about {topic} to someone outside your field?',
    'What would you do to check that your work with {topic} is right before delivering it?',
    'What did you learn from the last important professional mistake you made as {title}?',
  ],
};

const EXPECTED: Record<Language, string> = {
  es: 'Demo sin IA: describe el contexto, la decisión concreta, una alternativa y cómo verificó el resultado.',
  en: 'Demo without AI: describes the context, the concrete decision, an alternative and how they checked the result.',
};

const EVAL_TEXT: Record<Language, Record<'rationale' | 'honest' | 'summary', string>> = {
  es: {
    rationale: 'Nivel estimado en modo demo a partir de la respuesta citada.',
    honest: 'Reconoció con honestidad lo que no sabía (modo demo).',
    summary: 'Evaluación de demostración generada sin IA (modo fixture): las citas son reales.',
  },
  en: {
    rationale: 'Level estimated in demo mode from the quoted answer.',
    honest: 'Honestly acknowledged what they did not know (demo mode).',
    summary: 'Demo evaluation generated without AI (fixture mode): quotes are real.',
  },
};

/** "No sé" honesto (es/en). */
const HONEST_UNKNOWN =
  /(?<!\p{L})(no (lo )?s[eé]|no estoy segur[oa]|i don'?t know|i'?m not sure)(?!\p{L})/iu;

function shortQuote(line: string): string {
  // Corta en un límite de palabra: la verificación compara por palabras completas.
  const cut = line.slice(0, 160);
  const lastSpace = cut.lastIndexOf(' ');
  return (cut.length < line.length && lastSpace > 20 ? cut.slice(0, lastSpace) : cut).trim();
}

@Injectable()
export class FixtureTechnicalAi extends TechnicalAi {
  readonly mode = 'fixture';

  questions(input: TechnicalQuestionsInput): Promise<TechnicalAiResult<TechnicalQuestionsOutput>> {
    const { job } = input;
    const templates = QUESTION_TEMPLATES[job.language];
    const taken = new Set([...input.keep, input.replacing ?? ''].map((q) => q.trim()));
    const render = (i: number) =>
      (templates[i % templates.length] ?? '')
        .replaceAll('{topic}', job.stack[i % job.stack.length] ?? job.title)
        .replaceAll('{title}', job.title)
        .slice(0, 400);
    const questions: TechnicalQuestionsOutput['questions'] = [];
    for (let i = 0; questions.length < input.count && i < templates.length * 3; i += 1) {
      const text = render(i);
      if (taken.has(text)) continue;
      taken.add(text);
      questions.push({ text, expectedPoints: EXPECTED[job.language] });
    }
    return Promise.resolve({
      data: { questions },
      ...FIXTURE,
      promptRef: `${promptRef(technicalQuestionsPrompt)}#fixture`,
    });
  }

  behavioralQuestions(
    input: BehavioralQuestionsInput,
  ): Promise<TechnicalAiResult<BehavioralQuestionsOutput>> {
    const { job } = input;
    const templates = QUESTION_TEMPLATES[job.language];
    const taken = new Set([...input.keep, input.replacing ?? ''].map((q) => q.trim()));
    const questions: string[] = [];
    for (let i = 0; questions.length < input.count && i < templates.length * 3; i += 1) {
      const text = (templates[i % templates.length] ?? '')
        .replaceAll('{topic}', job.stack[i % job.stack.length] ?? job.title)
        .replaceAll('{title}', job.title)
        .slice(0, 300);
      if (taken.has(text)) continue;
      taken.add(text);
      questions.push(text);
    }
    return Promise.resolve({
      data: { questions },
      ...FIXTURE,
      promptRef: `${promptRef(behavioralQuestionsPrompt)}#fixture`,
    });
  }

  evaluate(input: TechnicalEvalInput): Promise<TechnicalAiResult<TechnicalInterviewEvaluation>> {
    const t = EVAL_TEXT[input.language];
    const candidate = input.segments.flatMap((s, index) =>
      s.speaker === 'candidate' && normalizeForQuote(s.text).length >= 3
        ? [{ index, text: s.text }]
        : [],
    );
    const questions = input.questions.map((q, qi) => {
      const answers = candidate.filter((_, i) => i % input.questions.length === qi);
      const first = answers[0];
      if (first === undefined) {
        return {
          questionId: q.id,
          asked: false,
          followUpAsked: false,
          honestUnknown: false,
          score: null,
          rationale: t.rationale,
          coverage: '',
          evidence: [],
        };
      }
      const honest = answers.some((a) => HONEST_UNKNOWN.test(a.text));
      return {
        questionId: q.id,
        asked: true,
        followUpAsked: answers.length > 1,
        honestUnknown: honest,
        score: honest ? 1 : 3,
        rationale: honest ? t.honest : t.rationale,
        coverage: t.rationale,
        evidence: [{ segmentIndex: first.index, quote: shortQuote(first.text) }],
      };
    });
    return Promise.resolve({
      data: {
        questions,
        strengths: [],
        concerns: [],
        summary: t.summary,
        recommendation: 'mixed',
      },
      ...FIXTURE,
      promptRef: `${promptRef(technicalEvalPrompt)}#fixture`,
    });
  }
}

/** Con IA real, una empresa demo igual usa la implementación fixture (nunca gasta IA). */
@Injectable()
export class OrgRoutedTechnicalAi extends TechnicalAi {
  readonly mode = 'ai';

  constructor(
    private readonly real: ServiceTechnicalAi,
    private readonly fixture: FixtureTechnicalAi,
    private readonly policy: OrgPolicyService,
  ) {
    super();
  }

  private async pick(orgId: string): Promise<TechnicalAi> {
    return (await this.policy.isDemo(orgId)) ? this.fixture : this.real;
  }

  async questions(...args: Parameters<TechnicalAi['questions']>) {
    return (await this.pick(args[1].organizationId)).questions(...args);
  }
  async behavioralQuestions(...args: Parameters<TechnicalAi['behavioralQuestions']>) {
    return (await this.pick(args[1].organizationId)).behavioralQuestions(...args);
  }
  async evaluate(...args: Parameters<TechnicalAi['evaluate']>) {
    return (await this.pick(args[1].organizationId)).evaluate(...args);
  }
}
