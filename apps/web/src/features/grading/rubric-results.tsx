'use client';

import { useTranslations } from 'next-intl';
import type { RubricPart } from '@hiremind/shared';
import { cn, evidenceTargetClass, LevelScale, Notice, QuoteChip, Tag } from '@hiremind/ui';
import { rubricCriterionDomId } from '@/lib/report/report';

/** Rúbrica con IA: cada criterio en una escala de 4 escalones, justificación y citas textuales. */
export function RubricCriteria({ rubric, idPrefix }: { rubric: RubricPart; idPrefix: string }) {
  const t = useTranslations('grade.rubric');
  const levels = [t('level.1'), t('level.2'), t('level.3'), t('level.4')];
  return (
    <div className="space-y-4">
      {rubric.status !== 'ok' ? (
        <Notice tone="warn">
          {t('aiSkipped')}
          {rubric.errorCode ? (
            <span className="ml-2 font-mono text-xs">{rubric.errorCode}</span>
          ) : null}
        </Notice>
      ) : null}
      {rubric.summary ? (
        <p className="max-w-prose text-pretty text-sm leading-relaxed text-text-2">
          {rubric.summary}
        </p>
      ) : null}
      <section aria-labelledby={`${idPrefix}-criteria`} className="space-y-3">
        <h3 id={`${idPrefix}-criteria`} className="label-mono text-text-3">
          {t('criteria')}
        </h3>
        <ol className="divide-y divide-border border border-border bg-panel">
          {rubric.criteria.map((c) => (
            <li
              key={c.key}
              id={rubricCriterionDomId(idPrefix, c.key)}
              tabIndex={-1}
              className={cn(
                'grid gap-x-6 gap-y-3 px-4 py-4 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]',
                evidenceTargetClass,
              )}
            >
              <div className="space-y-3">
                <p className="font-medium">
                  <span className="mr-2 font-mono text-xs text-amber-text">{c.key}</span>
                  {c.title}
                  <span className="ml-2 font-mono text-xs text-text-3">{c.weight}%</span>
                </p>
                <LevelScale
                  level={c.level}
                  stepLabels={levels}
                  label={
                    c.level === null
                      ? t('levelNone', { name: c.title })
                      : t('levelLabel', { name: c.title, level: c.level })
                  }
                  emptyText={t('noEvidence')}
                />
              </div>
              <div className="min-w-0 space-y-2">
                <p className="text-sm leading-relaxed text-text-2">{c.justification}</p>
                {c.quotes.length > 0 ? (
                  <ul aria-label={t('quotes')} className="flex flex-wrap gap-2">
                    {c.quotes.map((q, i) => (
                      <li key={i} className="max-w-full">
                        <QuoteChip quote={q} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="font-mono text-[0.6875rem] text-text-3">{t('noQuotes')}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
      </section>
      <p className="font-mono text-[0.6875rem] text-text-3">
        {[rubric.promptRef, rubric.model].filter(Boolean).join(' · ')}
        {rubric.promptRef || rubric.model ? ' · ' : ''}
        {t('discarded', { n: rubric.discarded })}
      </p>
    </div>
  );
}

/** Puntos clave esperados: cubiertos (con cita) y no cubiertos, en dos columnas. */
export function RubricInsights({ rubric, idPrefix }: { rubric: RubricPart; idPrefix: string }) {
  const t = useTranslations('grade.rubric');
  const covered = rubric.insights.filter((i) => i.covered);
  const missed = rubric.insights.filter((i) => !i.covered);
  const column = (title: string, list: typeof rubric.insights, ok: boolean) => (
    <div className="space-y-2">
      <p className={cn('label-mono', ok ? 'text-pass' : 'text-fail')}>
        {title} <span className="tabular-nums">{list.length}</span>
      </p>
      {list.length === 0 ? (
        <p className="text-sm text-text-3">{t('none')}</p>
      ) : (
        <ul className="space-y-3">
          {list.map((item, i) => (
            <li key={i} className="flex gap-2 text-sm">
              <span aria-hidden className={cn('font-mono', ok ? 'text-pass' : 'text-fail')}>
                {ok ? '✓' : '✗'}
              </span>
              <div className="min-w-0 space-y-1.5">
                <p className="text-text-2">{item.insight}</p>
                {item.quote ? <QuoteChip quote={item.quote} /> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
  return (
    <section aria-labelledby={`${idPrefix}-insights`} className="space-y-3">
      <h3 id={`${idPrefix}-insights`} className="label-mono text-text-3">
        {t('insights')}
      </h3>
      <div className="grid grid-cols-1 gap-6 border border-border bg-panel p-4 md:grid-cols-2">
        {column(t('covered'), covered, true)}
        {column(t('missed'), missed, false)}
      </div>
    </section>
  );
}

/** Solo HR: trampas del caso detectadas y alertas de sesgo / cumplimiento en el texto del candidato. */
export function HrFlags({ rubric }: { rubric: RubricPart }) {
  const t = useTranslations('grade.hr');
  return (
    <div className="space-y-8">
      <section aria-labelledby="hr-flags-title" className="space-y-3">
        <h3 id="hr-flags-title" className="label-mono text-text-3">
          {t('flags', { n: rubric.flags?.length ?? 0 })}
        </h3>
        {!rubric.flags || rubric.flags.length === 0 ? (
          <p className="border border-dashed border-border px-4 py-5 text-sm text-text-3">
            {t('noFlags')}
          </p>
        ) : (
          <ul className="space-y-3">
            {rubric.flags.map((flag, i) => (
              <li
                key={i}
                className="relative space-y-2 border border-fail/40 bg-panel py-3 pl-5 pr-4"
              >
                <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-fail" />
                <div className="flex flex-wrap items-center gap-2">
                  <Tag tone="fail">{t(`kind.${flag.kind}`)}</Tag>
                  <p className="font-medium">{flag.title}</p>
                </div>
                <p className="text-sm text-text-2">{flag.explanation}</p>
                <QuoteChip quote={flag.quote} clamp={false} />
              </li>
            ))}
          </ul>
        )}
      </section>
      {rubric.traps ? (
        <section aria-labelledby="hr-traps-title" className="space-y-3">
          <h3 id="hr-traps-title" className="label-mono text-text-3">
            {t('traps', {
              detected: rubric.traps.filter((x) => x.detected).length,
              total: rubric.traps.length,
            })}
          </h3>
          <ul className="divide-y divide-border border border-border bg-panel">
            {rubric.traps.map((trap, i) => (
              <li
                key={i}
                className="grid grid-cols-1 gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[8rem_minmax(0,1fr)_8rem]"
              >
                <Tag tone="amber">{t(`kind.${trap.kind}`)}</Tag>
                <div className="min-w-0 space-y-1.5">
                  <p className="text-sm text-text-2">{trap.description}</p>
                  {trap.quote ? <QuoteChip quote={trap.quote} /> : null}
                </div>
                <span
                  className={cn(
                    'font-mono text-xs sm:text-right',
                    trap.detected ? 'text-pass' : 'text-fail',
                  )}
                >
                  <span aria-hidden>{trap.detected ? '✓ ' : '✗ '}</span>
                  {trap.detected ? t('detected') : t('notDetected')}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
