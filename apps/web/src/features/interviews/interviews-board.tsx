'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Interview, InterviewSummary } from '@hiremind/shared';
import {
  Button,
  buttonVariants,
  ConfirmDialog,
  DataTable,
  Notice,
  PageHeader,
  PipelineStrip,
  SegmentedControl,
  StatusChip,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useDateFormat } from '@/features/shell/format';
import { ListLoadMore } from '@/features/shell/list-load-more';
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
import { useCursorList } from '@/features/shell/use-cursor-list';
import { useResource } from '@/features/shell/use-resource';
import { hiringApi } from '@/lib/api/hiring';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import {
  canCancel,
  canResend,
  DECISION_FILTERS,
  type DecisionFilter,
  INTERVIEW_LANES,
  interviewTone,
  isLiveStatus,
  laneOf,
  type LaneId,
} from '@/lib/hiring/status';
import { DecisionActions, DecisionChip, type DecisionAction } from './decision-controls';
import { DevLink } from './dev-link-notice';

type Pending = { kind: 'cancel' | 'resend'; interview: Interview };
type Outcome =
  | { kind: 'ok'; action: 'cancel' | 'resend' | DecisionAction; interview: Interview }
  | { kind: 'error'; code: ApiErrorCode };

/** Conteo de entrevistas que cumplen carril y decisión según el resumen de la API. */
function countOf(
  summary: InterviewSummary | null,
  match: { lane?: LaneId | null; decision?: DecisionFilter },
): number | null {
  if (summary === null) return null;
  return summary.counts
    .filter(
      (c) =>
        (match.lane == null || laneOf(c.status) === match.lane) &&
        (match.decision === undefined || match.decision === 'all' || c.decision === match.decision),
    )
    .reduce((sum, c) => sum + c.count, 0);
}

/**
 * `initialDecision` sale de `?decision=` (ya validado en lista blanca por la página). La lista va
 * paginada por cursor con los filtros en la API (carril y decisión); los conteos de la franja y de
 * los filtros salen del resumen agrupado, así no dependen de cuántas filas se cargaron.
 */
export function InterviewsBoard({ initialDecision = 'all' }: { initialDecision?: DecisionFilter }) {
  const t = useTranslations('interviews');
  const { organization } = useSession();
  const orgId = organization.id;
  const [lane, setLane] = useState<LaneId | null>(null);
  const [decision, setDecision] = useState<DecisionFilter>(initialDecision);
  const summary = useResource(`interviews-summary:${orgId}`, (signal) =>
    hiringApi.interviewSummary(orgId, signal),
  );
  const list = useCursorList(`interviews:${orgId}:${lane ?? 'all'}:${decision}`, (cursor, signal) =>
    hiringApi.listInterviews(orgId, signal, {
      lane: lane ?? undefined,
      decision: decision === 'all' ? undefined : decision,
      cursor,
    }),
  );

  // Tras una mutación los conteos se refrescan sin parpadeo (la lista se actualiza en su sitio).
  const refreshSummary = () => {
    hiringApi
      .interviewSummary(orgId)
      .then(summary.replace)
      .catch(() => undefined);
  };

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede')}
        actions={
          <Link href="/app/interviews/new" className={buttonVariants()}>
            + {t('invite')}
          </Link>
        }
      />
      <Board
        list={list}
        summary={summary.state.status === 'ready' ? summary.state.data : null}
        summaryFailed={summary.state.status === 'error'}
        onRetrySummary={summary.reload}
        lane={lane}
        onLane={setLane}
        decision={decision}
        onDecision={setDecision}
        onChange={(updated) => {
          // El filtro corre en la API: una fila que ya no cumple carril o decisión sale de la
          // vista (si no, quedaría listada bajo un filtro al que no pertenece).
          const fits =
            (lane === null || laneOf(updated.status) === lane) &&
            (decision === 'all' || updated.decision === decision);
          if (fits) list.update(updated);
          else list.remove(updated.id);
          refreshSummary();
        }}
      />
    </div>
  );
}

