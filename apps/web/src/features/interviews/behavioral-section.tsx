'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { BehavioralRoundDetail } from '@hiremind/shared';
import { Button, MonoLabel, Notice, Skeleton, StatusChip, TerminalLog } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useSession } from '@/features/shell/session-context';
import { behavioralApi } from '@/lib/api/behavioral';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { canReevaluate, formatDuration, isLiveRound, roundTone } from '@/lib/behavioral/detail';
import { seekSecondsForSegment, sortSegments } from '@/lib/behavioral/transcript-sync';
import { EvaluationSummary, StarStories, TechnicalSignalBlock } from './evaluation-panel';
import { RecordingPlayer, type PlayerHandle } from './recording-player';
import { revealElement, useEvidenceRequest } from '@/features/report/evidence-nav';
import { useBehavioralDetail } from './use-behavioral-detail';

/** Ancla de la sección (la cabecera del detalle enlaza aquí). */
export const BEHAVIORAL_ANCHOR = 'behavioral-round';

/** Sección "Ronda conductual" del detalle de entrevista (reclutador). */
export function BehavioralSection({
  interviewId,
  candidateName,
}: {
  interviewId: string;
  candidateName: string;
}) {
  const t = useTranslations('interviewDetail.behavioral');
  const apiErrorText = useApiErrorText();
  const { organization } = useSession();
  const { state, reload } = useBehavioralDetail(organization.id, interviewId);
  // Evidencia del informe sin ronda que mostrar: al menos lleva a la sección.
  useEvidenceRequest('behavioral', state.status === 'missing' || state.status === 'error', () => {
    revealElement(document.getElementById('behavioral-title'), false);
  });

  return (
    <section
      id={BEHAVIORAL_ANCHOR}
      aria-labelledby="behavioral-title"
      className="scroll-mt-24 space-y-5"
    >
      <h2 id="behavioral-title" className="font-condensed text-2xl font-semibold">
        {t('title')}
      </h2>
      {state.status === 'loading' ? (
        <div aria-busy="true" className="space-y-3">
          <p role="status" className="label-mono text-text-3">
            {t('loading')}
          </p>
          <Skeleton className="h-16" />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
            <Skeleton className="h-96" />
            <Skeleton className="h-96" />
          </div>
        </div>
      ) : state.status === 'missing' ? (
        <div className="border border-dashed border-border px-5 py-8">
          <p className="font-medium">{t('emptyTitle')}</p>
          <p className="mt-1 text-sm text-text-2">{t('emptyBody', { name: candidateName })}</p>
        </div>
      ) : state.status === 'error' ? (
        <div className="space-y-3">
          <Notice tone="fail">{apiErrorText(state.code)}</Notice>
          <Button variant="outline" size="sm" onClick={reload}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        <RoundView
          detail={state.detail}
          refreshing={state.refreshing}
          interviewId={interviewId}
          candidateName={candidateName}
          onReload={reload}
        />
      )}
    </section>
  );
}

