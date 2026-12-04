'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import type { GradeView } from '@hiremind/shared';
import {
  Button,
  ConfirmDialog,
  LockGlyph,
  Notice,
  Skeleton,
  StatusChip,
  TabStrip,
  tabId,
  tabPanelId,
  type StatusChipTone,
  type TabItem,
  usePrefersReducedMotion,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import type { ApiErrorCode } from '@/lib/api/errors';
import { gradeFamily, isLiveGrade, skippedAiParts, type GradeFamily } from '@/lib/grading/grading';
import { CaseEvidencePanel, CaseKeyResults } from './case-results';
import { StaticSignalsPanel, TestsResults } from './code-results';
import { GradeOverview } from './grade-overview';
import { GradeTerminal } from './grade-terminal';
import { BugReportMatches, QaResults } from './qa-results';
import { CodeReviewViewer } from './review-viewer';
import { HrFlags, RubricCriteria, RubricInsights } from './rubric-results';
import { revealElement, useEvidenceRequest } from '@/features/report/evidence-nav';
import { gradeNavFor } from '@/lib/report/report';
import { useGrade } from './use-grade';
import { TourButton } from '@/features/tour/tour-button';

/** Ancla de la sección (la cabecera del detalle enlaza aquí). */
export const GRADE_ANCHOR = 'challenge-grade';

type TabKey =
  | 'tests'
  | 'static'
  | 'review'
  | 'bugs'
  | 'report'
  | 'rubric'
  | 'insights'
  | 'flags'
  | 'key'
  | 'writing'
  | 'evidence';

function statusTone(grade: GradeView): StatusChipTone {
  if (grade.status === 'FAILED') return 'fail';
  if (grade.status === 'READY') return grade.partial ? 'amber' : 'pass';
  if (grade.status === 'RUNNING') return 'amber';
  return 'neutral';
}

/**
 * Sección "Calificación del reto" del detalle de entrevista (solo reclutador): estado con terminal
 * en vivo, error con reintento, aviso de calificación parcial, resumen ponderado y el detalle por
 * plantilla en pestañas.
 */
export function GradeSection({ orgId, interviewId }: { orgId: string; interviewId: string }) {
  const t = useTranslations('grade');
  const apiErrorText = useApiErrorText();
  const { state, progress, retryState, reload, retry } = useGrade(orgId, interviewId);
  const [confirming, setConfirming] = useState(false);

  const retryErrorText = (code: ApiErrorCode) =>
    code === 'conflict'
      ? t('retry.conflict')
      : code === 'rate_limited'
        ? t('retry.rateLimited')
        : apiErrorText(code);

  const grade = state.status === 'ready' ? state.grade : null;
  const liveStatus = grade ? (progress.status ?? grade.status) : null;
  const live = liveStatus !== null && isLiveGrade(liveStatus);
  const canRetry = grade !== null && !live && (grade.status === 'FAILED' || grade.partial);
  const reduce = usePrefersReducedMotion();
  // Sin pestañas que mostrar (sin calificación, en curso o fallida): la evidencia lleva al título.
  const tabsShown = grade !== null && !live && grade.status !== 'FAILED';
  useEvidenceRequest('grade', state.status !== 'loading' && !tabsShown, () => {
    revealElement(document.getElementById('grade-title'), reduce);
  });

  const retryButton = canRetry ? (
    <Button
      variant="outline"
      size="sm"
      onClick={() => {
        setConfirming(true);
      }}
      loading={retryState === 'busy'}
      disabled={retryState === 'busy'}
    >
      {t('retry.action')}
    </Button>
  ) : null;

  return (
    <section id={GRADE_ANCHOR} aria-labelledby="grade-title" className="scroll-mt-24 space-y-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="grade-title" className="font-condensed text-2xl font-semibold">
          {t('title')}
        </h2>
        <TourButton tourId="challenge" className="order-last ml-auto" />
        {grade ? (
          <StatusChip
            tone={statusTone({ ...grade, status: liveStatus ?? grade.status })}
            label={
              grade.status === 'READY' && grade.partial
                ? t('status.PARTIAL')
                : t(`status.${liveStatus ?? grade.status}`)
            }
            live={live}
          />
        ) : null}
        <span className="label-mono ml-auto inline-flex h-6 items-center gap-1.5 border border-amber/60 bg-amber/10 px-2 leading-none text-amber-text">
          <LockGlyph className="size-3" />
          {t('badge')}
        </span>
      </div>

      {state.status === 'loading' ? (
        <div aria-busy="true" className="space-y-3">
          <p role="status" className="label-mono text-text-3">
            {t('loading')}
          </p>
          <Skeleton className="h-48" />
        </div>
      ) : state.status === 'missing' ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-dashed border-border px-5 py-8">
          <div>
            <p className="font-medium">{t('emptyTitle')}</p>
            <p className="mt-1 text-sm text-text-2">{t('emptyBody')}</p>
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
      ) : (
        <GradeBody
          grade={state.grade}
          live={live}
          liveStatus={liveStatus ?? state.grade.status}
          progress={progress}
          retryButton={retryButton}
          retryError={
            retryState !== 'idle' && retryState !== 'busy' ? retryErrorText(retryState) : null
          }
        />
      )}

      <ConfirmDialog
        open={confirming}
        title={t('retry.confirmTitle')}
        confirmLabel={t('retry.confirm')}
        cancelLabel={t('retry.cancel')}
        busy={retryState === 'busy'}
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={() => {
          void retry().then(() => {
            setConfirming(false);
          });
        }}
      >
        {t('retry.confirmBody')}
      </ConfirmDialog>
    </section>
  );
}

