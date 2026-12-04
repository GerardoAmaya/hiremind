import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  behavioralScore,
  defenseScore,
  DEFAULT_ROUND_WEIGHTS,
  type BehavioralEvaluation,
  type DefenseEvaluationResult,
  type DefenseQuestion,
  type Language,
} from '@hiremind/shared';
import { z } from 'zod';
import { verifyEvaluation } from '../behavioral/evidence.js';
import type { Tx } from '../db/db.service.js';
import { verifyDefenseEvaluation } from '../defense/defense-evidence.js';
import { DEMO_AI } from './demo-ai.js';
import {
  buildDemoBlueprint,
  DEMO_BASE_SHA,
  DEMO_HEAD_SHA,
  DEMO_PERSONAS,
  DEMO_PROMPT_REF,
  DEMO_SERVICE_LINES,
  DEMO_SERVICE_PATH,
  serviceExcerpt,
  type DemoBlueprint,
  type DemoSegment,
} from './demo-blueprint.data.js';

/** Ids que el blueprint guarda en Organization.demoMeta (lo lee GET /v1/demo/session). */
export const demoMetaSchema = z.object({
  locale: z.enum(['es', 'en']),
  sampleInterviewId: z.uuid(),
  sampleJobId: z.uuid(),
  sampleReportId: z.uuid(),
  liveInterviewId: z.uuid(),
});
export type DemoMeta = z.infer<typeof demoMetaSchema>;

/** Genera los ids de antemano: demoMeta se escribe al crear la empresa (la app no puede editarlo). */
export function newDemoMeta(locale: Language): DemoMeta {
  return {
    locale,
    sampleInterviewId: randomUUID(),
    sampleJobId: randomUUID(),
    sampleReportId: randomUUID(),
    liveInterviewId: randomUUID(),
  };
}

/** Hash de un magic link que nadie conoce (entrevistas de ejemplo: no se pueden abrir). */
function unusableLinkHash(): string {
  return createHash('sha256').update(randomBytes(32)).digest('hex');
}

const minutes = (now: Date, delta: number) => new Date(now.getTime() + delta * 60_000);

/** Evaluación conductual ya verificada (las citas del blueprint pasan la regla anti-alucinación). */
export function verifiedBehavioral(bp: DemoBlueprint): {
  evaluation: BehavioralEvaluation;
  discarded: number;
} {
  return verifyEvaluation(bp.behavioral.evaluation, bp.behavioral.segments);
}

export function verifiedDefense(bp: DemoBlueprint): {
  evaluation: DefenseEvaluationResult;
  discarded: number;
} {
  return verifyDefenseEvaluation(
    bp.defense.evaluation,
    bp.defense.segments,
    bp.defense.questions.map((q) => ({ id: q.id, keyPoints: q.keyPoints.length })),
    { language: bp.language, aiAllowed: true },
  );
}

/** Banco de la defensa en la forma que guarda DefenseBank.questions (defenseQuestionSchema). */
export function demoBankQuestions(bp: DemoBlueprint): DefenseQuestion[] {
  return bp.defense.questions.map((q, i) => ({
    id: q.id,
    kind: q.kind,
    question: q.question,
    rationale: q.rationale,
    keyPoints: q.keyPoints,
    followUps: q.followUps,
    anchor: {
      kind: 'code',
      path: q.path,
      startLine: q.startLine,
      endLine: q.endLine,
      quote: q.quote,
      excerpt: serviceExcerpt(q.startLine, q.endLine),
    },
    status: 'selected',
    discardReason: null,
    order: i + 1,
  }));
}

interface ApplyInput {
  organizationId: string;
  ownerId: string;
  meta: DemoMeta;
  now: Date;
  /** Vencimiento de la demo: los links de las entrevistas no viven más que la empresa. */
  expiresAt: Date;
  /** SHA-256 del magic link de la ronda en vivo (el token en claro solo lo recibe el visitante). */
  liveLinkHash: string;
}

/**
 * Siembra la copia del blueprint en la empresa demo (dentro de la transacción que la creó, con
 * su contexto RLS). Deja el informe de ejemplo en PENDING: quien llama lo arma después con el
 * ReportProcessor (fixture para empresas demo), igual que en una entrevista real.
 */
