'use client';

import { useFormatter, useTranslations } from 'next-intl';
import type { BehavioralRoundDetail, Evidence } from '@hiremind/shared';
import { cn, formatClock, MonoLabel, ScoreReadout, SegmentedMeter, StatusChip } from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import {
  competencyAverage,
  competencyMeter,
  displayScore,
  recommendationTone,
  scoreTone,
  starParts,
  technicalSignalTone,
} from '@/lib/behavioral/detail';
import { seekSecondsForSegment } from '@/lib/behavioral/transcript-sync';

type Evaluation = NonNullable<BehavioralRoundDetail['evaluation']>;

/** Puntaje, competencias con evidencia citada y fortalezas/riesgos. */
export function EvaluationSummary({
  detail,
  evaluation,
  onSeek,
}: {
  detail: BehavioralRoundDetail;
  evaluation: Evaluation;
  onSeek: (seconds: number) => void;
}) {
  const t = useTranslations('interviewDetail.evaluation');
  const dates = useDateFormat();
  const format = useFormatter();
  const score = displayScore(detail);
  const result = evaluation.result;
  const average = competencyAverage(detail.evaluation);

  return (
    <div className="space-y-6">
      <div className="space-y-4 border border-border bg-panel p-5">
        <ScoreReadout
          score={score}
          label={t('score')}
          emptyText={t('noScore')}
          tone={scoreTone(score)}
        />
        <div className="flex flex-wrap items-center gap-3">
          <StatusChip
            tone={recommendationTone(result.recommendation)}
            label={t(`recommendation.${result.recommendation}`)}
          />
          {average ? (
            <p className="font-mono text-xs tabular-nums text-text-3">
              {t('average', {
                average: format.number(average.average, { maximumFractionDigits: 1 }),
                scored: average.scored,
                total: average.total,
              })}
            </p>
          ) : null}
        </div>
        <p className="text-pretty text-sm leading-relaxed text-text-2">{result.summary}</p>
      </div>

      <section aria-labelledby="competencies-title" className="space-y-3">
        <h3 id="competencies-title" className="label-mono text-text-3">
          {t('competencies')}
        </h3>
        <ul className="divide-y divide-border border border-border bg-panel">
          {result.competencies.map((c) => {
            const meter = competencyMeter(c.score);
            return (
              <li key={c.key} className="space-y-3 px-4 py-4">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="font-medium">{t(`competency.${c.key}`)}</p>
                  <span
                    className={cn(
                      'font-mono text-sm tabular-nums',
                      c.score === null ? 'text-text-3' : 'text-foreground',
                    )}
                  >
                    {c.score === null ? t('noEvidence') : `${c.score} / 5`}
                  </span>
                </div>
                <SegmentedMeter
                  label={t('competencyMeter', { name: t(`competency.${c.key}`) })}
                  value={meter ?? 0}
                  segments={5}
                  tone={meter === null ? 'muted' : 'amber'}
                />
                <p className="text-sm text-text-2">{c.rationale}</p>
                <EvidenceChips evidence={c.evidence} detail={detail} onSeek={onSeek} />
              </li>
            );
          })}
        </ul>
      </section>

      {result.strengths.length > 0 || result.concerns.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Bullets title={t('strengths')} items={result.strengths} tone="pass" empty={t('none')} />
          <Bullets title={t('concerns')} items={result.concerns} tone="fail" empty={t('none')} />
        </div>
      ) : null}

      <p className="font-mono text-[0.6875rem] leading-relaxed text-text-3">
        {t('meta', {
          model: evaluation.model,
          prompt: evaluation.promptRef,
          discarded: evaluation.discardedEvidence,
          at: dates.dateTime(evaluation.createdAt),
        })}
      </p>
    </div>
  );
}