function GradeBody({
  grade,
  live,
  liveStatus,
  progress,
  retryButton,
  retryError,
}: {
  grade: GradeView;
  live: boolean;
  liveStatus: GradeView['status'];
  progress: Parameters<typeof GradeTerminal>[0]['progress'];
  retryButton: ReactNode;
  retryError: string | null;
}) {
  const t = useTranslations('grade');
  const tp = useTranslations('grade.parts');
  const family = gradeFamily(grade.template);
  const skipped = skippedAiParts(grade);

  return (
    <div className="space-y-6">
      {retryError ? <Notice tone="fail">{retryError}</Notice> : null}

      {live ? (
        <div className="space-y-3">
          <p className="text-sm text-text-2">{t('liveBody')}</p>
          <div data-tour="grade-terminal">
            <GradeTerminal
              family={family}
              status={liveStatus}
              attempt={grade.attempt}
              progress={progress}
            />
          </div>
        </div>
      ) : grade.status === 'FAILED' ? (
        <div className="space-y-4">
          <Notice tone="fail" label={t('failedLabel')}>
            <p className="font-medium">{t('failedTitle')}</p>
            <p className="mt-1 whitespace-pre-wrap break-words font-mono text-xs text-text-2">
              {grade.failureReason ?? t('failedUnknown')}
            </p>
          </Notice>
          <div className="flex flex-wrap items-center gap-3">
            {retryButton}
            <span className="text-xs text-text-3">{t('retry.hint')}</span>
          </div>
          {progress.events.length > 0 ? (
            <GradeTerminal
              family={family}
              status={grade.status}
              attempt={grade.attempt}
              progress={progress}
            />
          ) : null}
        </div>
      ) : (
        <>
          {grade.partial ? (
            <Notice tone="warn" label={t('partialLabel')}>
              <p>{t('partialBody')}</p>
              <ul aria-label={t('skippedParts')} className="mt-2 flex flex-wrap gap-2">
                {skipped.map((s) => (
                  <li
                    key={s.key}
                    className="inline-flex items-center gap-2 border border-amber/50 px-2 py-0.5 font-mono text-xs"
                  >
                    {tp(s.key)}
                    {s.errorCode ? <span className="text-text-3">{s.errorCode}</span> : null}
                  </li>
                ))}
              </ul>
              {retryButton ? <div className="mt-3">{retryButton}</div> : null}
            </Notice>
          ) : null}
          <GradeOverview grade={grade} />
          <GradeTabs grade={grade} family={family} />
        </>
      )}
    </div>
  );
}

