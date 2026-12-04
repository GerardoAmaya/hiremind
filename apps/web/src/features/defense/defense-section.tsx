'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef } from 'react';
import type { DefenseBankView, DefenseRoundDetail } from '@hiremind/shared';
import { Button, MonoLabel, Notice, Skeleton, StatusChip, TerminalLog } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { RecordingPlayer, type PlayerHandle } from '@/features/interviews/recording-player';
import { usePolledResource } from '@/features/shell/use-polled-resource';
import { useSession } from '@/features/shell/session-context';
import { defenseApi } from '@/lib/api/defense';
import {
  formatDuration,
  isLiveRound,
  nextPollDelay,
  roundTone,
  shouldPoll,
} from '@/lib/behavioral/detail';
import { seekSecondsForSegment, sortSegments } from '@/lib/behavioral/transcript-sync';
import { linesLabel, nextBankPollDelay, shouldPollBank } from '@/lib/defense/detail';
import { revealElement, useEvidenceRequest } from '@/features/report/evidence-nav';
import { DefenseBank } from './defense-bank';
import { DefenseEvaluation } from './defense-evaluation';
import { HighlightTimeline } from './highlight-timeline';
import { TourButton } from '@/features/tour/tour-button';

/** Ancla de la sección (la cabecera del detalle enlaza aquí). */
export const DEFENSE_ANCHOR = 'defense-round';

/**
 * Sección "Defensa" del detalle de entrevista (reclutador): banco de preguntas (con regenerar),
 * grabación y transcripción, evaluación por pregunta y línea de tiempo de resaltados.
 */
export function DefenseSection({
  interviewId,
  candidateName,
}: {
  interviewId: string;
  candidateName: string;
}) {
  const t = useTranslations('interviewDetail.defense');
  const apiErrorText = useApiErrorText();
  const { organization } = useSession();
  const orgId = organization.id;

  const bank = usePolledResource(
    (signal) => defenseApi.bank(orgId, interviewId, signal),
    (data, attempt) => (shouldPollBank(data.status) ? nextBankPollDelay(attempt) : null),
    [orgId, interviewId],
  );
  const round = usePolledResource(
    (signal) => defenseApi.detail(orgId, interviewId, signal),
    (data, attempt) => (shouldPoll(data.status) ? nextPollDelay(attempt, data.status) : null),
    [orgId, interviewId],
  );
  const bankData = bank.state.status === 'ready' ? bank.state.data : null;
  const loading = bank.state.status === 'loading' || round.state.status === 'loading';
  // Evidencia del informe sin ronda que mostrar: al menos lleva a la sección.
  useEvidenceRequest('defense', !loading && round.state.status !== 'ready', () => {
    revealElement(document.getElementById('defense-title'), false);
  });

  return (
    <section id={DEFENSE_ANCHOR} aria-labelledby="defense-title" className="scroll-mt-24 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="defense-title" className="font-condensed text-2xl font-semibold">
          {t('title')}
        </h2>
        <TourButton tourId="defense" />
      </div>
      {loading ? (
        <div aria-busy="true" className="space-y-3">
          <p role="status" className="label-mono text-text-3">
            {t('loading')}
          </p>
          <Skeleton className="h-16" />
          <Skeleton className="h-72" />
        </div>
      ) : bank.state.status === 'missing' && round.state.status === 'missing' ? (
        <div className="border border-dashed border-border px-5 py-8">
          <p className="font-medium">{t('emptyTitle')}</p>
          <p className="mt-1 text-sm text-text-2">{t('emptyBody', { name: candidateName })}</p>
        </div>
      ) : (
        <div className="space-y-8">
          {bank.state.status === 'error' ? (
            <ErrorBlock text={apiErrorText(bank.state.code)} onRetry={bank.reload} />
          ) : bankData ? (
            <DefenseBank
              bank={bankData}
              orgId={orgId}
              interviewId={interviewId}
              onReplaced={(fresh: DefenseBankView) => {
                bank.replace(fresh);
                round.reload();
              }}
            />
          ) : null}

          {round.state.status === 'error' ? (
            <ErrorBlock text={apiErrorText(round.state.code)} onRetry={round.reload} />
          ) : round.state.status === 'ready' ? (
            <RoundView
              detail={round.state.data}
              refreshing={round.state.refreshing}
              bank={bankData}
              orgId={orgId}
              interviewId={interviewId}
              candidateName={candidateName}
            />
          ) : (
            <p className="border border-dashed border-border px-5 py-6 text-sm text-text-3">
              {t('notStarted', { name: candidateName })}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function ErrorBlock({ text, onRetry }: { text: string | null; onRetry: () => void }) {
  const t = useTranslations('interviewDetail.defense');
  return (
    <div className="space-y-3">
      <Notice tone="fail">{text}</Notice>
      <Button variant="outline" size="sm" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
  );
}

function RoundView({
  detail,
  refreshing,
  bank,
  orgId,
  interviewId,
  candidateName,
}: {
  detail: DefenseRoundDetail;
  refreshing: boolean;
  bank: DefenseBankView | null;
  orgId: string;
  interviewId: string;
  candidateName: string;
}) {
  const t = useTranslations('interviewDetail.defense');
  const tb = useTranslations('interviewDetail.behavioral');
  const playerRef = useRef<PlayerHandle>(null);
  const segments = useMemo(() => sortSegments(detail.transcript), [detail.transcript]);
  const loadRecording = useCallback(
    () => defenseApi.recording(orgId, interviewId),
    [orgId, interviewId],
  );
  const evaluation = detail.evaluation;

  // Marcas en la tira: citas verificadas y momentos en que el entrevistador señaló algo.
  const markers = useMemo(() => {
    const quotes =
      evaluation?.result.questions.flatMap((q) =>
        [q.understanding, q.communication, q.coherence].flatMap((d) =>
          d.evidence.map((e) => ({ ms: e.startMs, label: t('markerQuote') })),
        ),
      ) ?? [];
    const pointed = detail.highlights.map((h) => ({
      ms: h.atMs,
      label: h.kind === 'code' ? `${h.path}:${linesLabel(h.startLine, h.endLine)}` : `${h.ref}`,
    }));
    return [...quotes, ...pointed];
  }, [evaluation, detail.highlights, t]);

  const seek = (seconds: number) => {
    playerRef.current?.seek(seconds);
  };

  // Evidencia del informe: salta al segundo citado y enfoca el segmento en la transcripción.
  useEvidenceRequest('defense', true, (target) => {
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
        <Fact
          label={t('interviewer')}
          value={`${detail.persona.name} · ${t(`persona.${detail.personaKind}`)}`}
        />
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
          <DefenseEvaluation detail={detail} evaluation={evaluation} bank={bank} onSeek={seek} />
        ) : (
          <EvaluationPending status={detail.status} />
        )}
      </div>

      <HighlightTimeline detail={detail} bank={bank} onSeek={seek} />
    </div>
  );
}

/** Mientras no hay evaluación: en qué va el proceso (mismo registro que la conductual). */
function EvaluationPending({ status }: { status: DefenseRoundDetail['status'] }) {
  const t = useTranslations('interviewDetail.defense.pending');
  const steps = ['recorded', 'queued', 'evaluating'] as const;
  const reached =
    status === 'IN_PROGRESS' || status === 'PENDING' ? 0 : status === 'COMPLETED' ? 2 : 3;
  const failed = status === 'FAILED';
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
      <p className="text-sm text-text-2">{failed ? t('failedBody') : t(`body.${status}`)}</p>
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
