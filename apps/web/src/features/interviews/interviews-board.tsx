'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Interview } from '@hiremind/shared';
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
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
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
import { DecisionActions, DecisionChip } from './decision-controls';
import { DevLink } from './dev-link-notice';

type Pending = { kind: 'cancel' | 'resend'; interview: Interview };
type Outcome =
  | { kind: 'ok'; action: 'cancel' | 'resend' | 'discarded' | 'undone'; interview: Interview }
  | { kind: 'error'; code: ApiErrorCode };

/** `initialDecision` sale de `?decision=` (ya validado en lista blanca por la página). */
export function InterviewsBoard({ initialDecision = 'all' }: { initialDecision?: DecisionFilter }) {
  const t = useTranslations('interviews');
  const { organization } = useSession();
  const { state, reload, replace } = useResource(`interviews:${organization.id}`, (signal) =>
    hiringApi.listInterviews(organization.id, signal),
  );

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
      <LoadState resource={state} onRetry={reload} loadingLabel={t('loading')}>
        {(items) => (
          <Board
            items={items}
            initialDecision={initialDecision}
            onChange={(updated) => {
              replace(items.map((i) => (i.id === updated.id ? updated : i)));
            }}
          />
        )}
      </LoadState>
    </div>
  );
}

function Board({
  items,
  initialDecision,
  onChange,
}: {
  items: Interview[];
  initialDecision: DecisionFilter;
  onChange: (interview: Interview) => void;
}) {
  const t = useTranslations('interviews');
  const ts = useTranslations('interviews.statuses');
  const td = useTranslations('decisions');
  const apiErrorText = useApiErrorText();
  const dates = useDateFormat();
  const { organization } = useSession();
  const [lane, setLane] = useState<LaneId | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [decision, setDecision] = useState<DecisionFilter>(initialDecision);

  const byDecision = decision === 'all' ? items : items.filter((i) => i.decision === decision);
  const rows = lane ? byDecision.filter((i) => laneOf(i.status) === lane) : byDecision;

  const changeDecision = (next: DecisionFilter) => {
    setDecision(next);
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
            setLane(id as LaneId | null);
          }}
          shareLabel={(l, total) => t('share', { n: l.count, total })}
          lanes={INTERVIEW_LANES.map((l) => ({
            id: l.id,
            label: t(`lanes.${l.id}`),
            tone: l.tone,
            count: items.filter((i) => laneOf(i.status) === l.id).length,
            detail: l.statuses.map((s) => ts(s)).join(' · '),
          }))}
        />
      </div>

      <div aria-live="polite">
        {outcome?.kind === 'ok' ? (
          <Notice tone="pass">
            {outcome.action === 'cancel'
              ? t('cancelled', { name: outcome.interview.candidateName })
              : outcome.action === 'resend'
                ? t('resent', { name: outcome.interview.candidateName })
                : outcome.action === 'discarded'
                  ? td('discarded', { name: outcome.interview.candidateName })
                  : td('undone', { name: outcome.interview.candidateName })}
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
            detail: td('count', {
              n: value === 'all' ? items.length : items.filter((i) => i.decision === value).length,
            }),
          }))}
        />
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="font-mono text-xs text-text-3">
          {lane
            ? t('filtered', { lane: t(`lanes.${lane}`), n: rows.length })
            : t('all', { n: rows.length })}
        </p>
        {lane ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setLane(null);
            }}
          >
            {t('clearFilter')}
          </Button>
        ) : null}
      </div>

      <div data-tour="interviews-table">
        <DataTable<Interview>
          caption={t('tableCaption')}
          rows={rows}
          rowKey={(i) => i.id}
          empty={
            items.length === 0 ? (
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
                <Link href={`/app/jobs/${i.jobId}`} className="text-text-2 hover:text-amber-text">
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
              className: 'hidden md:table-cell whitespace-nowrap font-mono text-xs text-text-3',
              cell: (i) => (i.status === 'INVITED' ? dates.dateTime(i.linkExpiresAt) : '—'),
            },
            {
              id: 'created',
              header: t('columns.created'),
              className: 'hidden lg:table-cell whitespace-nowrap font-mono text-xs text-text-3',
              cell: (i) => dates.date(i.createdAt),
            },
            {
              id: 'actions',
              header: t('columns.actions'),
              className: 'text-right whitespace-nowrap',
              cell: (i) => (
                <span className="inline-flex gap-2">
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