export async function applyDemoBlueprint(tx: Tx, input: ApplyInput): Promise<void> {
  const { organizationId, ownerId, meta, now, expiresAt } = input;
  const bp = buildDemoBlueprint(meta.locale);
  const personas = DEMO_PERSONAS[meta.locale];
  const ai = { provider: DEMO_AI.provider, model: DEMO_AI.model, promptRef: DEMO_PROMPT_REF };

  // ---- Vacantes y reto publicado ----
  await tx.job.create({
    data: {
      id: meta.sampleJobId,
      organizationId,
      title: bp.jobs.open.title,
      description: bp.jobs.open.description,
      level: 'MID',
      stack: bp.jobs.open.stack,
      language: meta.locale,
      category: 'ENGINEERING',
      template: 'API',
      challengeMinutes: 60,
      aiAllowed: true,
      weights: DEFAULT_ROUND_WEIGHTS,
      behavioralPersonaId: personas.behavioral,
      defensePersonaId: personas.defense,
      status: 'OPEN',
      technicalQuestions: 0,
      createdById: ownerId,
    },
    select: { id: true },
  });
  await tx.job.create({
    data: {
      organizationId,
      title: bp.jobs.draft.title,
      description: bp.jobs.draft.description,
      level: 'JUNIOR',
      stack: bp.jobs.draft.stack,
      language: meta.locale,
      category: 'ENGINEERING',
      template: 'FULLSTACK',
      challengeMinutes: 60,
      aiAllowed: true,
      weights: DEFAULT_ROUND_WEIGHTS,
      behavioralPersonaId: personas.behavioral,
      defensePersonaId: personas.defense,
      status: 'DRAFT',
      technicalQuestions: 1,
      createdById: ownerId,
    },
    select: { id: true },
  });
  const challenge = await tx.challenge.create({
    data: {
      organizationId,
      jobId: meta.sampleJobId,
      type: 'CODE',
      template: 'API',
      templateSource: { kind: 'builtin', key: 'API' },
      status: 'PUBLISHED',
      attempt: 1,
      generation: 1,
      title: bp.challenge.title,
      businessContext: bp.challenge.businessContext,
      stories: bp.challenge.stories,
      contract: bp.challenge.contract,
      hiddenTestNames: bp.challenge.hiddenTestNames,
      promptVersion: DEMO_PROMPT_REF,
      model: DEMO_AI.model,
      publishedAt: minutes(now, -60 * 24 * 3),
    },
    select: { id: true },
  });

  // ---- Candidatos ficticios ----
  const candidateIds = {} as Record<keyof DemoBlueprint['candidates'], string>;
  for (const key of Object.keys(bp.candidates) as (keyof DemoBlueprint['candidates'])[]) {
    const c = bp.candidates[key];
    const row = await tx.candidate.create({
      data: {
        organizationId,
        name: c.name,
        email: c.email,
        profileStatus: 'READY',
        profile: c.profile,
        profilePromptRef: DEMO_PROMPT_REF,
        createdById: ownerId,
      },
      select: { id: true },
    });
    candidateIds[key] = row.id;
  }

  const interview = (
    candidateKey: keyof DemoBlueprint['candidates'],
    status: 'INVITED' | 'CONSENTED' | 'CHALLENGE' | 'EVALUATING',
    extra: { id?: string; magicLinkHash?: string; daysAgo: number },
  ) =>
    tx.interview.create({
      data: {
        ...(extra.id === undefined ? {} : { id: extra.id }),
        organizationId,
        jobId: meta.sampleJobId,
        candidateId: candidateIds[candidateKey],
        status,
        magicLinkHash: extra.magicLinkHash ?? unusableLinkHash(),
        linkExpiresAt: expiresAt,
        ...(status === 'INVITED'
          ? {}
          : { consentedAt: minutes(now, -60 * 24 * extra.daysAgo), consentVersion: '1' }),
        createdById: ownerId,
        createdAt: minutes(now, -60 * 24 * (extra.daysAgo + 1)),
      },
      select: { id: true },
    });

  // ---- Entrevista de ejemplo completa (conductual, reto calificado y defensa) ----
  await interview('sample', 'EVALUATING', { id: meta.sampleInterviewId, daysAgo: 2 });
  await seedBehavioral(tx, {
    organizationId,
    interviewId: meta.sampleInterviewId,
    bp,
    startedAt: minutes(now, -60 * 24 * 2),
    ai,
  });
  await seedGradedChallenge(tx, {
    organizationId,
    interviewId: meta.sampleInterviewId,
    challengeId: challenge.id,
    bp,
    startedAt: minutes(now, -60 * 24 * 2 + 30),
    ai,
  });
  await seedDefense(tx, {
    organizationId,
    interviewId: meta.sampleInterviewId,
    bp,
    startedAt: minutes(now, -60 * 24 * 2 + 120),
    ai,
  });
  await tx.report.create({
    data: { id: meta.sampleReportId, organizationId, interviewId: meta.sampleInterviewId },
    select: { id: true },
  });

  // ---- Una entrevista en pleno reto ----
  const inChallenge = await interview('challenge', 'CHALLENGE', { daysAgo: 0 });
  await seedBehavioral(tx, {
    organizationId,
    interviewId: inChallenge.id,
    bp,
    startedAt: minutes(now, -90),
    ai,
  });
  const challengeRound = await tx.round.create({
    data: {
      organizationId,
      interviewId: inChallenge.id,
      type: 'CHALLENGE',
      status: 'IN_PROGRESS',
      startedAt: minutes(now, -20),
    },
    select: { id: true },
  });
  await tx.candidateRepo.create({
    data: {
      organizationId,
      interviewId: inChallenge.id,
      roundId: challengeRound.id,
      challengeId: challenge.id,
      defaultBranch: 'main',
      baseSha: DEMO_BASE_SHA,
      startedAt: minutes(now, -20),
      deadlineAt: minutes(now, 40),
    },
    select: { id: true },
  });

  // ---- Las que esperan al candidato y la ronda en vivo del visitante ----
  await interview('consented', 'CONSENTED', { daysAgo: 0 });
  await interview('invited', 'INVITED', { daysAgo: 0 });
  await interview('visitor', 'INVITED', {
    id: meta.liveInterviewId,
    magicLinkHash: input.liveLinkHash,
    daysAgo: 0,
  });
}