/** Historias STAR: pregunta, las cuatro partes y su completitud. */
export function StarStories({
  detail,
  evaluation,
  onSeek,
}: {
  detail: BehavioralRoundDetail;
  evaluation: Evaluation;
  onSeek: (seconds: number) => void;
}) {
  const t = useTranslations('interviewDetail.evaluation');
  const stories = evaluation.result.stories;
  return (
    <section aria-labelledby="stories-title" className="space-y-3">
      <h3 id="stories-title" className="label-mono text-text-3">
        {t('stories', { n: stories.length })}
      </h3>
      {stories.length === 0 ? (
        <p className="border border-border bg-panel px-4 py-6 text-sm text-text-3">
          {t('noStories')}
        </p>
      ) : (
        <ol className="space-y-4">
          {stories.map((story, i) => (
            <li key={i} className="border border-border bg-panel">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
                <p className="min-w-0 flex-1 font-medium">
                  <span className="mr-2 font-mono text-xs text-amber-text">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  {story.question}
                </p>
                <div className="w-40 space-y-1">
                  <p className="text-right font-mono text-xs text-text-3">
                    {t('completeness', { pct: Math.round(story.completeness * 100) })}
                  </p>
                  <SegmentedMeter
                    label={t('completenessLabel')}
                    value={story.completeness}
                    segments={10}
                    tone={
                      story.completeness >= 0.75
                        ? 'pass'
                        : story.completeness >= 0.5
                          ? 'amber'
                          : 'fail'
                    }
                  />
                </div>
              </div>
              <dl className="grid grid-cols-1 gap-px bg-border sm:grid-cols-4">
                {starParts(story).map((part) => (
                  <div key={part.key} className="space-y-1 bg-panel px-4 py-3">
                    <dt className="flex items-center gap-2">
                      <span
                        aria-hidden
                        className={cn(
                          'flex size-5 items-center justify-center border font-mono text-[0.625rem]',
                          part.present
                            ? 'border-amber text-amber-text'
                            : 'border-border text-text-3',
                        )}
                      >
                        {t(`star.${part.key}.letter`)}
                      </span>
                      <span className="label-mono text-text-3">{t(`star.${part.key}.name`)}</span>
                    </dt>
                    <dd
                      className={cn('text-sm', part.present ? 'text-text-2' : 'italic text-text-3')}
                    >
                      {part.present ? part.text : t('missingPart')}
                    </dd>
                  </div>
                ))}
              </dl>
              {story.evidence.length > 0 ? (
                <div className="border-t border-border px-4 py-3">
                  <EvidenceChips evidence={story.evidence} detail={detail} onSeek={onSeek} />
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/**
 * Señal técnica de las preguntas cortas del final de la ronda. Bloque aparte: no entra en el
 * puntaje conductual. Las evaluaciones viejas no la traen y entonces no se muestra nada.
 */
export function TechnicalSignalBlock({ evaluation }: { evaluation: Evaluation }) {
  const t = useTranslations('interviewDetail.technical');
  const technical = evaluation.result.technical;
  if (technical === undefined) return null;
  return (
    <section aria-labelledby="technical-title" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 id="technical-title" className="label-mono text-text-3">
          {t('title')}
        </h3>
        <span className="font-mono text-xs text-text-3">{t('asked', { n: technical.asked })}</span>
      </div>
      <div className="border border-border bg-panel">
        <div className="space-y-3 border-b border-border px-4 py-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="sr-only">{t('signalLabel')}</span>
            <StatusChip
              tone={technicalSignalTone(technical.signal)}
              label={t(`signal.${technical.signal}`)}
            />
            <p className="text-xs text-text-3">{t('lede')}</p>
          </div>
          <p className="text-pretty text-sm leading-relaxed text-text-2">{technical.summary}</p>
        </div>
        {technical.items.length === 0 ? (
          <p className="px-4 py-4 text-sm text-text-3">{t('noItems')}</p>
        ) : (
          <ol className="divide-y divide-border">
            {technical.items.map((item, i) => (
              <li key={i} className="space-y-2 px-4 py-4">
                <p className="font-medium">
                  <span className="mr-2 font-mono text-xs text-amber-text">
                    T{String(i + 1).padStart(2, '0')}
                  </span>
                  {item.question}
                </p>
                <blockquote className="border-l-2 border-candidate bg-inset px-3 py-2 text-xs text-text-2">
                  <span className="sr-only">{t('quote')}: </span>“{item.evidenceQuote}”
                </blockquote>
                <p className="text-sm text-text-2">{item.assessment}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

function EvidenceChips({
  evidence,
  detail,
  onSeek,
}: {
  evidence: readonly Evidence[];
  detail: BehavioralRoundDetail;
  onSeek: (seconds: number) => void;
}) {
  const t = useTranslations('interviewDetail.evaluation');
  if (evidence.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label={t('evidence')}>
      {evidence.map((e, i) => {
        const seconds = seekSecondsForSegment(detail.transcript, e.segmentIndex);
        return (
          <li key={i} className="max-w-full">
            <button
              type="button"
              disabled={seconds === null}
              onClick={() => {
                if (seconds !== null) onSeek(seconds);
              }}
              className="group flex max-w-full items-baseline gap-2 border border-candidate/40 bg-inset px-2 py-1 text-left text-xs transition-colors hover:border-candidate disabled:cursor-default disabled:opacity-70"
            >
              <span className="shrink-0 font-mono text-candidate">
                {seconds === null ? '--:--' : formatClock(seconds)}
              </span>
              <span className="line-clamp-2 text-text-2">“{e.quote}”</span>
              <span className="sr-only">{t('evidenceSeek')}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Bullets({
  title,
  items,
  tone,
  empty,
}: {
  title: string;
  items: readonly string[];
  tone: 'pass' | 'fail';
  empty: string;
}) {
  return (
    <div className="space-y-2 border border-border bg-panel p-4">
      <MonoLabel className={tone === 'pass' ? 'text-pass' : 'text-fail'}>{title}</MonoLabel>
      {items.length === 0 ? (
        <p className="text-sm text-text-3">{empty}</p>
      ) : (
        <ul className="space-y-2 text-sm text-text-2">
          {items.map((item, i) => (
            <li key={i} className="flex gap-2">
              <span aria-hidden className={tone === 'pass' ? 'text-pass' : 'text-fail'}>
                {tone === 'pass' ? '+' : '−'}
              </span>
              {item}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
