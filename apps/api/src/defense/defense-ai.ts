import { Inject, Injectable } from '@nestjs/common';
import {
  defenseBankPrompt,
  defenseEvalPrompt,
  promptRef,
  type AiService,
  type DefenseBankInput,
  type DefenseEvalInput,
  type StructuredRequest,
} from '@hiremind/ai';
import {
  DEFENSE_BANK_MAX_CANDIDATES,
  defenseQuestionKindSchema,
  type DefenseBankOutput,
  type DefenseEvaluation,
  type DefenseQuestionKind,
  type Language,
} from '@hiremind/shared';
import {
  AI_REQUESTS,
  AI_SERVICE,
  AiQuotaService,
  type AiRequestBuilders,
} from '../ai/ai.providers.js';
import { normalizeForQuote } from '../behavioral/evidence.js';
import { normalizeCode } from '../grading/verify.js';

export interface DefenseAiResult<T> {
  data: T;
  provider: string;
  model: string;
  promptRef: string;
}

export interface DefenseAiContext {
  organizationId: string;
  /** `defense-bank:<id>:<attempt>` o `defense-eval:<roundId>`: liga las filas AiCall. */
  correlationId: string;
  /** Atribución del gasto en AiCall (opcionales). */
  jobId?: string;
  interviewId?: string;
}

/**
 * IA de la defensa detrás de una interfaz: la real (AiService con cuota por empresa, tope de
 * gasto, cortacircuitos y AiCall) y la de demo local (`DEFENSE_AI_SOURCE=fixture`, prohibida en
 * producción), que arma bancos y evaluaciones deterministas con anclas y citas reales, sin gastar IA.
 */
export abstract class DefenseAi {
  abstract readonly mode: 'ai' | 'fixture';
  abstract bank(
    input: DefenseBankInput,
    ctx: DefenseAiContext,
  ): Promise<DefenseAiResult<DefenseBankOutput>>;
  abstract evaluate(
    input: DefenseEvalInput,
    ctx: DefenseAiContext,
  ): Promise<DefenseAiResult<DefenseEvaluation>>;
}

@Injectable()
export class ServiceDefenseAi extends DefenseAi {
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
    ctx: DefenseAiContext,
  ): Promise<DefenseAiResult<T>> {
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

  bank(input: DefenseBankInput, ctx: DefenseAiContext) {
    return this.run(this.requests.defenseBank(input), ctx);
  }

  evaluate(input: DefenseEvalInput, ctx: DefenseAiContext) {
    return this.run(this.requests.defenseEval(input), ctx);
  }
}

// ---------------------------------------------------------------------------------------------
// Modo fixture (demo local sin IA)
// ---------------------------------------------------------------------------------------------

const FIXTURE = { provider: 'fixture', model: 'fixture' } as const;
const KINDS = defenseQuestionKindSchema.options;

const T: Record<Language, Record<DefenseQuestionKind | 'rationale' | 'followUp', string>> = {
  es: {
    decision: '¿Por qué decidiste resolver esta parte de esta manera y qué alternativas evaluaste?',
    scenario: '¿Qué pasaría con esta parte si el volumen o las condiciones cambiaran mañana?',
    missing: '¿Qué agregarías o cambiarías aquí si tuvieras un día más?',
    rationale: 'Pregunta de demostración generada sin IA (modo fixture) sobre su propio trabajo.',
    followUp: '¿Puedes darme un ejemplo concreto?',
  },
  en: {
    decision: 'Why did you solve this part this way, and which alternatives did you consider?',
    scenario: 'What would happen to this part if the volume or conditions changed tomorrow?',
    missing: 'What would you add or change here if you had one more day?',
    rationale: 'Demo question generated without AI (fixture mode) about their own work.',
    followUp: 'Can you give me a concrete example?',
  },
};

const KEY_POINTS: Record<Language, string[]> = {
  es: ['Explica el porqué con sus palabras', 'Menciona una alternativa o un riesgo'],
  en: ['Explains the why in their own words', 'Mentions an alternative or a risk'],
};

