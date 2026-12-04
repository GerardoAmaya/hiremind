'use client';

import { useTranslations } from 'next-intl';
import type { GeneratedProductCase } from '@hiremind/shared';
import { cn, HudFrame, MonoLabel, RestrictedPanel, SegmentedMeter, Tag } from '@hiremind/ui';

/** Lo común entre la vista del reclutador y la del candidato (sin rúbrica detallada ni insights). */
export type ProductCaseContent = Pick<
  GeneratedProductCase,
  | 'businessContext'
  | 'stakeholder'
  | 'customerNotes'
  | 'metrics'
  | 'messyBacklog'
  | 'constraints'
  | 'task'
>;

/**
 * Caso de negocio de un reto PRODUCT: contexto, stakeholder, voces de clientes, métricas, backlog
 * desordenado (ids B-n en mono), restricciones y la tarea. Lo usan el reclutador (revisión) y el
 * candidato (columna izquierda del editor). `idPrefix` evita ids repetidos si hay dos en la página.
 */
export function ProductCase({
  content,
  idPrefix = 'case',
  headingLevel = 2,
  dense = false,
}: {
  content: ProductCaseContent;
  idPrefix?: string;
  headingLevel?: 2 | 3;
  /** Columna estrecha (editor del candidato): una sola columna y menos aire. */
  dense?: boolean;
}) {
  const t = useTranslations('productCase');
  const H = headingLevel === 2 ? 'h2' : 'h3';
  const id = (name: string) => `${idPrefix}-${name}`;
  const { stakeholder } = content;
  return (
    <div className={dense ? 'space-y-8' : 'space-y-10'}>
      <section aria-labelledby={id('context')} className="space-y-3">
        <H id={id('context')} className="label-mono text-text-3">
          {t('context')}
        </H>
        <p className="max-w-prose whitespace-pre-wrap border-l-2 border-amber pl-4 leading-7 text-text-2">
          {content.businessContext}
        </p>
      </section>

      <div className={cn('grid gap-6', !dense && 'lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]')}>
        <section aria-labelledby={id('stakeholder')} className="space-y-3">
          <H id={id('stakeholder')} className="label-mono text-text-3">
            {t('stakeholder')}
          </H>
          <StakeholderCard stakeholder={stakeholder} />
        </section>

        <section aria-labelledby={id('notes')} className="space-y-3">
          <H id={id('notes')} className="label-mono text-text-3">
            {t('notes')}
          </H>
          <ul className="space-y-3">
            {content.customerNotes.map((note, index) => (
              <li key={index}>
                <figure className="relative border-l border-border pl-5">
                  <span aria-hidden className="absolute -left-px top-0 h-5 w-0.5 bg-amber" />
                  <blockquote className="text-sm leading-6 text-foreground">
                    <span aria-hidden className="mr-1 font-condensed text-lg text-amber-text">
                      “
                    </span>
                    {note.quote}
                  </blockquote>
                  <figcaption className="mt-1 font-mono text-xs text-text-3">
                    — {note.who}
                  </figcaption>
                </figure>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section aria-labelledby={id('metrics')} className="space-y-3">
        <H id={id('metrics')} className="label-mono text-text-3">
          {t('metrics')}
        </H>
        <MetricsTable metrics={content.metrics} />
      </section>

      <section aria-labelledby={id('backlog')} className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <H id={id('backlog')} className="label-mono text-text-3">
            {t('backlog')} <span className="text-amber-text">{content.messyBacklog.length}</span>
          </H>
          <p className="text-xs text-text-3">{t('backlogHint')}</p>
        </div>
        <ol className="divide-y divide-border border border-border bg-panel">
          {content.messyBacklog.map((item) => (
            <li
              key={item.id}
              className="grid grid-cols-[3rem_minmax(0,1fr)] gap-x-3 gap-y-1 px-4 py-2.5"
            >
              <span className="font-mono text-xs leading-6 text-amber-text">{item.id}</span>
              <div className="min-w-0 space-y-1">
                <p className="text-sm leading-6 text-text-2">{item.text}</p>
                <Tag className="h-5 text-[0.625rem]">{item.source}</Tag>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby={id('constraints')} className="space-y-3">
        <H id={id('constraints')} className="label-mono text-text-3">
          {t('constraints')}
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
          {t('task')}
        </H>
        <HudFrame className="p-5">
          <p className="whitespace-pre-wrap leading-7 text-foreground">{content.task}</p>
        </HudFrame>
      </section>
    </div>
  );
}

/** Lo que el candidato sabe de la rúbrica: títulos y pesos, sin descriptores. */
export function RubricWeights({
  rubric,
  idPrefix = 'case',
}: {
  rubric: readonly { key: string; title: string; weight: number }[];
  idPrefix?: string;
}) {
  const t = useTranslations('productCase');
  return (
    <section aria-labelledby={`${idPrefix}-rubric`} className="space-y-3">
      <h2 id={`${idPrefix}-rubric`} className="label-mono text-text-3">
        {t('rubricWeights')}
      </h2>
      <ul className="space-y-2.5 border border-border bg-panel p-4">
        {rubric.map((criterion) => (
          <li key={criterion.key} className="space-y-1.5">
            <p className="flex items-baseline justify-between gap-3 text-sm">
              <span>
                <span className="mr-2 font-mono text-xs text-text-3">{criterion.key}</span>
                {criterion.title}
              </span>
              <span className="font-mono tabular-nums text-amber-text">{criterion.weight}%</span>
            </p>
            <SegmentedMeter
              value={criterion.weight / 100}
              label={t('weightLabel', { title: criterion.title, n: criterion.weight })}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Rúbrica completa y puntos clave esperados: solo el reclutador, nunca el candidato. */
export function ProductRubric({
  rubric,
  expectedInsights,
}: {
  rubric: GeneratedProductCase['rubric'];
  expectedInsights: GeneratedProductCase['expectedInsights'];
}) {
  const t = useTranslations('productCase');
  return (
    <div className="space-y-6">
      <RestrictedPanel
        id="product-rubric"
        title={t('rubric')}
        badge={t('hidden')}
        note={t('rubricNote')}
      >
        <ol className="space-y-6">
          {rubric.map((criterion) => (
            <li key={criterion.key} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_12rem] sm:items-end">
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-baseline gap-2">
                    <span className="font-mono text-xs text-amber-text">{criterion.key}</span>
                    <span className="font-condensed text-xl font-medium">{criterion.title}</span>
                  </p>
                  <p className="text-sm text-text-2">{criterion.description}</p>
                </div>
                <div className="space-y-1.5">
                  <p className="text-right font-mono text-2xl tabular-nums text-amber-text">
                    {criterion.weight}
                    <span className="text-sm text-text-3">%</span>
                  </p>
                  <SegmentedMeter
                    value={criterion.weight / 100}
                    label={t('weightLabel', { title: criterion.title, n: criterion.weight })}
                  />
                </div>
              </div>
              <dl className="grid grid-cols-1 gap-px border border-border bg-border sm:grid-cols-4">
                {criterion.levels.map((level, index) => (
                  <div key={index} className="space-y-1 bg-panel px-3 py-2.5">
                    <dt className="label-mono flex items-center gap-1.5 text-text-3">
                      <span aria-hidden className="flex gap-px">
                        {[0, 1, 2, 3].map((bar) => (
                          <span
                            key={bar}
                            className={cn('h-2 w-1', bar <= index ? 'bg-amber' : 'bg-border')}
                          />
                        ))}
                      </span>
                      {t('level', { n: index + 1 })}
                    </dt>
                    <dd className="text-xs leading-5 text-text-2">{level}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ol>
      </RestrictedPanel>

      <RestrictedPanel
        id="product-insights"
        title={t('insights')}
        badge={t('hidden')}
        note={t('insightsNote')}
      >
        <ol className="space-y-2">
          {expectedInsights.map((insight, index) => (
            <li key={index} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-2 text-sm">
              <span className="font-mono text-xs leading-6 text-amber-text">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span className="leading-6 text-text-2">{insight}</span>
            </li>
          ))}
        </ol>
      </RestrictedPanel>
    </div>
  );
}

/** Tarjeta del stakeholder (lo interpreta el avatar en la defensa por voz). */
export function StakeholderCard({
  stakeholder,
}: {
  stakeholder: GeneratedProductCase['stakeholder'];
}) {
  const t = useTranslations('productCase');
  return (
    <HudFrame className="space-y-4 p-5">
      <div className="flex items-center gap-4">
        <span
          aria-hidden
          className="flex size-12 shrink-0 items-center justify-center border border-amber font-condensed text-2xl text-amber-text"
        >
          {stakeholder.name.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0">
          <p className="font-condensed text-xl font-medium leading-tight">{stakeholder.name}</p>
          <p className="font-mono text-xs uppercase tracking-[0.12em] text-text-3">
            {stakeholder.role}
          </p>
        </div>
      </div>
      <div className="space-y-2">
        <MonoLabel className="block">{t('goals')}</MonoLabel>
        <ul className="space-y-1.5">
          {stakeholder.goals.map((goal, index) => (
            <li key={index} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-2 text-sm">
              <span aria-hidden className="font-mono text-amber-text">
                ▸
              </span>
              <span className="text-text-2">{goal}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-1 border-t border-border pt-3">
        <MonoLabel className="block">{t('personality')}</MonoLabel>
        <p className="text-sm italic text-text-2">{stakeholder.personality}</p>
      </div>
    </HudFrame>
  );
}

/** Métricas del caso: nombre, valor en mono alineado a la derecha y nota. */
export function MetricsTable({
  metrics,
}: {
  metrics: readonly { name: string; value: string; note?: string | undefined }[];
}) {
  const t = useTranslations('productCase');
  return (
    // Con scroll propio: enfocable para recorrerla con el teclado (WCAG 2.1.1).
    <div
      role="region"
      aria-label={t('metrics')}
      tabIndex={0}
      className="overflow-x-auto border border-border bg-panel"
    >
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="label-mono px-4 py-2.5 font-normal text-text-3">
              {t('metricCols.name')}
            </th>
            <th scope="col" className="label-mono px-4 py-2.5 text-right font-normal text-text-3">
              {t('metricCols.value')}
            </th>
            <th scope="col" className="label-mono px-4 py-2.5 font-normal text-text-3">
              {t('metricCols.note')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {metrics.map((metric, index) => (
            <tr key={index} className="align-top">
              <th scope="row" className="px-4 py-2.5 font-normal text-text-2">
                {metric.name}
              </th>
              <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-base tabular-nums text-foreground">
                {metric.value}
              </td>
              <td className="px-4 py-2.5 text-xs text-text-3">{metric.note ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
