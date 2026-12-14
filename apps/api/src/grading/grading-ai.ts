import { Inject, Injectable } from '@nestjs/common';
import {
  reviewLineText,
  type AiService,
  type BugReportMatchInput,
  type CaseWritingInput,
  type CodeReviewInput,
  type HrGradeInput,
  type ProductGradeInput,
  type StructuredRequest,
} from '@hiremind/ai';
import {
  reviewDimensionKeySchema,
  type BugReportMatchOutput,
  type CodeReviewOutput,
  type HrGradeOutput,
  type Language,
  type ReviewDimensionKey,
  type RubricGradeOutput,
} from '@hiremind/shared';
import {
  AI_REQUESTS,
  AI_SERVICE,
  AiQuotaService,
  type AiRequestBuilders,
} from '../ai/ai.providers.js';
import { normalizeForQuote } from '../behavioral/evidence.js';
import { normalizeCode } from './verify.js';

export interface GradingAiResult<T> {
  data: T;
  provider: string;
  model: string;
  promptRef: string;
}

export interface GradingAiContext {
  organizationId: string;
  /** `grade:<id>`: las filas AiCall quedan ligadas a la calificación. */
  correlationId: string;
  /** Atribución del gasto en AiCall (opcionales). */
  jobId?: string;
  interviewId?: string;
}

/**
 * Partes con IA de la calificación detrás de una interfaz: la real (AiService con cuota por
 * empresa, tope de gasto, cortacircuitos y AiCall) y la de demo local (`GRADING_AI_SOURCE=fixture`),
 * que arma salidas deterministas con citas reales del texto del candidato, sin gastar IA.
 */
export abstract class GradingAi {
  abstract readonly mode: 'ai' | 'fixture';
  abstract codeReview(
    input: CodeReviewInput,
    ctx: GradingAiContext,
  ): Promise<GradingAiResult<CodeReviewOutput>>;
  abstract gradeProduct(
    input: ProductGradeInput,
    ctx: GradingAiContext,
  ): Promise<GradingAiResult<RubricGradeOutput>>;
  abstract gradeHr(
    input: HrGradeInput,
    ctx: GradingAiContext,
  ): Promise<GradingAiResult<HrGradeOutput>>;
  abstract gradeCaseWriting(
    input: CaseWritingInput,
    ctx: GradingAiContext,
  ): Promise<GradingAiResult<RubricGradeOutput>>;
  abstract matchBugReport(
    input: BugReportMatchInput,
    ctx: GradingAiContext,
  ): Promise<GradingAiResult<BugReportMatchOutput>>;
}

/** Producción: cada parte pasa por la cuota diaria de la empresa y por AiService. */
@Injectable()
export class ServiceGradingAi extends GradingAi {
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
    ctx: GradingAiContext,
  ): Promise<GradingAiResult<T>> {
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

  codeReview(input: CodeReviewInput, ctx: GradingAiContext) {
    return this.run(this.requests.codeReview(input), ctx);
  }
  gradeProduct(input: ProductGradeInput, ctx: GradingAiContext) {
    return this.run(this.requests.productGrade(input), ctx);
  }
  gradeHr(input: HrGradeInput, ctx: GradingAiContext) {
    return this.run(this.requests.hrGrade(input), ctx);
  }
  gradeCaseWriting(input: CaseWritingInput, ctx: GradingAiContext) {
    return this.run(this.requests.caseWritingGrade(input), ctx);
  }
  matchBugReport(input: BugReportMatchInput, ctx: GradingAiContext) {
    return this.run(this.requests.bugReportMatch(input), ctx);
  }
}

// ---------------------------------------------------------------------------------------------
// Modo fixture (demo local sin IA)
// ---------------------------------------------------------------------------------------------

const FIXTURE = { provider: 'fixture', model: 'fixture' } as const;