function Board({
  list,
  summary,
  summaryFailed,
  onRetrySummary,
  lane,
  onLane,
  decision,
  onDecision,
  onChange,
}: {
  list: ReturnType<typeof useCursorList<Interview>>;
  summary: InterviewSummary | null;
  /** El resumen falló: los conteos muestran "—" y se ofrece reintentar (nunca un 0 engañoso). */
  summaryFailed: boolean;
  onRetrySummary: () => void;
  lane: LaneId | null;
  onLane: (lane: LaneId | null) => void;
  decision: DecisionFilter;
  onDecision: (decision: DecisionFilter) => void;
  onChange: (interview: Interview) => void;
}) {
  const t = useTranslations('interviews');
  const ts = useTranslations('interviews.statuses');
  const td = useTranslations('decisions');
  const apiErrorText = useApiErrorText();
  const dates = useDateFormat();
  const { organization } = useSession();
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const orgTotal = countOf(summary, {});
  const matching = countOf(summary, { lane, decision });

  const changeDecision = (next: DecisionFilter) => {
    onDecision(next);
    // La URL refleja el filtro (compartible y usado por la paleta) sin recargar la página.
    const url = new URL(window.location.href);
    if (next === 'all') url.searchParams.delete('decision');
    else url.searchParams.set('decision', next);
    window.history.replaceState(window.history.state, '', url);
  };

  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const updated =
        pending.kind === 'cancel'
          ? await hiringApi.cancelInterview(organization.id, pending.interview.id)
          : await hiringApi.resendInterview(organization.id, pending.interview.id);
      onChange(updated);
      setOutcome({ kind: 'ok', action: pending.kind, interview: updated });
    } catch (error) {
      setOutcome({ kind: 'error', code: isApiError(error) ? error.code : 'internal' });
    } finally {
      setBusy(false);
      setPending(null);
    }
  };

  return (
    <div className="space-y-6">
      <div data-tour="pipeline">
        <PipelineStrip
          label={t('pipelineLabel')}
          selected={lane}
          onSelect={(id) => {
            onLane(id as LaneId | null);
          }}
          shareLabel={(l, total) => t('share', { n: l.count, total })}
          lanes={INTERVIEW_LANES.map((l) => ({
            id: l.id,
            label: t(`lanes.${l.id}`),
            tone: l.tone,
            count: countOf(summary, { lane: l.id }),
            detail: l.statuses.map((s) => ts(s)).join(' · '),
          }))}
        />
      </div>

      {summaryFailed ? (
        <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-text-3">
          <span>{t('summaryFailed')}</span>
          <Button variant="ghost" size="sm" onClick={onRetrySummary}>
            {t('summaryRetry')}
          </Button>
        </div>
      ) : null}

      <div aria-live="polite">
        {outcome?.kind === 'ok' ? (
          <Notice tone="pass">
            {outcome.action === 'cancel'
              ? t('cancelled', { name: outcome.interview.candidateName })
              : outcome.action === 'resend'
                ? t('resent', { name: outcome.interview.candidateName })
                : td(outcome.action, { name: outcome.interview.candidateName })}
            <DevLink raw={outcome.interview.devOnlyMagicLink} />
          </Notice>
        ) : outcome?.kind === 'error' ? (
          <Notice tone="fail">{apiErrorText(outcome.code)}</Notice>
        ) : null}
      </div>

      <div className="overflow-x-auto">
        <SegmentedControl<DecisionFilter>
          name="decision-filter"
          legend={td('filterLegend')}
          size="sm"
          className="min-w-max max-w-3xl"
          value={decision}
          onChange={changeDecision}
          options={DECISION_FILTERS.map((value) => ({
            value,
            label: value === 'all' ? td('filterAll') : td(`labels.${value}`),
            detail: ((n) => (n === null ? '—' : td('count', { n })))(
              countOf(summary, { decision: value }),
            ),
          }))}
        />
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="font-mono text-xs text-text-3">
          {lane
            ? t('filtered', { lane: t(`lanes.${lane}`), n: matching ?? list.items.length })
            : t('all', { n: matching ?? list.items.length })}
        </p>
        {lane ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onLane(null);
            }}
          >
            {t('clearFilter')}
          </Button>
        ) : null}
      </div>

      <div data-tour="interviews-table">
        <LoadState resource={list.resource} onRetry={list.reload} loadingLabel={t('loading')}>
          {(rows) => (
            <DataTable<Interview>
              caption={t('tableCaption')}
              rows={rows}
              rowKey={(i) => i.id}
              loadingRows={list.loadingMore ? 3 : 0}
              empty={
                orgTotal === 0 || (orgTotal === null && lane === null && decision === 'all') ? (
                  <span className="space-y-3">
                    <span className="block">{t('empty')}</span>
                    <Link
                      href="/app/interviews/new"
                      className="font-mono text-xs text-amber-text underline"
                    >
                      {t('emptyCta')}
                    </Link>
                  </span>
                ) : lane ? (
                  t('emptyLane')
                ) : (
                  td('emptyFilter')
                )
              }
              columns={[
                {
                  id: 'candidate',
                  header: t('columns.candidate'),
                  rowHeader: true,
                  cell: (i) => (
                    <Link
                      href={`/app/interviews/${i.id}`}
                      className="font-medium hover:text-amber-text"
                    >
                      {i.candidateName}
                    </Link>
                  ),
                },
                {
                  id: 'job',
                  header: t('columns.job'),
                  cell: (i) => (
                    <Link
                      href={`/app/jobs/${i.jobId}`}
                      className="text-text-2 hover:text-amber-text"
                    >
                      {i.jobTitle}
                    </Link>
                  ),
                },
                {
                  id: 'status',
                  header: t('columns.status'),
                  cell: (i) => (
                    <StatusChip
                      tone={interviewTone(i.status)}
                      label={ts(i.status)}
                      live={isLiveStatus(i.status)}
                    />
                  ),
                },
                {
                  id: 'decision',
                  header: td('column'),
                  className: 'hidden sm:table-cell',
                  cell: (i) => <DecisionChip decision={i.decision} />,
                },
                {
                  id: 'expires',
                  header: t('columns.expires'),
                  className: 'hidden xl:table-cell whitespace-nowrap font-mono text-xs text-text-3',
                  cell: (i) => (i.status === 'INVITED' ? dates.dateTime(i.linkExpiresAt) : '—'),
                },
                {
                  id: 'created',
                  header: t('columns.created'),
                  className:
                    'hidden 2xl:table-cell whitespace-nowrap font-mono text-xs text-text-3',
                  cell: (i) => dates.date(i.createdAt),
                },
                {
                  id: 'actions',
                  header: t('columns.actions'),
                  // Hasta cinco acciones por fila: pueden pasar a una segunda línea en vez de
                  // empujar la tabla fuera de la pantalla y cortar los últimos botones.
                  className: 'text-right',
                  cell: (i) => (
                    <span className="inline-flex min-w-56 flex-wrap justify-end gap-2">
                      <Link
                        href={`/app/interviews/${i.id}`}
                        aria-label={t('openFor', { name: i.candidateName })}
                        className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                      >
                        {t('open')}
                      </Link>
                      {canResend(i.status) ? (
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={t('resendFor', { name: i.candidateName })}
                          onClick={() => {
                            setOutcome(null);
                            setPending({ kind: 'resend', interview: i });
                          }}
                        >
                          {t('resend')}
                        </Button>
                      ) : null}
                      <DecisionActions
                        interview={i}
                        density="compact"
                        onChange={(updated, action) => {
                          onChange(updated);
                          setOutcome({ kind: 'ok', action, interview: updated });
                        }}
                        onError={(code) => {
                          setOutcome({ kind: 'error', code });
                        }}
                      />
                      {canCancel(i.status) ? (
                        <Button
                          variant="danger"
                          size="sm"
                          aria-label={t('cancelFor', { name: i.candidateName })}
                          onClick={() => {
                            setOutcome(null);
                            setPending({ kind: 'cancel', interview: i });
                          }}
                        >
                          {t('cancel')}
                        </Button>
                      ) : null}
                    </span>
                  ),
                },
              ]}
            />
          )}
        </LoadState>
        <ListLoadMore list={list} total={matching ?? undefined} />
      </div>

      <ConfirmDialog
        open={pending !== null}
        busy={busy}
        tone={pending?.kind === 'cancel' ? 'danger' : 'primary'}
        title={
          pending?.kind === 'cancel'
            ? t('confirmCancelTitle', { name: pending.interview.candidateName })
            : t('confirmResendTitle', { name: pending?.interview.candidateName ?? '' })
        }
        confirmLabel={pending?.kind === 'cancel' ? t('confirmCancel') : t('confirmResend')}
        cancelLabel={t('confirmBack')}
        onCancel={() => {
          setPending(null);
        }}
        onConfirm={() => void confirm()}
      >
        {pending?.kind === 'cancel' ? t('confirmCancelBody') : t('confirmResendBody')}
      </ConfirmDialog>
    </div>
  );
}