function tabsFor(grade: GradeView, family: GradeFamily, t: (key: TabKey) => string) {
  const reviewCount = grade.review?.comments.length;
  const items: TabItem<TabKey>[] = [];
  switch (family) {
    case 'code':
      items.push({ value: 'tests', label: t('tests') }, { value: 'static', label: t('static') });
      items.push({ value: 'review', label: t('review'), count: reviewCount });
      break;
    case 'qa':
      items.push(
        { value: 'bugs', label: t('bugs'), count: grade.qa?.bugs.length },
        { value: 'report', label: t('report') },
        { value: 'review', label: t('review'), count: reviewCount },
      );
      break;
    case 'deliverable':
      items.push(
        { value: 'rubric', label: t('rubric') },
        { value: 'insights', label: t('insights') },
      );
      if (grade.template === 'HR') {
        items.push({ value: 'flags', label: t('flags'), count: grade.rubric?.flags?.length });
      }
      break;
    case 'case':
      items.push(
        { value: 'key', label: t('key') },
        { value: 'writing', label: t('writing') },
        { value: 'evidence', label: t('evidence') },
      );
      break;
  }
  return items;
}

function GradeTabs({ grade, family }: { grade: GradeView; family: GradeFamily }) {
  const t = useTranslations('grade.tabs');
  const tg = useTranslations('grade');
  const items = tabsFor(grade, family, (k) => t(k));
  const [tab, setTab] = useState<TabKey>(items[0]?.value ?? 'review');
  const prefix = 'grade';
  const reduce = usePrefersReducedMotion();
  const [pendingFocus, setPendingFocus] = useState<string | null>(null);
  const [focusComment, setFocusComment] = useState<{ id: string; nonce: number } | null>(null);

  // Evidencia del informe: abre la pestaña correcta y lleva al ítem exacto.
  useEvidenceRequest('grade', true, (target) => {
    const nav = gradeNavFor(target.ref, grade.template);
    if (!nav || !items.some((item) => item.value === nav.tab)) {
      revealElement(document.getElementById('grade-title'), reduce);
      return;
    }
    setTab(nav.tab);
    if ('commentId' in nav) {
      setFocusComment((current) => ({ id: nav.commentId, nonce: (current?.nonce ?? 0) + 1 }));
    } else {
      setPendingFocus(nav.domId);
    }
  });
  useEffect(() => {
    if (!pendingFocus) return;
    revealElement(document.getElementById(pendingFocus), reduce);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- consumir el destino una sola vez tras el render
    setPendingFocus(null);
  }, [pendingFocus, tab, reduce]);
  const missing = (
    <p className="border border-dashed border-border px-4 py-5 text-sm text-text-3">
      {tg('partMissing')}
    </p>
  );

  const panel = (): ReactNode => {
    switch (tab) {
      case 'tests':
        return grade.tests ? <TestsResults tests={grade.tests} /> : missing;
      case 'static':
        return grade.static ? (
          <StaticSignalsPanel part={grade.static} windowStart={null} windowEnd={null} />
        ) : (
          missing
        );
      case 'review':
        return (
          <CodeReviewViewer review={grade.review} diff={grade.diff} focusComment={focusComment} />
        );
      case 'bugs':
        return grade.qa ? <QaResults qa={grade.qa} /> : missing;
      case 'report':
        return grade.qa ? <BugReportMatches qa={grade.qa} /> : missing;
      case 'rubric':
        return grade.rubric ? (
          <RubricCriteria rubric={grade.rubric} idPrefix="grade-rubric" />
        ) : (
          missing
        );
      case 'insights':
        return grade.rubric ? (
          <RubricInsights rubric={grade.rubric} idPrefix="grade-rubric" />
        ) : (
          missing
        );
      case 'flags':
        return grade.rubric ? <HrFlags rubric={grade.rubric} /> : missing;
      case 'key':
        return grade.case?.key ? <CaseKeyResults score={grade.case.key} /> : missing;
      case 'writing':
        return grade.case?.writing ? (
          <div className="space-y-8">
            <RubricCriteria rubric={grade.case.writing} idPrefix="grade-writing" />
            {grade.case.writing.insights.length > 0 ? (
              <RubricInsights rubric={grade.case.writing} idPrefix="grade-writing" />
            ) : null}
          </div>
        ) : (
          missing
        );
      case 'evidence':
        return <CaseEvidencePanel evidence={grade.case?.evidence ?? null} />;
    }
  };

  return (
    <div className="space-y-5">
      <TabStrip idPrefix={prefix} label={t('label')} items={items} value={tab} onChange={setTab} />
      <div
        role="tabpanel"
        id={tabPanelId(prefix, tab)}
        aria-labelledby={tabId(prefix, tab)}
        tabIndex={0}
        className="focus-visible:outline-offset-4"
      >
        {panel()}
      </div>
    </div>
  );
}
