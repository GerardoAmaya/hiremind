'use client';

import { useTranslations } from 'next-intl';
import type { CandidateHrCase, HrDeliverableDraft } from '@hiremind/shared';
import { MonoLabel, Tag } from '@hiremind/ui';

/** Entregable de RR. HH. en solo lectura (tras entregar). */
export function HrSummary({
  draft,
  profiles,
}: {
  draft: HrDeliverableDraft;
  profiles?: CandidateHrCase['candidateProfiles'] | undefined;
}) {
  const t = useTranslations('deliverable.hr.editor');
  const profile = draft.jobProfile ?? {};
  const lists = [
    ['responsibilities', profile.responsibilities ?? []],
    ['requirements', profile.requirements ?? []],
    ['niceToHave', profile.niceToHave ?? []],
  ] as const;
  const tone = { ADVANCE: 'pass', HOLD: 'amber', REJECT: 'fail' } as const;
  return (
    <div className="space-y-8">
      <section aria-labelledby="hr-sum-profile" className="space-y-3">
        <h2 id="hr-sum-profile" className="label-mono text-text-3">
          {t('jobProfile')}
        </h2>
        <p className="whitespace-pre-wrap border-l-2 border-amber pl-4 text-text-2">
          {profile.mission ?? ''}
        </p>
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {lists.map(([key, items]) => (
            <div key={key} className="space-y-1">
              <dt>
                <MonoLabel>{t(`fields.${key}`)}</MonoLabel>
              </dt>
              <dd>
                <ul className="list-inside list-disc space-y-1 text-sm text-text-2">
                  {items.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="hr-sum-scorecard" className="space-y-3">
        <h2 id="hr-sum-scorecard" className="label-mono text-text-3">
          {t('scorecard')}
        </h2>
        <ol className="divide-y divide-border border border-border bg-panel">
          {(draft.scorecard ?? []).map((row, index) => (
            <li key={index} className="space-y-2 px-5 py-4">
              <p className="flex items-baseline justify-between gap-3">
                <span className="font-condensed text-xl font-medium">{row.competency}</span>
                <span className="font-mono tabular-nums text-amber-text">{row.weight ?? 0}%</span>
              </p>
              <ul className="list-inside list-disc text-sm text-text-2">
                {(row.observableIndicators ?? []).map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
              <ul className="space-y-1 text-sm italic text-text-3">
                {(row.questions ?? []).map((item, i) => (
                  <li key={i}>“{item}”</li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="hr-sum-assessment" className="space-y-3">
        <h2 id="hr-sum-assessment" className="label-mono text-text-3">
          {t('assessment')}
        </h2>
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {(draft.candidateAssessment ?? []).map((row, index) => (
            <li key={index} className="space-y-2 border border-border bg-panel p-4">
              <p className="flex items-center justify-between gap-2">
                <span className="font-medium">
                  {profiles?.find((p) => p.ref === row.profileRef)?.name ?? row.profileRef}
                </span>
                {row.recommendation ? (
                  <Tag tone={tone[row.recommendation]}>
                    {t(`recommendations.${row.recommendation}`)}
                  </Tag>
                ) : null}
              </p>
              <p className="whitespace-pre-wrap text-sm text-text-2">{row.rationale ?? ''}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="hr-sum-plan" className="space-y-3">
        <h2 id="hr-sum-plan" className="label-mono text-text-3">
          {t('actionPlan')}
        </h2>
        <ol className="space-y-2">
          {(draft.actionPlan ?? []).map((row, index) => (
            <li key={index} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-2 text-sm">
              <span className="font-mono text-xs leading-6 text-candidate">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span>
                <span className="block text-foreground">{row.action}</span>
                <span className="block text-text-3">{row.rationale}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