const T: Record<Language, Record<string, string>> = {
  es: {
    summary:
      'Revisión de demostración generada sin IA (modo fixture): las citas son reales y los niveles salen de las señales deterministas.',
    good: 'Buen punto de partida',
    goodBody:
      'Esta línea es parte del trabajo del candidato; en modo demo se marca como referencia.',
    check: 'Revisar esta parte',
    checkBody: 'En una revisión real aquí iría una observación concreta sobre esta línea.',
    rationale: 'Nivel estimado a partir de las señales del diff (modo demo).',
    justification: 'Nivel estimado en modo demo a partir del texto citado.',
    rubricSummary:
      'Calificación de demostración generada sin IA (modo fixture): cada nivel cita texto real del candidato.',
  },
  en: {
    summary:
      'Demo review generated without AI (fixture mode): quotes are real and levels come from the deterministic signals.',
    good: 'Good starting point',
    goodBody:
      "This line is part of the candidate's work; in demo mode it is marked as a reference.",
    check: 'Check this part',
    checkBody: 'A real review would add a concrete observation about this line here.',
    rationale: 'Level estimated from the diff signals (demo mode).',
    justification: 'Level estimated in demo mode from the quoted text.',
    rubricSummary:
      "Demo grade generated without AI (fixture mode): every level quotes the candidate's real text.",
  },
};

/** Palabras significativas (4+ letras) normalizadas. */
function words(text: string): Set<string> {
  return new Set(
    normalizeForQuote(text)
      .split(' ')
      .filter((w) => w.length >= 4),
  );
}

function overlap(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const w of a) if (b.has(w)) n += 1;
  return n;
}

/** Líneas del texto del candidato que se pueden citar (sin los títulos `[...]`). */
function quotableLines(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 12 && !l.startsWith('['));
}

function shortQuote(line: string): string {
  // Corta en un límite de palabra: la verificación compara por palabras completas.
  const cut = line.slice(0, 160);
  const lastSpace = cut.lastIndexOf(' ');
  return (cut.length < line.length && lastSpace > 20 ? cut.slice(0, lastSpace) : cut).trim();
}

@Injectable()
export class FixtureGradingAi extends GradingAi {
  readonly mode = 'fixture';

  codeReview(input: CodeReviewInput): Promise<GradingAiResult<CodeReviewOutput>> {
    const t = T[input.language];
    const added = input.diff.files.flatMap((f) =>
      f.hunks.flatMap((h) =>
        h.lines
          .filter(
            (l) => l.kind === 'add' && l.newLine !== null && normalizeCode(l.text).length >= 12,
          )
          .map((l) => ({
            path: f.path,
            line: l.newLine ?? 1,
            text: normalizeCode(reviewLineText(l.text)),
          })),
      ),
    );
    const pick = (i: number) => added[Math.floor((i * added.length) / 4)];
    const code = (i: number) => {
      const l = pick(i);
      return l === undefined
        ? []
        : [{ kind: 'code' as const, path: l.path, line: l.line, quote: l.text.slice(0, 80) }];
    };
    const passed = input.tests.filter((x) => x.status === 'passed');
    const ratio = input.tests.length === 0 ? 0 : passed.length / input.tests.length;
    const firstTest = input.tests[0];
    const firstCommit = input.commits[0];
    const levelFor = (key: ReviewDimensionKey): number => {
      if (key === 'story_compliance')
        return ratio >= 0.9 ? 4 : ratio >= 0.6 ? 3 : ratio > 0 ? 2 : 1;
      if (key === 'git_hygiene') return input.commits.length > 2 ? 3 : 2;
      return 3;
    };
    const evidenceFor = (key: ReviewDimensionKey, i: number) => {
      if (key === 'story_compliance')
        return firstTest === undefined ? [] : [{ kind: 'test' as const, name: firstTest.name }];
      if (key === 'git_hygiene') {
        return firstCommit === undefined || firstCommit.subject.trim().length < 3
          ? []
          : [
              {
                kind: 'commit' as const,
                sha: firstCommit.sha.slice(0, 7),
                quote: firstCommit.subject.slice(0, 60),
              },
            ];
      }
      return code(i);
    };
    const dimensions = reviewDimensionKeySchema.options.map((key, i) => ({
      key,
      level: levelFor(key),
      rationale: t.rationale ?? '',
      evidence: evidenceFor(key, i),
    }));
    const comments = [0, 1, 2, 3]
      .map(pick)
      .filter((l, i, all): l is NonNullable<typeof l> => l !== undefined && all.indexOf(l) === i)
      .map((l, i) => ({
        path: l.path,
        line: l.line,
        severity: i === 0 ? ('INFO' as const) : ('LOW' as const),
        dimension: i === 0 ? ('readability' as const) : ('architecture' as const),
        title: i === 0 ? (t.good ?? '') : (t.check ?? ''),
        body: i === 0 ? (t.goodBody ?? '') : (t.checkBody ?? ''),
        quote: l.text.slice(0, 80),
      }));
    return Promise.resolve({
      data: { summary: t.summary ?? '', dimensions, comments },
      ...FIXTURE,
      promptRef: 'code-review@1#fixture',
    });
  }

