'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { SignalStatus, StaticPart, StaticSignals, TestsPart } from '@hiremind/shared';
import { CellBar, cn, evidenceTargetClass, Notice, SegmentedMeter, Tag } from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { displayTestName, shortSha } from '@/lib/challenge/challenge';
import { commitSlots, pct, sizeCells, truncate } from '@/lib/grading/grading';
import { testCriterionDomId } from '@/lib/report/report';

const STORY_TONE = { complete: 'pass', partial: 'amber', failed: 'fail' } as const;

function ratioTone(ratio: number): 'pass' | 'amber' | 'fail' {
  return ratio >= 1 ? 'pass' : ratio > 0 ? 'amber' : 'fail';
}

/** Tests ocultos por HU y criterio, con los nombres de los que fallaron desplegables. */
export function TestsResults({ tests }: { tests: TestsPart }) {
  const t = useTranslations('grade.tests');
  return (
    <section aria-labelledby="grade-tests-title" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 id="grade-tests-title" className="label-mono text-text-3">
          {t('title')}
        </h3>
        <p className="font-mono text-xs tabular-nums text-text-2">
          {t('summary', { passed: tests.passed, total: tests.total })}
          {tests.durationMs !== null ? ` · ${(tests.durationMs / 1000).toFixed(1)} s` : ''}
        </p>
      </div>
      {tests.outcome !== 'completed' ? (
        <Notice tone="warn">
          {t(`outcome.${tests.outcome}`)}
          {tests.errorCode ? (
            <span className="ml-2 font-mono text-xs">{tests.errorCode}</span>
          ) : null}
        </Notice>
      ) : null}
      <ol className="space-y-3">
        {tests.stories.map((story) => (
          <li key={story.storyKey} className="border border-border bg-panel">
            <div className="grid items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto]">
              <p className="min-w-0 font-medium">
                <span className="mr-2 font-mono text-xs text-amber-text">{story.storyKey}</span>
                {story.title}
              </p>
              <SegmentedMeter
                label={t('storyMeter', { story: story.storyKey, pct: pct(story.ratio) })}
                value={story.ratio}
                segments={10}
                tone={STORY_TONE[story.status]}
              />
              <span className="flex items-center gap-2 sm:justify-end">
                <span className="font-mono text-xs tabular-nums text-text-2">
                  {story.passed}/{story.total}
                </span>
                <Tag tone={STORY_TONE[story.status]}>{t(`status.${story.status}`)}</Tag>
              </span>
            </div>
            <ul className="divide-y divide-border">
              {story.criteria.map((criterion) => {
                const failing = criterion.tests.filter((x) => x.status !== 'passed');
                return (
                  <li
                    key={criterion.criterionKey}
                    id={testCriterionDomId(story.storyKey, criterion.criterionKey)}
                    tabIndex={-1}
                    className={cn('px-4 py-2.5', evidenceTargetClass)}
                  >
                    <div className="grid items-center gap-x-4 gap-y-1 sm:grid-cols-[5rem_minmax(0,1fr)_4rem]">
                      <span className="font-mono text-xs text-text-2">
                        {criterion.criterionKey}
                      </span>
                      <CellBar
                        filled={criterion.passed}
                        cells={Math.max(1, criterion.total)}
                        tone={ratioTone(criterion.ratio)}
                        className="max-w-64"
                      />
                      <span className="font-mono text-xs tabular-nums sm:text-right">
                        <span className="sr-only">
                          {t('criterionRatio', { criterion: criterion.criterionKey })}{' '}
                        </span>
                        {criterion.passed}/{criterion.total}
                      </span>
                    </div>
                    {failing.length > 0 ? (
                      <details className="group mt-2">
                        <summary className="cursor-pointer font-mono text-xs text-fail marker:text-text-3">
                          {t('failing', { n: failing.length })}
                        </summary>
                        <ul className="mt-2 space-y-1.5 border-l border-fail/40 pl-3">
                          {failing.map((test) => (
                            <li key={test.name} className="space-y-0.5">
                              <p className="font-mono text-xs text-foreground">
                                <span className="mr-2 text-fail">
                                  ✗ {t(`testStatus.${test.status}`)}
                                </span>
                                {displayTestName(test.name)}
                              </p>
                              {test.message ? (
                                <pre className="whitespace-pre-wrap break-words bg-code px-2 py-1 font-mono text-[0.6875rem] text-code-foreground/80">
                                  {test.message}
                                </pre>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ol>
      {tests.missing.length > 0 ? (
        <div className="space-y-2 border border-dashed border-fail/50 px-4 py-3">
          <p className="label-mono text-fail">{t('missing', { n: tests.missing.length })}</p>
          <ul className="space-y-1 font-mono text-xs text-text-2">
            {tests.missing.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

type SignalKey = 'typescript' | 'eslint' | 'tests' | 'secrets' | 'audit' | 'git';

/** Panel de señales estáticas deterministas: una fila de instrumento por herramienta. */
export function StaticSignalsPanel({
  part,
  windowStart,
  windowEnd,
}: {
  part: StaticPart;
  windowStart?: string | null;
  windowEnd?: string | null;
}) {
  const t = useTranslations('grade.static');
  const signals = part.signals;
  const breakdown = new Map(part.breakdown.map((b) => [b.key, b]));

  const row = (
    key: SignalKey,
    status: SignalStatus | undefined,
    value: ReactNode,
    detail?: ReactNode,
  ) => {
    const b = breakdown.get(key);
    return (
      <li
        key={key}
        className="grid gap-x-5 gap-y-2 px-4 py-3 md:grid-cols-[9rem_minmax(0,1fr)_9rem]"
      >
        <div className="space-y-1">
          <p className="font-medium">{t(`signal.${key}`)}</p>
          {status && status !== 'ok' ? (
            <Tag tone={status === 'error' ? 'fail' : 'neutral'}>{t(`signalStatus.${status}`)}</Tag>
          ) : status === undefined ? (
            <Tag>{t('notReported')}</Tag>
          ) : null}
        </div>
        <div className="min-w-0 space-y-2">
          <div className="font-mono text-sm tabular-nums">{value}</div>
          {detail}
        </div>
        <div className="space-y-1 md:text-right">
          {b ? (
            <>
              <SegmentedMeter
                label={t('componentMeter', { name: t(`signal.${key}`), pct: pct(b.score) })}
                value={b.score}
                segments={10}
                tone={b.score >= 0.75 ? 'pass' : b.score >= 0.4 ? 'amber' : 'fail'}
              />
              <p className="font-mono text-[0.6875rem] tabular-nums text-text-3">
                {pct(b.score)}% · {b.note}
              </p>
            </>
          ) : null}
        </div>
      </li>
    );
  };

  return (
    <section aria-labelledby="grade-static-title" className="space-y-4">
      <h3 id="grade-static-title" className="label-mono text-text-3">
        {t('title')}
      </h3>
      {signals === null ? (
        <p className="border border-dashed border-border px-4 py-5 text-sm text-text-3">
          {t('none')}
        </p>
      ) : (
        <ul className="divide-y divide-border border border-border bg-panel">
          {row(
            'typescript',
            signals.typescript?.status,
            signals.typescript ? t('tsErrors', { n: signals.typescript.errors }) : '—',
            signals.typescript && signals.typescript.diagnostics.length > 0 ? (
              <Expand label={t('showDiagnostics', { n: signals.typescript.diagnostics.length })}>
                {signals.typescript.diagnostics.map((d, i) => (
                  <li key={i}>
                    <Loc path={d.path} line={d.line} />{' '}
                    <span className="text-candidate">{d.code}</span> {d.message}
                  </li>
                ))}
              </Expand>
            ) : null,
          )}
          {row(
            'eslint',
            signals.eslint?.status,
            signals.eslint
              ? t('eslintCounts', {
                  errors: signals.eslint.errors,
                  warnings: signals.eslint.warnings,
                  config: t(`eslintConfig.${signals.eslint.config}`),
                })
              : '—',
            signals.eslint && signals.eslint.messages.length > 0 ? (
              <Expand label={t('showMessages', { n: signals.eslint.messages.length })}>
                {signals.eslint.messages.map((m, i) => (
                  <li key={i}>
                    <Loc path={m.path} line={m.line} />{' '}
                    <span className={m.severity === 'error' ? 'text-fail' : 'text-amber-text'}>
                      {m.ruleId ?? t('noRule')}
                    </span>{' '}
                    {m.message}
                  </li>
                ))}
              </Expand>
            ) : null,
          )}
          {row(
            'tests',
            signals.candidateTests?.status,
            signals.candidateTests ? (
              <>
                {t('ownTests', {
                  passed: signals.candidateTests.passed,
                  failed: signals.candidateTests.failed,
                  skipped: signals.candidateTests.skipped,
                })}
                <span className="ml-3 text-text-3">
                  {signals.candidateTests.lineCoveragePct === null
                    ? t('noCoverage')
                    : t('coverage', { pct: Math.round(signals.candidateTests.lineCoveragePct) })}
                </span>
              </>
            ) : (
              '—'
            ),
            signals.candidateTests?.lineCoveragePct != null ? (
              <SegmentedMeter
                label={t('coverageMeter')}
                value={signals.candidateTests.lineCoveragePct / 100}
                segments={20}
                tone="candidate"
                className="max-w-72"
              />
            ) : null,
          )}
          {row(
            'audit',
            signals.npmAudit?.status,
            signals.npmAudit ? <AuditCounts audit={signals.npmAudit} /> : '—',
          )}
          {row(
            'secrets',
            signals.secrets?.status,
            signals.secrets ? (
              <span className={signals.secrets.total > 0 ? 'text-fail' : undefined}>
                {t('secretHits', { n: signals.secrets.total })}
              </span>
            ) : (
              '—'
            ),
            signals.secrets && signals.secrets.hits.length > 0 ? (
              <ul aria-label={t('secretList')} className="space-y-1 font-mono text-xs text-text-2">
                {signals.secrets.hits.map((h, i) => (
                  <li key={i}>
                    <Loc path={h.path} line={h.line} /> <span className="text-fail">{h.rule}</span>
                  </li>
                ))}
              </ul>
            ) : null,
          )}
          {row(
            'git',
            signals.commits?.status,
            part.commits ? (
              <>
                {t('commitCount', { n: part.commits.count })}
                <span className="ml-3 text-text-3">
                  {t('conventional', { pct: pct(part.commits.conventionalRatio) })}
                </span>
              </>
            ) : (
              '—'
            ),
            part.commits ? (
              <p className="font-mono text-xs text-text-3">
                {t('commitHeuristics', {
                  vague: part.commits.vagueMessages,
                  large: part.commits.largeCommits,
                  span: part.commits.spanMinutes ?? '—',
                })}
              </p>
            ) : null,
          )}
        </ul>
      )}
      {signals?.commits && signals.commits.items.length > 0 ? (
        <CommitTimeline
          items={signals.commits.items}
          total={signals.commits.total}
          from={windowStart}
          to={windowEnd}
        />
      ) : null}
    </section>
  );
}

function Loc({ path, line }: { path: string; line: number }) {
  return (
    <span className="text-code-foreground/90">
      {path}:<span className="text-amber-text">{line}</span>
    </span>
  );
}

function Expand({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details>
      <summary className="cursor-pointer font-mono text-xs text-text-2 marker:text-text-3">
        {label}
      </summary>
      <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto bg-code px-3 py-2 font-mono text-xs text-code-foreground/80">
        {children}
      </ul>
    </details>
  );
}

function AuditCounts({ audit }: { audit: NonNullable<StaticSignals['npmAudit']> }) {
  const t = useTranslations('grade.static');
  const levels = [
    ['critical', audit.critical, 'text-fail'],
    ['high', audit.high, 'text-fail'],
    ['moderate', audit.moderate, 'text-amber-text'],
    ['low', audit.low, 'text-text-2'],
  ] as const;
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1">
      {levels.map(([key, n, tone]) => (
        <span key={key} className={n > 0 ? tone : 'text-text-3'}>
          {t(`audit.${key}`, { n })}
        </span>
      ))}
    </span>
  );
}

type CommitItem = NonNullable<StaticSignals['commits']>['items'][number];

const SLOTS = 32;
const BAR_CELLS = 10;

/**
 * Historial de commits en la ventana del reto: columnas por tramo de tiempo con su tamaño en
 * celdas (escala logarítmica) y, debajo, la lista con asunto truncado (texto, nunca HTML).
 */
export function CommitTimeline({
  items,
  total,
  from,
  to,
}: {
  items: readonly CommitItem[];
  total: number;
  from?: string | null | undefined;
  to?: string | null | undefined;
}) {
  const t = useTranslations('grade.commits');
  const dates = useDateFormat();
  const slots = commitSlots(items, SLOTS, from, to);
  const maxSlot = Math.max(...slots.map((s) => s.size), 1);
  const maxCommit = Math.max(...items.map((c) => c.additions + c.deletions), 1);
  const first = items[0];
  const last = items[items.length - 1];

  return (
    <section aria-labelledby="grade-commits-title" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 id="grade-commits-title" className="label-mono text-text-3">
          {t('title', { n: total })}
        </h4>
        <span className="font-mono text-[0.6875rem] text-text-3">{t('note')}</span>
      </div>
      <div className="border border-border bg-code px-4 pb-2 pt-4">
        <div
          aria-hidden
          className="grid h-20 grid-cols-[repeat(32,minmax(0,1fr))] items-end gap-0.5"
        >
          {slots.map((slot) => (
            <div key={slot.index} className="h-full">
              {slot.commits.length > 0 ? (
                <CellBar
                  orientation="vertical"
                  cells={BAR_CELLS}
                  filled={sizeCells(slot.size, maxSlot, BAR_CELLS)}
                  tone={slot.size > 800 ? 'fail' : 'candidate'}
                />
              ) : (
                <span className="block h-full border-b border-code-foreground/15" />
              )}
            </div>
          ))}
        </div>
        <div className="mt-2 flex justify-between font-mono text-[0.625rem] tabular-nums text-code-foreground/60">
          <span>{from ? dates.dateTime(from) : first ? dates.dateTime(first.authoredAt) : ''}</span>
          <span>{to ? dates.dateTime(to) : last ? dates.dateTime(last.authoredAt) : ''}</span>
        </div>
      </div>
      <ol aria-label={t('list')} className="divide-y divide-border border border-border bg-panel">
        {items.map((commit) => {
          const size = commit.additions + commit.deletions;
          return (
            <li
              key={commit.sha}
              className="grid items-center gap-x-4 gap-y-1 px-4 py-2 sm:grid-cols-[4.5rem_minmax(0,1fr)_7rem_6rem]"
            >
              <span className="font-mono text-xs text-amber-text">{shortSha(commit.sha)}</span>
              <span className="min-w-0 truncate text-sm" title={commit.subject}>
                {truncate(commit.subject, 72)}
              </span>
              <span className="flex items-center gap-2">
                <CellBar
                  cells={8}
                  filled={sizeCells(size, maxCommit, 8)}
                  tone={size > 800 ? 'fail' : 'candidate'}
                />
                <span className="sr-only">{t('size', { n: size })}</span>
              </span>
              <span className={cn('font-mono text-xs tabular-nums sm:text-right')}>
                <span className="text-pass">+{commit.additions}</span>{' '}
                <span className="text-fail">−{commit.deletions}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
