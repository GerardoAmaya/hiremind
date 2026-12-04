'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReportAdjustmentTarget, ReportView } from '@hiremind/shared';
import {
  Button,
  buttonVariants,
  ConfirmDialog,
  LockGlyph,
  Notice,
  Skeleton,
  StatusChip,
  TerminalLog,
  type StatusChipTone,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useDateFormat } from '@/features/shell/format';
import { usePolledResource } from '@/features/shell/use-polled-resource';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { reportApi } from '@/lib/api/report';
import { EVIDENCE_PARAM, parseEvidenceParam, resolveEvidencePointer } from '@/lib/report/compare';
import { evidenceTarget, isReportLive, REPORT_ANCHOR } from '@/lib/report/report';
import { AdjustDialog } from './adjust-dialog';
import { AdjustmentHistory, type HistoryState } from './adjustment-history';
import { useEvidenceGo } from './evidence-nav';
import { PdfButton } from './pdf-button';
import { FindingList, Justification } from './report-findings';
import { PartsLedger, ScoreHero } from './report-hero';
import { ShareDialog } from './share-dialog';

const STATUS_TONE: Record<ReportView['status'], StatusChipTone> = {
  PENDING: 'neutral',
  GENERATING: 'amber',
  READY: 'pass',
  FAILED: 'fail',
};

/** Sondeo mientras se arma: rápido al principio, con retroceso hasta 30 s. */
function nextReportPoll(view: ReportView, attempt: number): number | null {
  if (!isReportLive(view.status)) return null;
  return Math.min(30_000, Math.round(3_000 * 1.5 ** Math.max(0, attempt)));
}

/**
 * Sección "00 · Informe" del detalle de entrevista (solo reclutador): puntaje ponderado con su
 * desglose, veredicto con su banda, justificación, fortalezas y preocupaciones con evidencia
 * navegable, ajustes manuales con historial, regenerar la narrativa y exportar a PDF.
 */
