'use client';

import { useTranslations } from 'next-intl';
import type { ProductDeliverableDraft } from '@hiremind/shared';
import { GherkinSteps, MonoLabel, Tag } from '@hiremind/ui';

/** Entregable en solo lectura (tras entregar): las historias en orden de prioridad y el plan. */
export function DeliverableSummary({ draft }: { draft: ProductDeliverableDraft }) {
  const t = useTranslations('deliverable.editor');
  const tg = useTranslations('challenge.gherkin');
  const keywords = { given: tg('given'), when: tg('when'), then: tg('then') };
  const stories = draft.stories ?? [];
  const lists = [
    ['outOfScope', draft.outOfScope ?? []],
    ['risks', draft.risks ?? []],
    ['questionsForStakeholder', draft.questionsForStakeholder ?? []],
  ] as const;
  return (
    <div className="space-y-8">
      <section aria-labelledby="summary-stories" className="space-y-3">
        <h2 id="summary-stories" className="label-mono text-text-3">
          {t('stories')} <span className="text-amber-text">{stories.length}</span>
        </h2>
        <ol className="divide-y divide-border border border-border bg-panel">
          {stories.map((story, index) => (
            <li key={index} className="space-y-3 px-5 py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="flex items-baseline gap-3">
                  <span className="font-mono text-lg tabular-nums text-amber-text">
                    P{index + 1}
                  </span>
                  <span className="font-condensed text-xl font-medium">{story.title}</span>
                </p>
                {story.estimate ? <Tag>{story.estimate}</Tag> : null}
              </div>
              <p className="text-sm italic text-text-2">{story.narrative}</p>
              <ul className="space-y-3">
                {story.criteria.map((criterion, ci) => (
                  <li key={ci}>
                    <GherkinSteps
                      criterionKey={`AC-${ci + 1}`}
                      given={criterion.given}
                      when={criterion.when}
                      then={criterion.then}
                      keywords={keywords}
                    />
                  </li>
                ))}
              </ul>
              {story.backlogRefs.length > 0 ? (
                <p className="flex flex-wrap gap-1.5">
                  {story.backlogRefs.map((ref) => (
                    <Tag key={ref} tone="candidate">
                      {ref}
                    </Tag>
                  ))}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      </section>
      <dl className="space-y-5">
        <div className="space-y-1">
          <dt>
            <MonoLabel>{t('mvp')}</MonoLabel>
          </dt>
          <dd className="whitespace-pre-wrap text-text-2">{draft.mvp ?? ''}</dd>
        </div>
        <div className="space-y-1">
          <dt>
            <MonoLabel>{t('rationale')}</MonoLabel>
          </dt>
          <dd className="whitespace-pre-wrap text-text-2">{draft.prioritizationRationale ?? ''}</dd>
        </div>
        {lists.map(([key, items]) =>
          items.length > 0 ? (
            <div key={key} className="space-y-1">
              <dt>
                <MonoLabel>{t(key)}</MonoLabel>
              </dt>
              <dd>
                <ul className="list-inside list-disc space-y-1 text-sm text-text-2">
                  {items.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </dd>
            </div>
          ) : null,
        )}
      </dl>
    </div>
  );
}