  private rubric(
    input: ProductGradeInput,
    promptRef: string,
  ): { result: GradingAiResult<RubricGradeOutput>; lines: string[] } {
    const t = T[input.language];
    const lines = quotableLines(input.text);
    const lineWords = lines.map(words);
    const best = (text: string): string | undefined => {
      const target = words(text);
      let bestIndex = -1;
      let bestScore = 0;
      lineWords.forEach((w, i) => {
        const score = overlap(target, w);
        if (score > bestScore) {
          bestScore = score;
          bestIndex = i;
        }
      });
      return bestScore >= 2 ? lines[bestIndex] : undefined;
    };
    const level = lines.length >= 12 ? 3 : lines.length >= 4 ? 2 : 1;
    const criteria = input.rubric.map((r, i) => {
      const line = best(`${r.title} ${r.description}`) ?? lines[i % Math.max(1, lines.length)];
      return {
        key: r.key,
        level: line === undefined ? null : level,
        justification: t.justification ?? '',
        quotes: line === undefined ? [] : [shortQuote(line)],
      };
    });
    const insights = input.expectedInsights.map((insight, index) => {
      const line = best(insight);
      return line === undefined
        ? { index, covered: false }
        : { index, covered: true, quote: shortQuote(line) };
    });
    return {
      result: {
        data: { summary: t.rubricSummary ?? '', criteria, insights },
        ...FIXTURE,
        promptRef,
      },
      lines,
    };
  }
  gradeProduct(input: ProductGradeInput): Promise<GradingAiResult<RubricGradeOutput>> {
    return Promise.resolve(this.rubric(input, 'grade-product@1#fixture').result);
  }

  gradeHr(input: HrGradeInput): Promise<GradingAiResult<HrGradeOutput>> {
    const { result: base, lines } = this.rubric(input, 'grade-hr@1#fixture');
    const lineWords = lines.map(words);
    const traps = input.traps.map((trap, index) => {
      const target = words(trap.description);
      const i = lineWords.findIndex((w) => overlap(target, w) >= 2);
      const line = i >= 0 ? lines[i] : undefined;
      return line === undefined
        ? { index, detected: false }
        : { index, detected: true, quote: shortQuote(line) };
    });
    return Promise.resolve({ ...base, data: { ...base.data, traps, flags: [] } });
  }

  gradeCaseWriting(input: CaseWritingInput): Promise<GradingAiResult<RubricGradeOutput>> {
    const ref =
      input.kind === 'ACCOUNTING'
        ? 'grade-accounting-writing@1#fixture'
        : 'grade-audit-writing@1#fixture';
    return Promise.resolve(this.rubric(input, ref).result);
  }

  matchBugReport(input: BugReportMatchInput): Promise<GradingAiResult<BugReportMatchOutput>> {
    const bugWords = input.bugs.map((b) => ({
      key: b.key,
      words: words(`${b.title} ${b.description}`),
    }));
    const matches = input.rows.map((row, i) => {
      const rw = words(row);
      let best: { key: string; score: number } | null = null;
      for (const b of bugWords) {
        const score = overlap(b.words, rw);
        if (score >= 2 && (best === null || score > best.score)) best = { key: b.key, score };
      }
      return { row: i, bugKey: best?.key ?? null, quote: normalizeCode(row).slice(0, 60) };
    });
    return Promise.resolve({
      data: { matches },
      ...FIXTURE,
      promptRef: 'match-bug-report@1#fixture',
    });
  }
}