interface SeedCtx {
  organizationId: string;
  interviewId: string;
  bp: DemoBlueprint;
  startedAt: Date;
  ai: { provider: string; model: string; promptRef: string };
}

/** Ronda de voz terminada con su transcripción (sin grabación: la demo no guarda audio). */
async function seedVoiceRound(
  tx: Tx,
  ctx: SeedCtx,
  type: 'BEHAVIORAL' | 'DEFENSE',
  segments: readonly DemoSegment[],
  score: number | null,
) {
  const durationMs = segments.at(-1)?.endMs ?? 0;
  const endedAt = new Date(ctx.startedAt.getTime() + durationMs);
  const round = await tx.round.create({
    data: {
      organizationId: ctx.organizationId,
      interviewId: ctx.interviewId,
      type,
      status: 'EVALUATED',
      startedAt: ctx.startedAt,
      endedAt,
      durationMs,
      score,
      evalGeneration: 1,
    },
    select: { id: true },
  });
  const session = await tx.voiceSession.create({
    data: {
      organizationId: ctx.organizationId,
      roundId: round.id,
      ticketHash: unusableLinkHash(),
      status: 'ENDED',
      provider: ctx.ai.provider,
      model: ctx.ai.model,
      endReason: 'completed',
      durationMs,
      latencyP50Ms: 640,
      latencyP95Ms: 910,
      latencySamples: Math.ceil(segments.length / 2),
      issuedAt: ctx.startedAt,
      redeemedAt: ctx.startedAt,
      endedAt,
    },
    select: { id: true },
  });
  await tx.transcriptSegment.createMany({
    data: segments.map((s, seq) => ({
      organizationId: ctx.organizationId,
      roundId: round.id,
      voiceSessionId: session.id,
      seq,
      speaker: s.speaker,
      text: s.text,
      startMs: s.startMs,
      endMs: s.endMs,
      language: ctx.bp.language,
    })),
  });
  return round.id;
}

async function seedBehavioral(tx: Tx, ctx: SeedCtx): Promise<void> {
  const { evaluation, discarded } = verifiedBehavioral(ctx.bp);
  const roundId = await seedVoiceRound(
    tx,
    ctx,
    'BEHAVIORAL',
    ctx.bp.behavioral.segments,
    behavioralScore(evaluation),
  );
  await tx.evaluation.create({
    data: {
      organizationId: ctx.organizationId,
      roundId,
      result: evaluation,
      provider: ctx.ai.provider,
      model: ctx.ai.model,
      promptRef: ctx.ai.promptRef,
      discardedEvidence: discarded,
    },
    select: { id: true },
  });
}