export function ReportSection({
  orgId,
  interviewId,
  technical = false,
}: {
  orgId: string;
  interviewId: string;
  /** Modo TECHNICAL_INTERVIEW: el informe espera la conductual y la entrevista técnica. */
  technical?: boolean;
}) {
  const t = useTranslations('report');
  const ts = useTranslations('share');
  const apiErrorText = useApiErrorText();
  const { state, reload, replace } = usePolledResource(
    (signal) => reportApi.get(orgId, interviewId, signal),
    nextReportPoll,
    [orgId, interviewId],
  );
  const view = state.status === 'ready' ? state.data : null;

  const [history, setHistory] = useState<HistoryState>({ status: 'idle' });
  const [historyNonce, setHistoryNonce] = useState(0);
  const adjustments = view?.adjustments ?? 0;
  useEffect(() => {
    if (adjustments === 0) return;
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- arranque de la carga del historial
    setHistory((h) => (h.status === 'ready' ? h : { status: 'loading' }));
    reportApi
      .adjustments(orgId, interviewId, controller.signal)
      .then((list) => {
        setHistory({ status: 'ready', items: list.items });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setHistory({ status: 'error', code: isApiError(error) ? error.code : 'internal' });
      });
    return () => {
      controller.abort();
    };
  }, [orgId, interviewId, adjustments, historyNonce]);

  const [adjusting, setAdjusting] = useState<ReportAdjustmentTarget | null>(null);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [regen, setRegen] = useState<'idle' | 'busy' | 'done' | ApiErrorCode>('idle');
  const [sharing, setSharing] = useState(false);

  /** Tras un 409: vuelve a pedir el informe y el historial (la versión vigente). */
  const refetch = useCallback(async () => {
    try {
      const fresh = await reportApi.get(orgId, interviewId);
      replace(fresh);
      setHistoryNonce((n) => n + 1);
    } catch {
      reload();
    }
  }, [orgId, interviewId, replace, reload]);

  const regenerate = async () => {
    setRegen('busy');
    try {
      const fresh = await reportApi.regenerate(orgId, interviewId);
      replace(fresh);
      setRegen('done');
      setConfirmRegen(false);
    } catch (error) {
      const code = isApiError(error) ? error.code : 'internal';
      setRegen(code);
      setConfirmRegen(false);
      if (code === 'conflict') void refetch();
    }
  };

  const regenError =
    regen === 'idle' || regen === 'busy' || regen === 'done'
      ? null
      : regen === 'rate_limited'
        ? t('regenerate.rateLimited')
        : regen === 'conflict'
          ? t('regenerate.conflict')
          : apiErrorText(regen);

  // Enlace desde "Comparar candidatos" (?ev=s.0.1): con el informe cargado, salta a esa evidencia
  // una sola vez (el valor se valida en lista blanca; si ya no existe, no hace nada).
  const go = useEvidenceGo();
  const deepLinked = useRef(false);
  const narrative = view?.narrative ?? null;
  useEffect(() => {
    if (deepLinked.current || go === null || narrative === null) return;
    deepLinked.current = true;
    const pointer = parseEvidenceParam(
      new URLSearchParams(window.location.search).get(EVIDENCE_PARAM),
    );
    const evidence = resolveEvidencePointer(narrative, pointer);
    if (evidence !== null) go(evidenceTarget(evidence));
  }, [go, narrative]);

  const live = view ? isReportLive(view.status) : false;
  const ready = view?.status === 'READY';
  const canRegenerate = view !== null && (view.status === 'READY' || view.status === 'FAILED');

  return (
    <section id={REPORT_ANCHOR} aria-labelledby="report-title" className="scroll-mt-24 space-y-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <h2 id="report-title" className="font-condensed text-2xl font-semibold">
          {t('title')}
        </h2>
        {view ? (
          <StatusChip
            tone={view.needsHumanReview && ready ? 'amber' : STATUS_TONE[view.status]}
            label={view.needsHumanReview && ready ? t('status.REVIEW') : t(`status.${view.status}`)}
            live={live}
          />
        ) : null}
        <span className="label-mono inline-flex h-6 items-center gap-1.5 border border-amber/60 bg-amber/10 px-2 leading-none text-amber-text">
          <LockGlyph className="size-3" />
          {t('badge')}
        </span>
        {view ? (
          <div className="ml-auto flex flex-wrap items-start gap-2">
            {canRegenerate ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setConfirmRegen(true);
                }}
                loading={regen === 'busy'}
                disabled={regen === 'busy'}
              >
                {t('regenerate.action')}
              </Button>
            ) : null}
            {ready ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSharing(true);
                  }}
                >
                  {ts('open')}
                </Button>
                <Link
                  href={`/app/interviews/${encodeURIComponent(interviewId)}/report/print?auto=1`}
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                >
                  {ts('print.action')}
                </Link>
              </>
            ) : null}
            <PdfButton orgId={orgId} interviewId={interviewId} disabled={!ready} />
          </div>
        ) : null}
      </div>

      {regenError ? <Notice tone="fail">{regenError}</Notice> : null}

      {state.status === 'loading' ? (
        <div aria-busy="true" className="space-y-3">
          <p role="status" className="label-mono text-text-3">
            {t('loading')}
          </p>
          <Skeleton className="h-72" />
        </div>
      ) : state.status === 'missing' ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-dashed border-border px-5 py-8">
          <div>
            <p className="font-medium">{t('emptyTitle')}</p>
            <p className="mt-1 max-w-prose text-sm text-text-2">
              {technical ? t('emptyBodyTechnical') : t('emptyBody')}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={reload}>
            {t('refresh')}
          </Button>
        </div>
      ) : state.status === 'error' ? (
        <div className="space-y-3">
          <Notice tone="fail">{apiErrorText(state.code)}</Notice>
          <Button variant="outline" size="sm" onClick={reload}>
            {t('reload')}
          </Button>
        </div>
      ) : live ? (
        <ReportBuilding view={state.data} />
      ) : (
        <ReportBody
          view={state.data}
          history={history}
          onRetryHistory={() => {
            setHistoryNonce((n) => n + 1);
          }}
          onAdjust={ready ? setAdjusting : null}
        />
      )}

      {view && adjusting ? (
        <AdjustDialog
          open
          target={adjusting}
          view={view}
          orgId={orgId}
          onClose={() => {
            setAdjusting(null);
          }}
          onSaved={(fresh) => {
            replace(fresh);
            setAdjusting(null);
            setHistoryNonce((n) => n + 1);
          }}
          onConflict={refetch}
        />
      ) : null}

      <ConfirmDialog
        open={confirmRegen}
        title={t('regenerate.confirmTitle')}
        confirmLabel={t('regenerate.confirm')}
        cancelLabel={t('regenerate.cancel')}
        busy={regen === 'busy'}
        onCancel={() => {
          setConfirmRegen(false);
        }}
        onConfirm={() => void regenerate()}
      >
        {t('regenerate.confirmBody')}
      </ConfirmDialog>

      {sharing ? (
        <ShareDialog
          open
          orgId={orgId}
          interviewId={interviewId}
          onClose={() => {
            setSharing(false);
          }}
        />
      ) : null}
    </section>
  );
}

