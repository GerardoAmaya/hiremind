'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef } from 'react';
import { TECHNICAL_QUESTION_MAX_SCORE, type TechnicalRoundDetail } from '@hiremind/shared';
import {
  Button,
  cn,
  MonoLabel,
  Notice,
  ScoreReadout,
  SegmentedMeter,
  Skeleton,
  StatusChip,
  Tag,
  TerminalLog,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { EvidenceChips } from '@/features/defense/defense-evaluation';
import { RecordingPlayer, type PlayerHandle } from '@/features/interviews/recording-player';
import { revealElement, useEvidenceRequest } from '@/features/report/evidence-nav';
import { useDateFormat } from '@/features/shell/format';
import { useSession } from '@/features/shell/session-context';
import { usePolledResource } from '@/features/shell/use-polled-resource';
import { technicalApi } from '@/lib/api/technical';
import {
  formatDuration,
  isLiveRound,
  nextPollDelay,
  recommendationTone,
  roundTone,
  scoreTone,
  shouldPoll,
} from '@/lib/behavioral/detail';
import { seekSecondsForSegment, sortSegments } from '@/lib/behavioral/transcript-sync';

/** Ancla de la sección (la cabecera del detalle enlaza aquí). */
export const TECHNICAL_ANCHOR = 'technical-round';

type Evaluation = NonNullable<TechnicalRoundDetail['evaluation']>;
type EvaluatedQuestion = Evaluation['result']['questions'][number];
type FrozenQuestion = TechnicalRoundDetail['questions'][number];

/**
 * Sección "Entrevista técnica" del detalle (modo TECHNICAL_INTERVIEW): grabación y transcripción,
 * y por cada pregunta fija su puntaje 0-4, la justificación, qué cubrió frente a los puntos
 * esperados y las citas verificadas con su minuto (llevan la grabación a ese momento).
 */
export function TechnicalSection({
  interviewId,
  candidateName,
}: {
  interviewId: string;
  candidateName: string;
}) {
  const t = useTranslations('interviewDetail.techInterview');
  const apiErrorText = useApiErrorText();
  const { organization } = useSession();
  const orgId = organization.id;
  const round = usePolledResource(
    (signal) => technicalApi.detail(orgId, interviewId, signal),
    (data, attempt) => (shouldPoll(data.status) ? nextPollDelay(attempt, data.status) : null),
    [orgId, interviewId],
  );
  // Evidencia del informe sin ronda que mostrar: al menos lleva a la sección.
  useEvidenceRequest(
    'technical',
    round.state.status !== 'loading' && round.state.status !== 'ready',
    () => {
      revealElement(document.getElementById('technical-title'), false);
    },
  );

  return (
    <section
      id={TECHNICAL_ANCHOR}
      aria-labelledby="technical-title"
      className="scroll-mt-24 space-y-5"
    >
      <h2 id="technical-title" className="font-condensed text-2xl font-semibold">
        {t('title')}
      </h2>
      {round.state.status === 'loading' ? (
        <div aria-busy="true" className="space-y-3">
          <p role="status" className="label-mono text-text-3">
            {t('loading')}
          </p>
          <Skeleton className="h-16" />
          <Skeleton className="h-72" />
        </div>
      ) : round.state.status === 'missing' ? (
        <p className="border border-dashed border-border px-5 py-6 text-sm text-text-3">
          {t('notStarted', { name: candidateName })}
        </p>
      ) : round.state.status === 'error' ? (
        <div className="space-y-3">
          <Notice tone="fail">{apiErrorText(round.state.code)}</Notice>
          <Button variant="outline" size="sm" onClick={round.reload}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        <RoundView
          detail={round.state.data}
          refreshing={round.state.refreshing}
          orgId={orgId}
          interviewId={interviewId}
          candidateName={candidateName}
        />
      )}
    </section>
  );
}

function RoundView({
  detail,
  refreshing,
  orgId,
  interviewId,
  candidateName,
}: {
  detail: TechnicalRoundDetail;
  refreshing: boolean;
  orgId: string;
  interviewId: string;
  candidateName: string;
}) {
  const t = useTranslations('interviewDetail.techInterview');
  const tb = useTranslations('interviewDetail.behavioral');
  const playerRef = useRef<PlayerHandle>(null);
  const segments = useMemo(() => sortSegments(detail.transcript), [detail.transcript]);
  const loadRecording = useCallback(
    () => technicalApi.recording(orgId, interviewId),
    [orgId, interviewId],
  );
  const evaluation = detail.evaluation;

  // Marcas en la tira: cada cita verificada de la evaluación.
  const markers = useMemo(
    () =>
      evaluation?.result.questions.flatMap((q) =>
        q.evidence.map((e) => ({ ms: e.startMs, label: t('markerQuote') })),
      ) ?? [],
    [evaluation, t],
  );

  const seek = (seconds: number) => {
    playerRef.current?.seek(seconds);
  };

  // Evidencia del informe: salta al segundo citado y enfoca el segmento en la transcripción.
  useEvidenceRequest('technical', true, (target) => {
    const seconds =
      target.startMs !== null
        ? target.startMs / 1000
        : (seekSecondsForSegment(segments, target.segmentIndex) ?? 0);
    playerRef.current?.reveal(target.segmentIndex, seconds);
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border border-border bg-panel px-4 py-3">
        <StatusChip
          tone={roundTone(detail.status)}
          label={tb(`status.${detail.status}`)}
          live={isLiveRound(detail.status)}
        />
        <Fact label={t('interviewer')} value={detail.persona.name} />
        <Fact label={t('questionCount')} value={String(detail.questions.length)} />
        <Fact label={tb('duration')} value={formatDuration(detail.durationMs)} />
        <Fact label={tb('sessions')} value={String(detail.sessions.length)} />
        <Fact label={tb('language')} value={tb(`languages.${detail.language}`)} />
        <span aria-live="polite" className="font-mono text-[0.6875rem] text-text-3">
          {refreshing ? tb('refreshing') : null}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <RecordingPlayer
          ref={playerRef}
          loadRecording={loadRecording}
          hasRecording={detail.hasRecording}
          durationMs={detail.durationMs}
          segments={segments}
          personaName={detail.persona.name}
          candidateName={candidateName}
          markers={markers}
        />
        {evaluation ? (
          <TechnicalEvaluation detail={detail} evaluation={evaluation} onSeek={seek} />
        ) : (
          <EvaluationPending status={detail.status} questions={detail.questions} />
        )}
      </div>
    </div>
  );
}

/** Puntaje, recomendación y la evaluación de cada pregunta en el orden en que se hicieron. */
function TechnicalEvaluation({
  detail,
  evaluation,
  onSeek,
}: {
  detail: TechnicalRoundDetail;
  evaluation: Evaluation;
  onSeek: (seconds: number) => void;
}) {
  const t = useTranslations('interviewDetail.techInterview');
  const te = useTranslations('interviewDetail.evaluation');
  const dates = useDateFormat();
  const result = evaluation.result;
  const score = detail.score === null ? null : Math.round(detail.score);
  const evaluated = new Map(result.questions.map((q) => [q.questionId, q]));
  const ordered = [...detail.questions].sort((a, b) => a.order - b.order);

  return (
    <div className="space-y-6">
      <div className="space-y-4 border border-border bg-panel p-5">
        <ScoreReadout
          score={score}
          label={t('score')}
          emptyText={te('noScore')}
          tone={scoreTone(score)}
        />
        <StatusChip
          tone={recommendationTone(result.recommendation)}
          label={te(`recommendation.${result.recommendation}`)}
        />
        <p className="text-pretty text-sm leading-relaxed text-text-2">{result.summary}</p>
      </div>

      <ol className="space-y-4" aria-label={t('questions')}>
        {ordered.map((question) => (
          <li key={question.id}>
            <QuestionEvaluation
              question={question}
              evaluation={evaluated.get(question.id) ?? null}
              onSeek={onSeek}
            />
          </li>
        ))}
      </ol>

      {result.strengths.length > 0 || result.concerns.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Bullets
            title={te('strengths')}
            items={result.strengths}
            tone="pass"
            empty={te('none')}
          />
          <Bullets title={te('concerns')} items={result.concerns} tone="fail" empty={te('none')} />
        </div>
      ) : null}

      <p className="font-mono text-[0.6875rem] leading-relaxed text-text-3">
        {te('meta', {
          model: evaluation.model,
          prompt: evaluation.promptRef,
          discarded: evaluation.discardedEvidence,
          at: dates.dateTime(evaluation.createdAt),
        })}
      </p>
    </div>
  );
}

function QuestionEvaluation({
  question,
  evaluation,
  onSeek,
}: {
  question: FrozenQuestion;
  evaluation: EvaluatedQuestion | null;
  onSeek: (seconds: number) => void;
}) {
  const t = useTranslations('interviewDetail.techInterview');
  const score = evaluation?.score ?? null;
  return (
    <article className="border border-border bg-panel">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
        <p className="min-w-0 flex-1 font-medium">
          <span className="mr-2 font-mono text-xs text-amber-text">
            {String(question.order).padStart(2, '0')}
          </span>
          {question.text}
        </p>
        <span className="flex flex-wrap items-center gap-2">
          {evaluation && !evaluation.asked ? <Tag tone="fail">{t('notAsked')}</Tag> : null}
          {evaluation?.followUpAsked ? <Tag>{t('followUp')}</Tag> : null}
          {evaluation?.honestUnknown ? <Tag tone="candidate">{t('honestUnknown')}</Tag> : null}
        </span>
      </header>
      <div className="space-y-4 px-4 py-4">
        <div className="flex items-center justify-between gap-3">
          <span className="label-mono text-text-3">{t('questionScore')}</span>
          <span
            className={cn(
              'font-mono text-sm tabular-nums',
              score === null ? 'text-text-3' : 'text-foreground',
            )}
          >
            {score === null
              ? t('noEvidence')
              : `${String(score)} / ${String(TECHNICAL_QUESTION_MAX_SCORE)}`}
          </span>
        </div>
        <SegmentedMeter
          label={t('questionMeter', { n: question.order })}
          value={score === null ? 0 : score / TECHNICAL_QUESTION_MAX_SCORE}
          segments={TECHNICAL_QUESTION_MAX_SCORE}
          tone={score === null ? 'muted' : score >= 3 ? 'pass' : score >= 2 ? 'amber' : 'fail'}
        />
        {evaluation ? (
          <>
            <p className="text-sm text-text-2">{evaluation.rationale}</p>
            {evaluation.coverage ? (
              <div className="space-y-1">
                <MonoLabel className="block text-text-3">{t('coverage')}</MonoLabel>
                <p className="text-sm text-text-2">{evaluation.coverage}</p>
              </div>
            ) : null}
            <EvidenceChips evidence={evaluation.evidence} onSeek={onSeek} />
          </>
        ) : (
          <p className="text-sm text-text-3">{t('notEvaluated')}</p>
        )}
        {question.expectedPoints ? (
          <details className="group border-t border-border pt-3">
            <summary className="label-mono cursor-pointer text-text-3 hover:text-amber-text">
              {t('expectedPoints')}
            </summary>
            <p className="mt-2 whitespace-pre-wrap text-sm text-text-2">
              {question.expectedPoints}
            </p>
          </details>
        ) : null}
      </div>
    </article>
  );
}

/** Mientras no hay evaluación: en qué va el proceso (mismo registro que la defensa). */
function EvaluationPending({
  status,
  questions,
}: {
  status: TechnicalRoundDetail['status'];
  questions: readonly FrozenQuestion[];
}) {
  const t = useTranslations('interviewDetail.techInterview.pending');
  const steps = ['recorded', 'queued', 'evaluating'] as const;
  const reached =
    status === 'IN_PROGRESS' || status === 'PENDING' ? 0 : status === 'COMPLETED' ? 2 : 3;
  const failed = status === 'FAILED';
  return (
    <div className="space-y-4">
      <MonoLabel className="text-text-3">{t('title')}</MonoLabel>
      <TerminalLog
        label={t('terminal')}
        animated={false}
        className="border border-border px-4 py-3"
        lines={steps.map((step, i) => ({
          id: step,
          tag: t(`tag.${step}`),
          text: t(step),
          status: failed && i === 2 ? 'fail' : i < reached ? 'ok' : i === reached ? 'wait' : 'info',
        }))}
      />
      <p className="text-sm text-text-2">{failed ? t('failedBody') : t(`body.${status}`)}</p>
      {questions.length > 0 ? (
        <ol className="divide-y divide-border border border-border bg-panel text-sm">
          {[...questions]
            .sort((a, b) => a.order - b.order)
            .map((q) => (
              <li key={q.id} className="flex gap-3 px-3 py-2.5">
                <span className="font-mono text-xs text-amber-text">
                  {String(q.order).padStart(2, '0')}
                </span>
                <span className="text-text-2">{q.text}</span>
              </li>
            ))}
        </ol>
      ) : null}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <span className="flex flex-col">
      <span className="label-mono text-text-3">{label}</span>
      <span className="font-mono text-sm tabular-nums">{value}</span>
    </span>
  );
}

function Bullets({
  title,
  items,
  tone,
  empty,
}: {
  title: string;
  items: readonly string[];
  tone: 'pass' | 'fail';
  empty: string;
}) {
  return (
    <div className="space-y-2 border border-border bg-panel p-4">
      <MonoLabel className={tone === 'pass' ? 'text-pass' : 'text-fail'}>{title}</MonoLabel>
      {items.length === 0 ? (
        <p className="text-sm text-text-3">{empty}</p>
      ) : (
        <ul className="space-y-2 text-sm text-text-2">
          {items.map((item, i) => (
            <li key={i} className="flex gap-2">
              <span aria-hidden className={tone === 'pass' ? 'text-pass' : 'text-fail'}>
                {tone === 'pass' ? '+' : '−'}
              </span>
              {item}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