async function seedDefense(tx: Tx, ctx: SeedCtx): Promise<void> {
  const { evaluation, discarded } = verifiedDefense(ctx.bp);
  const roundId = await seedVoiceRound(
    tx,
    ctx,
    'DEFENSE',
    ctx.bp.defense.segments,
    defenseScore(evaluation),
  );
  await tx.evaluation.create({
    data: {
      organizationId: ctx.organizationId,
      roundId,
      result: evaluation,
      provider: ctx.ai.provider,
      model: ctx.ai.model,
      promptRef: ctx.ai.promptRef,
      discardedEvidence: discarded,
    },
    select: { id: true },
  });
  const content = DEMO_SERVICE_LINES.join('\n');
  await tx.defenseBank.create({
    data: {
      organizationId: ctx.organizationId,
      interviewId: ctx.interviewId,
      status: 'READY',
      mode: 'code',
      personaKind: 'tech_lead',
      questions: demoBankQuestions(ctx.bp),
      snapshotFiles: [
        {
          path: DEMO_SERVICE_PATH,
          bytes: Buffer.byteLength(content, 'utf8'),
          lines: DEMO_SERVICE_LINES.length,
          truncated: false,
        },
      ],
      headSha: DEMO_HEAD_SHA,
      promptRef: ctx.ai.promptRef,
      provider: ctx.ai.provider,
      model: ctx.ai.model,
      generatedAt: ctx.startedAt,
    },
    select: { id: true },
  });
}

async function seedGradedChallenge(tx: Tx, ctx: SeedCtx & { challengeId: string }): Promise<void> {
  const g = ctx.bp.grade;
  const endedAt = new Date(ctx.startedAt.getTime() + 55 * 60_000);
  const round = await tx.round.create({
    data: {
      organizationId: ctx.organizationId,
      interviewId: ctx.interviewId,
      type: 'CHALLENGE',
      status: 'EVALUATED',
      startedAt: ctx.startedAt,
      endedAt,
      durationMs: 55 * 60_000,
      score: g.score,
    },
    select: { id: true },
  });
  await tx.candidateRepo.create({
    data: {
      organizationId: ctx.organizationId,
      interviewId: ctx.interviewId,
      roundId: round.id,
      challengeId: ctx.challengeId,
      defaultBranch: 'main',
      baseSha: DEMO_BASE_SHA,
      startedAt: ctx.startedAt,
      deadlineAt: new Date(ctx.startedAt.getTime() + 60 * 60_000),
      writeRevokedAt: endedAt,
      submittedAt: endedAt,
      submittedSha: DEMO_HEAD_SHA,
    },
    select: { id: true },
  });
  const gradeId = randomUUID();
  const comments = g.comments.map((c) => ({ id: randomUUID(), ...c }));
  await tx.grade.create({
    data: {
      id: gradeId,
      organizationId: ctx.organizationId,
      interviewId: ctx.interviewId,
      challengeId: ctx.challengeId,
      template: 'API',
      status: 'READY',
      attempt: 1,
      partial: false,
      score: g.score,
      parts: g.parts,
      tests: g.tests,
      staticPart: g.staticPart,
      review: {
        status: 'ok',
        errorCode: null,
        promptRef: ctx.ai.promptRef,
        provider: ctx.ai.provider,
        model: ctx.ai.model,
        discarded: 0,
        summary: g.review.summary,
        dimensions: g.review.dimensions,
        comments: comments.map((c) => ({ ...c, postedToPr: false })),
        inputTruncated: false,
        pullRequest: null,
      },
      diff: g.diff,
      baseSha: DEMO_BASE_SHA,
      headSha: DEMO_HEAD_SHA,
      promptVersions: [ctx.ai.promptRef],
      startedAt: endedAt,
      finishedAt: new Date(endedAt.getTime() + 3 * 60_000),
    },
    select: { id: true },
  });
  await tx.codeReviewComment.createMany({
    data: comments.map((c) => ({
      id: c.id,
      organizationId: ctx.organizationId,
      gradeId,
      attempt: 1,
      path: c.path,
      line: c.line,
      severity: c.severity,
      dimension: c.dimension,
      title: c.title,
      body: c.body,
      quote: c.quote,
      suggestion: c.suggestion,
    })),
  });
}
