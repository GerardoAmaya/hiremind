'use client';

import { useTranslations } from 'next-intl';
import type { QaPart } from '@hiremind/shared';
import { cn, evidenceTargetClass, Notice, QuoteChip, SeverityChip, Tag } from '@hiremind/ui';
import { severityLevel, sortBugs } from '@/lib/challenge/challenge';
import { qaMath } from '@/lib/grading/grading';
import { qaBugDomId } from '@/lib/report/report';

/**
 * QA: matriz de fallas sembradas (fila) por resultado (detectada / no detectada), falsos positivos,
 * la cuenta del puntaje paso a paso y BUGS.md emparejado por la IA con la cita de cada fila.
 */
export function QaResults({ qa }: { qa: QaPart }) {
  const t = useTranslations('grade.qa');
  const ts = useTranslations('qaBugs.severity');
  const bugs = sortBugs(qa.bugs);
  const math = qaMath(qa);
  const caught = qa.bugs.filter((b) => b.caught).length;

  return (
    <div className="space-y-8">
      {qa.outcome !== 'completed' ? (
        <Notice tone="warn">
          {t(`outcome.${qa.outcome}`)}
          {qa.errorCode ? <span className="ml-2 font-mono text-xs">{qa.errorCode}</span> : null}
        </Notice>
      ) : null}

      <section aria-labelledby="qa-matrix-title" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="qa-matrix-title" className="label-mono text-text-3">
            {t('matrix')}
          </h3>
          <span className="font-mono text-xs text-text-2">
            {t('matrixSummary', { caught, total: qa.bugs.length, tests: qa.candidateTests })}
          </span>
        </div>
        <div
          role="region"
          aria-label={t('matrix')}
          tabIndex={0}
          className="overflow-x-auto border border-border bg-panel"
        >
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">{t('matrix')}</caption>
            <thead>
              <tr className="border-b border-border bg-code text-left">
                <th
                  scope="col"
                  className="label-mono px-4 py-2 font-normal text-code-foreground/70"
                >
                  {t('bug')}
                </th>
                <th
                  scope="col"
                  className="label-mono px-4 py-2 font-normal text-code-foreground/70"
                >
                  {t('severity')}
                </th>
                <th
                  scope="col"
                  className="label-mono w-28 px-4 py-2 text-center font-normal text-code-foreground/70"
                >
                  {t('caught')}
                </th>
                <th
                  scope="col"
                  className="label-mono w-28 px-4 py-2 text-center font-normal text-code-foreground/70"
                >
                  {t('missed')}
                </th>
              </tr>
            </thead>
            <tbody>
              {bugs.map((bug) => (
                <tr
                  key={bug.key}
                  id={qaBugDomId(bug.key)}
                  tabIndex={-1}
                  className={cn(
                    'border-b border-border align-top last:border-b-0',
                    evidenceTargetClass,
                  )}
                >
                  <th scope="row" className="px-4 py-3 text-left font-normal">
                    <span className="mr-2 font-mono text-xs text-amber-text">{bug.key}</span>
                    <span className="font-medium">{bug.title}</span>
                    <span className="block font-mono text-[0.6875rem] text-text-3">
                      {bug.storyKey} · {bug.criterionKey}
                    </span>
                    {bug.caughtBy.length > 0 ? (
                      <details className="mt-1">
                        <summary className="cursor-pointer font-mono text-[0.6875rem] text-text-2">
                          {t('caughtBy', { n: bug.caughtBy.length })}
                        </summary>
                        <ul className="mt-1 space-y-0.5 font-mono text-[0.6875rem] text-text-2">
                          {bug.caughtBy.map((name) => (
                            <li key={name}>{name}</li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                    {bug.variantError ? (
                      <span className="mt-1 block font-mono text-[0.6875rem] text-fail">
                        {t('variantError', { code: bug.variantError })}
                      </span>
                    ) : null}
                  </th>
                  <td className="px-4 py-3">
                    <SeverityChip level={severityLevel(bug.severity)} label={ts(bug.severity)} />
                  </td>
                  <td className="px-4 py-3 text-center">
                    {bug.caught ? (
                      <span className="font-mono text-xs text-pass">
                        <span aria-hidden>■ </span>
                        {t('caughtMark')}
                      </span>
                    ) : (
                      <span aria-hidden className="text-text-3">
                        ·
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-center">
                    {!bug.caught ? (
                      <span className="font-mono text-xs text-fail">
                        <span aria-hidden>□ </span>
                        {t('missedMark')}
                      </span>
                    ) : (
                      <span aria-hidden className="text-text-3">
                        ·
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-labelledby="qa-math-title" className="space-y-3">
          <h3 id="qa-math-title" className="label-mono text-text-3">
            {t('math')}
          </h3>
          <div className="space-y-1 border border-border bg-code px-4 py-3 font-mono text-xs leading-6 text-code-foreground/90">
            {math.bySeverity.map((s) => (
              <p key={s.severity} className="flex justify-between gap-4">
                <span>
                  {ts(s.severity)} ×{s.weight} ·{' '}
                  {t('mathCaught', { caught: s.caught, total: s.total })}
                </span>
                <span className="tabular-nums">{s.caught * s.weight}</span>
              </p>
            ))}
            <p className="flex justify-between gap-4 border-t border-code-foreground/15 pt-1">
              <span>{t('mathCaughtWeight')}</span>
              <span className="tabular-nums">
                {math.caughtWeight} / {math.totalWeight}
              </span>
            </p>
            <p className="flex justify-between gap-4">
              <span>
                {t('mathPenalty', {
                  fp: math.falsePositives,
                  cap: math.cap,
                })}
                {math.capped ? <span className="ml-2 text-amber">{t('mathCapped')}</span> : null}
              </span>
              <span className="tabular-nums text-fail">−{math.penalty}</span>
            </p>
            <p className="flex justify-between gap-4 border-t border-code-foreground/15 pt-1 text-code-foreground">
              <span>{t('mathFormula')}</span>
              <span className="tabular-nums text-amber">{math.score.toFixed(1)}</span>
            </p>
          </div>
        </section>

        <section aria-labelledby="qa-fp-title" className="space-y-3">
          <h3 id="qa-fp-title" className="label-mono text-text-3">
            {t('falsePositives', { n: qa.falsePositives.length })}
          </h3>
          {qa.falsePositives.length === 0 ? (
            <p className="border border-dashed border-border px-4 py-5 text-sm text-text-3">
              {t('noFalsePositives')}
            </p>
          ) : (
            <ul className="divide-y divide-border border border-border bg-panel">
              {qa.falsePositives.map((fp) => (
                <li key={fp.name} className="space-y-1 px-4 py-2.5">
                  <p className="font-mono text-xs">
                    <span className="mr-2 text-fail">✗</span>
                    {fp.name}
                  </p>
                  {fp.message ? (
                    <pre className="whitespace-pre-wrap break-words bg-code px-2 py-1 font-mono text-[0.6875rem] text-code-foreground/80">
                      {fp.message}
                    </pre>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

/** BUGS.md: cada fila emparejada con su falla (o ninguna), con la cita textual de la fila. */
export function BugReportMatches({ qa }: { qa: QaPart }) {
  const t = useTranslations('grade.qa');
  const report = qa.report;
  const titles = new Map(qa.bugs.map((b) => [b.key, b.title]));
  return (
    <section aria-labelledby="qa-report-title" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="qa-report-title" className="label-mono text-text-3">
          {t('report')}
        </h3>
        <span className="font-mono text-[0.6875rem] text-text-3">
          {t('reportMeta', { rows: report.rows, discarded: report.discarded })}
          {report.promptRef ? ` · ${report.promptRef}` : ''}
        </span>
      </div>
      {report.status !== 'ok' ? (
        <Notice tone="warn">
          {t('reportSkipped')}
          {report.errorCode ? (
            <span className="ml-2 font-mono text-xs">{report.errorCode}</span>
          ) : null}
        </Notice>
      ) : null}
      {!report.found ? (
        <p className="border border-dashed border-border px-4 py-5 text-sm text-text-3">
          {t('reportMissing')}
        </p>
      ) : report.matches.length === 0 ? (
        <p className="border border-dashed border-border px-4 py-5 text-sm text-text-3">
          {t('noMatches')}
        </p>
      ) : (
        <ol className="divide-y divide-border border border-border bg-panel">
          {[...report.matches]
            .sort((a, b) => a.row - b.row)
            .map((m) => (
              <li
                key={m.row}
                className="grid items-start gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[4rem_10rem_minmax(0,1fr)]"
              >
                <span className="font-mono text-xs text-text-3">{t('row', { n: m.row + 1 })}</span>
                <span>
                  {m.bugKey ? (
                    <Tag tone="pass" title={titles.get(m.bugKey)}>
                      {m.bugKey}
                    </Tag>
                  ) : (
                    <Tag>{t('unmatched')}</Tag>
                  )}
                </span>
                <QuoteChip
                  quote={m.quote}
                  clamp={false}
                  className={cn(!m.bugKey && 'opacity-80')}
                />
              </li>
            ))}
        </ol>
      )}
    </section>
  );
}