const EVAL_TEXT: Record<
  Language,
  Record<'rationale' | 'honest' | 'summary' | 'notAsked', string>
> = {
  es: {
    rationale: 'Nivel estimado en modo demo a partir de la respuesta citada.',
    honest: 'Reconoció con honestidad lo que no sabía (modo demo).',
    summary: 'Evaluación de demostración generada sin IA (modo fixture): las citas son reales.',
    notAsked: 'Sin respuesta del candidato para esta pregunta.',
  },
  en: {
    rationale: 'Level estimated in demo mode from the quoted answer.',
    honest: 'Honestly acknowledged what they did not know (demo mode).',
    summary: 'Demo evaluation generated without AI (fixture mode): quotes are real.',
    notAsked: 'No candidate answer for this question.',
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
export class FixtureDefenseAi extends DefenseAi {
  readonly mode = 'fixture';

  bank(input: DefenseBankInput): Promise<DefenseAiResult<DefenseBankOutput>> {
    const t = T[input.language];
    const anchors: DefenseBankOutput['questions'][number]['anchor'][] = [];
    if (input.mode === 'code') {
      // Una línea añadida por archivo y luego más, en orden: anclas de 1 línea con cita textual.
      const added = (input.code?.files ?? []).map((f) =>
        f.hunks.flatMap((h) =>
          h.lines
            .filter(
              (l) => l.kind === 'add' && l.newLine !== null && normalizeCode(l.text).length >= 12,
            )
            .map((l) => ({ path: f.path, line: l.newLine ?? 1, text: normalizeCode(l.text) })),
        ),
      );
      for (
        let round = 0;
        anchors.length < 6 && added.some((lines) => lines.length > round);
        round += 1
      ) {
        for (const lines of added) {
          const line = lines[round * 7];
          if (line === undefined || anchors.length >= 6) continue;
          anchors.push({
            kind: 'code',
            path: line.path,
            startLine: line.line,
            endLine: line.line,
            quote: line.text.slice(0, 120),
          });
        }
      }
    } else {
      for (const section of input.sections ?? []) {
        if (anchors.length >= 6) break;
        const first = section.text.split('\n').find((l) => normalizeForQuote(l).length >= 6);
        if (first === undefined) continue;
        anchors.push({ kind: 'evidence', ref: section.ref, quote: shortQuote(first) });
      }
    }
    const questions = anchors.slice(0, DEFENSE_BANK_MAX_CANDIDATES).map((anchor, i) => {
      const kind = KINDS[i % KINDS.length] ?? 'decision';
      return {
        kind,
        question: t[kind],
        anchor,
        keyPoints: KEY_POINTS[input.language],
        followUps: [t.followUp],
        rationale: t.rationale,
      };
    });
    return Promise.resolve({
      data: { questions },
      ...FIXTURE,
      promptRef: `${promptRef(defenseBankPrompt)}#fixture`,
    });
  }

  evaluate(input: DefenseEvalInput): Promise<DefenseAiResult<DefenseEvaluation>> {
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
        const empty = { score: null, rationale: t.notAsked, evidence: [] };
        return {
          questionId: q.id,
          asked: false,
          honestUnknown: false,
          keyPoints: [],
          understanding: empty,
          communication: empty,
          coherence: empty,
          summary: t.notAsked,
        };
      }
      const honest = answers.some((a) => HONEST_UNKNOWN.test(a.text));
      const evidence = [{ segmentIndex: first.index, quote: shortQuote(first.text) }];
      return {
        questionId: q.id,
        asked: true,
        honestUnknown: honest,
        keyPoints: q.keyPoints.map((_, index) => ({
          index,
          covered: index === 0 && !honest,
          evidence: index === 0 && !honest ? evidence : [],
        })),
        understanding: { score: honest ? 2 : 3, rationale: t.rationale, evidence },
        communication: { score: 3, rationale: t.rationale, evidence },
        coherence: { score: honest ? 4 : 3, rationale: honest ? t.honest : t.rationale, evidence },
        summary: honest ? t.honest : t.rationale,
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
      promptRef: `${promptRef(defenseEvalPrompt)}#fixture`,
    });
  }
}
