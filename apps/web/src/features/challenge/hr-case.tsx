'use client';

import { useTranslations } from 'next-intl';
import type { GeneratedHrCase } from '@hiremind/shared';
import { cn, HudFrame, MonoLabel, RestrictedPanel, Tag } from '@hiremind/ui';
import { MetricsTable, ProductRubric, StakeholderCard } from './product-case';

/** Lo común entre el reclutador y el candidato (sin rúbrica detallada, insights ni trampas). */
export type HrCaseContent = Pick<
  GeneratedHrCase,
  | 'businessContext'
  | 'stakeholder'
  | 'managerRequest'
  | 'roleToFill'
  | 'candidateProfiles'
  | 'metrics'
  | 'constraints'
  | 'task'
>;

/**
 * Caso de RR. HH.: contexto, la solicitud del gerente tal cual (puede traer sesgos), el puesto, los
 * tres perfiles lado a lado, métricas, restricciones y la tarea. `dense` apila los perfiles para la
 * columna estrecha del editor del candidato.
 */
export function HrCaseBrief({
  content,
  idPrefix = 'hr',
  headingLevel = 2,
  dense = false,
}: {
  content: HrCaseContent;
  idPrefix?: string;
  headingLevel?: 2 | 3;
  dense?: boolean;
}) {
  const t = useTranslations('hrCase');
  const tp = useTranslations('productCase');
  const H = headingLevel === 2 ? 'h2' : 'h3';
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <div className={dense ? 'space-y-8' : 'space-y-10'}>
      <section aria-labelledby={id('context')} className="space-y-3">
        <H id={id('context')} className="label-mono text-text-3">
          {tp('context')}
        </H>
        <p className="max-w-prose whitespace-pre-wrap border-l-2 border-amber pl-4 leading-7 text-text-2">
          {content.businessContext}
        </p>
      </section>

      <div className={cn('grid gap-6', !dense && 'lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]')}>
        <section aria-labelledby={id('stakeholder')} className="space-y-3">
          <H id={id('stakeholder')} className="label-mono text-text-3">
            {t('manager')}
          </H>
          <StakeholderCard stakeholder={content.stakeholder} />
        </section>
        <section aria-labelledby={id('request')} className="space-y-3">
          <H id={id('request')} className="label-mono text-text-3">
            {t('managerRequest')}
          </H>
          {/* Memo tal cual lo escribió el gerente: se lee con ojo crítico. */}
          <figure className="space-y-3 border border-border bg-inset p-5 text-inset-foreground">
            <figcaption className="flex flex-wrap items-baseline justify-between gap-2 border-b border-dashed border-border pb-2 font-mono text-xs text-text-3">
              <span>
                {t('from')}: {content.stakeholder.name}
              </span>
              <span>
                {t('re')}: {content.roleToFill.title}
              </span>
            </figcaption>
            <blockquote className="whitespace-pre-wrap font-mono text-sm leading-6">
              {content.managerRequest}
            </blockquote>
          </figure>
          <p className="text-xs text-text-3">{t('requestNote')}</p>
        </section>
      </div>

      <section aria-labelledby={id('role')} className="space-y-3">
        <H id={id('role')} className="label-mono text-text-3">
          {t('role')}
        </H>
        <dl className="grid grid-cols-1 gap-px border border-border bg-border sm:grid-cols-3">
          {(
            [
              ['title', content.roleToFill.title],
              ['team', content.roleToFill.team],
              ['reportsTo', content.roleToFill.reportsTo],
            ] as const
          ).map(([key, value]) => (
            <div key={key} className="space-y-1 bg-panel px-4 py-3">
              <dt className="label-mono text-text-3">{t(`roleFields.${key}`)}</dt>
              <dd className="font-condensed text-lg font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby={id('profiles')} className="space-y-3">
        <H id={id('profiles')} className="label-mono text-text-3">
          {t('profiles')}{' '}
          <span className="text-amber-text">{content.candidateProfiles.length}</span>
        </H>
        <ul className={cn('grid gap-4', !dense && 'lg:grid-cols-3')}>
          {content.candidateProfiles.map((profile) => (
            <li key={profile.ref}>
              <HudFrame className="flex h-full flex-col gap-4 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-condensed text-xl font-medium leading-tight">
                      {profile.name}
                    </p>
                    <p className="text-sm text-text-2">{profile.headline}</p>
                  </div>
                  <Tag tone="candidate">{profile.ref}</Tag>
                </div>
                <p className="text-sm leading-6 text-text-2">{profile.summary}</p>
                <div className="grid gap-3 border-t border-border pt-3">
                  <div className="space-y-1.5">
                    <MonoLabel className="block text-pass">{t('strengths')}</MonoLabel>
                    <ul className="space-y-1">
                      {profile.strengths.map((item, i) => (
                        <li key={i} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-1 text-sm">
                          <span aria-hidden className="font-mono text-pass">
                            +
                          </span>
                          <span className="text-text-2">{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="space-y-1.5">
                    <MonoLabel className="block text-amber-text">{t('concerns')}</MonoLabel>
                    <ul className="space-y-1">
                      {profile.concerns.map((item, i) => (
                        <li key={i} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-1 text-sm">
                          <span aria-hidden className="font-mono text-amber-text">
                            −
                          </span>
                          <span className="text-text-2">{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </HudFrame>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby={id('metrics')} className="space-y-3">
        <H id={id('metrics')} className="label-mono text-text-3">
          {tp('metrics')}
        </H>
        <MetricsTable metrics={content.metrics} />
      </section>

      <section aria-labelledby={id('constraints')} className="space-y-3">
        <H id={id('constraints')} className="label-mono text-text-3">
          {tp('constraints')}
        </H>
        <ul className="space-y-2">
          {content.constraints.map((constraint, index) => (
            <li key={index} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-2 text-sm">
              <span aria-hidden className="font-mono text-amber-text">
                !
              </span>
              <span className="text-text-2">{constraint}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby={id('task')} className="space-y-3">
        <H id={id('task')} className="label-mono text-amber-text">
          {tp('task')}
        </H>
        <HudFrame className="p-5">
          <p className="whitespace-pre-wrap leading-7 text-foreground">{content.task}</p>
        </HudFrame>
      </section>
    </div>
  );
}

/** Vista del reclutador: el caso, la rúbrica y los insights ocultos, y las trampas sembradas. */
export function HrCaseReview({ hr }: { hr: GeneratedHrCase }) {
  const t = useTranslations('hrCase');
  const tp = useTranslations('productCase');
  return (
    <>
      <HrCaseBrief content={hr} idPrefix="review-hr" headingLevel={3} />
      <ProductRubric rubric={hr.rubric} expectedInsights={hr.expectedInsights} />
      <RestrictedPanel id="hr-traps" title={t('traps')} badge={tp('hidden')} note={t('trapsNote')}>
        <ul className="divide-y divide-border">
          {hr.traps.map((trap, index) => (
            <li
              key={index}
              className="grid grid-cols-1 gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[10rem_minmax(0,1fr)]"
            >
              <Tag tone={trap.kind === 'BIAS' ? 'amber' : 'fail'} className="self-start">
                {t(`trapKinds.${trap.kind}`)}
              </Tag>
              <div className="space-y-1">
                <p className="text-sm text-text-2">{trap.description}</p>
                <p className="font-mono text-xs text-text-3">
                  {t('where', { where: trap.whereInCase })}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </RestrictedPanel>
    </>
  );
}
