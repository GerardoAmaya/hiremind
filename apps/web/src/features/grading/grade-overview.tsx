'use client';

import { useTranslations } from 'next-intl';
import type { GradeView } from '@hiremind/shared';
import {
  cn,
  HudFrame,
  ScoreReadout,
  SegmentedMeter,
  Tag,
  WeightDistribution,
  type DistributionTone,
} from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { gradeTone, partLedger } from '@/lib/grading/grading';

const TONES: readonly DistributionTone[] = ['amber', 'candidate', 'text', 'muted'];

/**
 * Resumen: puntaje 0-100 en el visor HUD y, al lado, el "libro" de partes con su peso, su puntaje,
 * el peso efectivo (renormalizado si faltó alguna) y cuántos puntos aporta al total.
 */
export function GradeOverview({ grade }: { grade: GradeView }) {
  const t = useTranslations('grade.overview');
  const tp = useTranslations('grade.parts');
  const dates = useDateFormat();
  const ledger = partLedger(grade.parts);
  const renormalized = ledger.some((row) => row.score === null && row.weight > 0);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-px border border-border bg-border lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
        <HudFrame className="space-y-4 border-0 p-5">
          <ScoreReadout
            score={grade.score}
            label={t('score')}
            emptyText={t('noScore')}
            tone={gradeTone(grade.score)}
          />
          <div className="flex flex-wrap gap-2">
            <Tag tone={grade.partial ? 'amber' : 'neutral'}>
              {grade.partial ? t('partial') : t('complete')}
            </Tag>
            <Tag>{t('attempt', { n: grade.attempt })}</Tag>
          </div>
          {grade.finishedAt ? (
            <p className="font-mono text-[0.6875rem] text-text-3">
              {t('finished', { at: dates.dateTime(grade.finishedAt) })}
            </p>
          ) : null}
        </HudFrame>

        <div className="space-y-4 bg-panel p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="label-mono text-text-3">{t('ledger')}</h3>
            <span className="font-mono text-[0.6875rem] text-text-3">{t('formula')}</span>
          </div>
          <WeightDistribution
            label={t('weightsLabel', {
              list: ledger.map((r) => `${tp(r.key)} ${r.weight}%`).join(', '),
            })}
            parts={ledger.map((r, i) => ({
              key: r.key,
              label: tp(r.key),
              value: r.weight,
              tone: TONES[i % TONES.length] ?? 'muted',
            }))}
          />
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">{t('ledger')}</caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="label-mono pb-2 font-normal text-text-3">
                  {t('part')}
                </th>
                <th scope="col" className="label-mono pb-2 text-right font-normal text-text-3">
                  {t('weight')}
                </th>
                <th
                  scope="col"
                  className="label-mono hidden pb-2 pl-4 font-normal text-text-3 sm:table-cell"
                >
                  <span className="sr-only">{t('meter')}</span>
                </th>
                <th scope="col" className="label-mono pb-2 text-right font-normal text-text-3">
                  {t('partScore')}
                </th>
                <th scope="col" className="label-mono pb-2 text-right font-normal text-text-3">
                  {t('contribution')}
                </th>
              </tr>
            </thead>
            <tbody>
              {ledger.map((row, i) => (
                <tr key={row.key} className="border-b border-border last:border-b-0">
                  <th scope="row" className="py-2.5 pr-3 text-left font-normal">
                    <span className="flex flex-wrap items-center gap-2">
                      <span
                        aria-hidden
                        className={cn(
                          'size-2',
                          ['bg-amber-mark', 'bg-candidate', 'bg-foreground/80', 'bg-text-3'][i % 4],
                        )}
                      />
                      {tp(row.key)}
                      {row.status !== 'ok' ? (
                        <Tag tone={row.status === 'failed' ? 'fail' : 'neutral'}>
                          {t(`status.${row.status}`)}
                        </Tag>
                      ) : null}
                    </span>
                  </th>
                  <td className="py-2.5 text-right font-mono tabular-nums text-text-2">
                    {row.weight}%
                    {renormalized && row.score !== null ? (
                      <span className="block text-[0.6875rem] text-text-3">
                        {t('effective', { pct: row.effectiveWeight })}
                      </span>
                    ) : null}
                  </td>
                  <td className="hidden w-[30%] py-2.5 pl-4 sm:table-cell">
                    <SegmentedMeter
                      label={t('partMeter', { part: tp(row.key) })}
                      value={row.score === null ? 0 : row.score / 100}
                      segments={20}
                      tone={gradeTone(row.score)}
                    />
                  </td>
                  <td className="py-2.5 text-right font-mono tabular-nums">
                    {row.score === null ? '—' : row.score.toFixed(1)}
                  </td>
                  <td className="py-2.5 text-right font-mono tabular-nums text-amber-text">
                    {row.contribution === null ? '—' : `+${row.contribution.toFixed(1)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="font-mono text-[0.6875rem] leading-relaxed text-text-3">
        {t('prompts')}{' '}
        {grade.promptVersions.length === 0 ? t('noPrompts') : grade.promptVersions.join(' · ')}
        {' · '}
        {t('discarded', { n: grade.discardedEvidence })}
      </p>
    </div>
  );
}
