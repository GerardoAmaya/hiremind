'use client';

import { useTranslations } from 'next-intl';
import type { ReportAdjustment } from '@hiremind/shared';
import { Button, EventTimeline, Notice, Skeleton } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useDateFormat } from '@/features/shell/format';
import type { ApiErrorCode } from '@/lib/api/errors';
import { formatScore } from '@/lib/report/report';

export type HistoryState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly code: ApiErrorCode }
  | { readonly status: 'ready'; readonly items: readonly ReportAdjustment[] };

/** Historial de ajustes (solo de agregar): quién, de cuánto a cuánto, por qué y cuándo. */
export function AdjustmentHistory({
  state,
  onRetry,
}: {
  state: HistoryState;
  onRetry: () => void;
}) {
  const t = useTranslations('report.history');
  const tp = useTranslations('report.parts');
  const tv = useTranslations('report.verdicts');
  const apiErrorText = useApiErrorText();
  const dates = useDateFormat();

  if (state.status === 'idle') return null;
  if (state.status === 'loading') {
    return (
      <div aria-busy="true">
        <Skeleton className="h-20" />
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="space-y-2">
        <Notice tone="fail">{apiErrorText(state.code)}</Notice>
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t('retry')}
        </Button>
      </div>
    );
  }

  const value = (a: ReportAdjustment, side: 'from' | 'to') => {
    if (a.target === 'verdict') {
      const v = side === 'from' ? a.fromVerdict : a.toVerdict;
      return v ? tv(v) : t('none');
    }
    return formatScore(side === 'from' ? a.fromScore : a.toScore);
  };

  return (
    <EventTimeline
      label={t('label')}
      emptyText={t('empty')}
      events={state.items.map((a) => {
        const reverted = a.target === 'verdict' ? a.toVerdict === null : a.toScore === null;
        return {
          id: a.id,
          time: dates.dateTime(a.createdAt),
          dateTime: a.createdAt,
          tone: a.target === 'verdict' ? 'amber' : 'neutral',
          flag: reverted ? t('reverted') : `v${a.reportVersion}`,
          title: (
            <p className="text-sm">
              <span className="font-medium">{a.actor?.name ?? t('formerUser')}</span>{' '}
              <span className="text-text-2">
                {t('changed', { target: a.target === 'verdict' ? t('verdict') : tp(a.target) })}
              </span>{' '}
              <span className="whitespace-nowrap font-mono text-xs tabular-nums">
                <span className="text-text-3 line-through decoration-text-3/60">
                  {value(a, 'from')}
                </span>
                <span aria-hidden className="px-1.5 text-amber-text">
                  →
                </span>
                <span className="sr-only">{t('to')}</span>
                <span className="text-foreground">
                  {reverted ? t('systemValue') : value(a, 'to')}
                </span>
              </span>
            </p>
          ),
          detail: (
            <blockquote className="whitespace-pre-wrap break-words border-l border-border pl-3 text-text-2">
              {a.reason}
            </blockquote>
          ),
        };
      })}
    />
  );
}