function RoundView({
  detail,
  refreshing,
  interviewId,
  candidateName,
  onReload,
}: {
  detail: BehavioralRoundDetail;
  refreshing: boolean;
  interviewId: string;
  candidateName: string;
  onReload: () => void;
}) {
  const t = useTranslations('interviewDetail.behavioral');
  const te = useTranslations('interviewDetail.evaluation');
  const apiErrorText = useApiErrorText();
  const session = useSession();
  const playerRef = useRef<PlayerHandle>(null);
  const [requeue, setRequeue] = useState<'idle' | 'busy' | 'done' | ApiErrorCode>('idle');
  const segments = useMemo(() => sortSegments(detail.transcript), [detail.transcript]);

  const evaluation = detail.evaluation;
  const markers = useMemo(() => {
    if (!evaluation) return [];
    return evaluation.result.competencies.flatMap((c) =>
      c.evidence.flatMap((e) => {
        const s = seekSecondsForSegment(segments, e.segmentIndex);
        return s === null ? [] : [{ ms: s * 1000, label: te(`competency.${c.key}`) }];
      }),
    );
  }, [evaluation, segments, te]);

  const orgId = session.organization.id;
  const loadRecording = useCallback(
    () => behavioralApi.recording(orgId, interviewId),
    [orgId, interviewId],
  );

  const seek = (seconds: number) => {
    playerRef.current?.seek(seconds);
  };

  // Evidencia del informe: salta al segundo citado y enfoca el segmento en la transcripción.
  useEvidenceRequest('behavioral', true, (target) => {
    const seconds =
      target.startMs !== null
        ? target.startMs / 1000
        : (seekSecondsForSegment(segments, target.segmentIndex) ?? 0);
    playerRef.current?.reveal(target.segmentIndex, seconds);
  });

  const reevaluate = async () => {
    setRequeue('busy');
    try {
      await behavioralApi.evaluate(session.organization.id, interviewId);
      setRequeue('done');
      onReload();
    } catch (error) {
      setRequeue(isApiError(error) ? error.code : 'internal');
    }
  };

  const latency = detail.sessions.filter((s) => s.latencyP50Ms !== null);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border border-border bg-panel px-4 py-3">
        <StatusChip
          tone={roundTone(detail.status)}
          label={t(`status.${detail.status}`)}
          live={isLiveRound(detail.status)}
        />
        <Fact label={t('duration')} value={formatDuration(detail.durationMs)} />
        <Fact label={t('sessions')} value={String(detail.sessions.length)} />
        {latency.map((s, i) => (
          <Fact
            key={s.id}
            label={latency.length > 1 ? t('latencyN', { n: i + 1 }) : t('latency')}
            value={`p50 ${s.latencyP50Ms ?? '—'} ms · p95 ${s.latencyP95Ms ?? '—'} ms`}
          />
        ))}
        <Fact label={t('language')} value={t(`languages.${detail.language}`)} />
        <span aria-live="polite" className="font-mono text-[0.6875rem] text-text-3">
          {refreshing ? t('refreshing') : null}
        </span>
        {canReevaluate(session.role, detail) ? (
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            onClick={() => void reevaluate()}
            loading={requeue === 'busy'}
            disabled={requeue === 'done'}
          >
            {requeue === 'done' ? t('requeued') : t('reevaluate')}
          </Button>
        ) : null}
      </div>
      {requeue !== 'idle' && requeue !== 'busy' && requeue !== 'done' ? (
        <Notice tone="fail">{apiErrorText(requeue)}</Notice>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        {/* Fija al hacer scroll: la transcripción acompaña a la evaluación, que es más larga. */}
        <div className="lg:sticky lg:top-6 lg:self-start">
          <RecordingPlayer
            ref={playerRef}
            loadRecording={loadRecording}
            hasRecording={detail.hasRecording}
            durationMs={detail.durationMs}
            segments={segments}
            personaName={detail.persona.name}
            candidateName={candidateName}
            markers={markers}
            fillViewport
          />
        </div>
        {evaluation ? (
          <EvaluationSummary
            detail={{ ...detail, transcript: segments }}
            evaluation={evaluation}
            onSeek={seek}
          />
        ) : (
          <EvaluationPending detail={detail} />
        )}
      </div>

      {evaluation ? (
        <StarStories
          detail={{ ...detail, transcript: segments }}
          evaluation={evaluation}
          onSeek={seek}
        />
      ) : null}

      {evaluation ? <TechnicalSignalBlock evaluation={evaluation} /> : null}
    </div>
  );
}

/** Mientras no hay evaluación: un registro estilo terminal de en qué va el proceso. */
function EvaluationPending({ detail }: { detail: BehavioralRoundDetail }) {
  const t = useTranslations('interviewDetail.pending');
  const steps = ['recorded', 'queued', 'evaluating'] as const;
  const reached =
    detail.status === 'IN_PROGRESS' || detail.status === 'PENDING'
      ? 0
      : detail.status === 'COMPLETED'
        ? 2
        : 3;
  const failed = detail.status === 'FAILED';
  return (
    <div className="space-y-3">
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
      <p className="text-sm text-text-2">{failed ? t('failedBody') : t(`body.${detail.status}`)}</p>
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