/** Mientras se arma: en qué paso va (puntaje determinista, luego la narrativa con evidencia). */
function ReportBuilding({ view }: { view: ReportView }) {
  const t = useTranslations('report.building');
  const steps = ['score', 'evidence', 'narrative'] as const;
  const reached = view.status === 'PENDING' ? 0 : 1;
  return (
    <div className="space-y-3">
      <p className="text-sm text-text-2">{t('body', { attempt: view.attempt })}</p>
      <TerminalLog
        label={t('terminal')}
        className="border border-border px-4 py-3"
        lines={steps.map((step, i) => ({
          id: step,
          tag: t(`tag.${step}`),
          text: t(step),
          status: i < reached ? 'ok' : i === reached ? 'wait' : 'info',
        }))}
      />
    </div>
  );
}

function ReportBody({
  view,
  history,
  onRetryHistory,
  onAdjust,
}: {
  view: ReportView;
  history: HistoryState;
  onRetryHistory: () => void;
  onAdjust: ((target: ReportAdjustmentTarget) => void) | null;
}) {
  const t = useTranslations('report');
  const dates = useDateFormat();
  return (
    <div className="space-y-8">
      {view.status === 'FAILED' ? (
        <Notice tone="fail" label={t('failedLabel')}>
          {t('failedBody')}
        </Notice>
      ) : null}
      {view.dataPurgedAt ? (
        <Notice tone="info" label={t('purgedLabel')}>
          {t('purgedBody', { at: dates.date(view.dataPurgedAt) })}
        </Notice>
      ) : null}

      <ScoreHero view={view} onAdjust={onAdjust} />
      <PartsLedger view={view} onAdjust={onAdjust} />

      <section aria-labelledby="report-justification" className="space-y-3">
        <h3 id="report-justification" className="label-mono text-text-3">
          {t('justification')}
        </h3>
        {view.narrative ? (
          <Justification text={view.narrative.justification} />
        ) : (
          <Notice tone="warn" label={t('narrativeMissingLabel')}>
            <p>{t('narrativeMissing')}</p>
            {view.narrativeError ? (
              <p className="mt-1 font-mono text-xs text-text-3">{view.narrativeError}</p>
            ) : null}
          </Notice>
        )}
      </section>

      {view.narrative ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <FindingList kind="strengths" findings={view.narrative.strengths} />
          <FindingList kind="concerns" findings={view.narrative.concerns} />
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <section aria-labelledby="report-history" className="space-y-3">
          <h3 id="report-history" className="label-mono text-text-3">
            {t('history.title')}{' '}
            <span className="tabular-nums text-text-3">{view.adjustments}</span>
          </h3>
          {view.adjustments === 0 ? (
            <p className="border border-dashed border-border px-4 py-5 text-sm text-text-3">
              {t('history.empty')}
            </p>
          ) : (
            <AdjustmentHistory state={history} onRetry={onRetryHistory} />
          )}
        </section>
        <FeedbackPreview view={view} />
      </div>

      <p className="border-t border-border pt-3 font-mono text-[0.6875rem] text-text-3">
        {[
          view.promptRef,
          view.model,
          t('meta.attempt', { n: view.attempt }),
          t('meta.discarded', { n: view.discardedEvidence }),
          view.generatedAt ? t('meta.generated', { at: dates.dateTime(view.generatedAt) }) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </div>
  );
}

/** Vista previa de lo que verá el candidato (si la empresa lo activó). */
function FeedbackPreview({ view }: { view: ReportView }) {
  const t = useTranslations('report.feedback');
  const fb = view.candidateFeedback;
  return (
    <section aria-labelledby="report-feedback" className="space-y-3">
      <h3 id="report-feedback" className="label-mono text-text-3">
        {t('title')}
      </h3>
      {!fb.enabled ? (
        <p className="border border-dashed border-border px-4 py-5 text-sm text-text-3">
          {t('disabled')}
        </p>
      ) : fb.content ? (
        <details className="group border border-border bg-panel">
          <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-sm">
            <span>{t('preview')}</span>
            <span aria-hidden className="font-mono text-xs text-text-3 group-open:rotate-90">
              ›
            </span>
          </summary>
          <div className="space-y-3 border-t border-border px-4 py-3 text-sm text-text-2">
            <FeedbackList title={t('strengths')} items={fb.content.strengths} />
            <FeedbackList title={t('growth')} items={fb.content.growthAreas} />
            <p className="whitespace-pre-wrap break-words">{fb.content.closing}</p>
          </div>
        </details>
      ) : (
        <p className="border border-border bg-panel px-4 py-3 text-sm text-text-2">
          {t(`status.${fb.status}`)}
        </p>
      )}
    </section>
  );
}

function FeedbackList({ title, items }: { title: string; items: readonly string[] }) {
  return (
    <div className="space-y-1">
      <p className="label-mono text-text-3">{title}</p>
      <ul className="list-inside list-disc space-y-1">
        {items.map((item, i) => (
          <li key={i} className="break-words">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}
