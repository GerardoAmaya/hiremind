'use client';

import { useTranslations } from 'next-intl';
import { Fragment } from 'react';
import type { ContractEndpoint, UserStory } from '@hiremind/shared';
import { cn, DifficultyTag, GherkinSteps, MethodChip } from '@hiremind/ui';
import { difficultyLevel } from '@/lib/challenge/challenge';

/**
 * Lo que ve quien resuelve el reto: contexto de negocio, las 3 HUs con criterios Gherkin y el
 * contrato público. Lo usan el reclutador (revisión) y el candidato (durante el reto).
 */
export function ChallengeBrief({
  businessContext,
  stories,
  contract,
  headingLevel = 2,
}: {
  businessContext: string | null;
  stories: readonly UserStory[];
  contract: readonly ContractEndpoint[];
  /** Nivel de los títulos de sección según dónde se monte. */
  headingLevel?: 2 | 3;
}) {
  const t = useTranslations('challenge');
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <div className="space-y-10">
      {businessContext ? (
        <section aria-labelledby="brief-context" className="space-y-3">
          <H id="brief-context" className="label-mono text-text-3">
            {t('context')}
          </H>
          <p className="max-w-prose whitespace-pre-wrap border-l-2 border-amber pl-4 leading-7 text-text-2">
            {businessContext}
          </p>
        </section>
      ) : null}

      {stories.length > 0 ? (
        <section aria-labelledby="brief-stories" className="space-y-3">
          <H id="brief-stories" className="label-mono text-text-3">
            {t('stories')}
          </H>
          <ol className="divide-y divide-border border border-border bg-panel">
            {stories.map((story) => (
              <StoryBlock key={story.key} story={story} />
            ))}
          </ol>
        </section>
      ) : null}

      {contract.length > 0 ? (
        <section aria-labelledby="brief-contract" className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <H id="brief-contract" className="label-mono text-text-3">
              {t('contract')}
            </H>
            <p className="text-xs text-text-3">{t('contractHint')}</p>
          </div>
          <ContractTable contract={contract} />
        </section>
      ) : null}
    </div>
  );
}

function StoryBlock({ story }: { story: UserStory }) {
  const t = useTranslations('challenge');
  const keywords = {
    given: t('gherkin.given'),
    when: t('gherkin.when'),
    then: t('gherkin.then'),
  };
  return (
    <li className="space-y-4 px-5 py-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="font-mono text-xs text-amber-text">{story.key}</p>
          <p className="font-condensed text-xl font-medium leading-tight">{story.title}</p>
        </div>
        <span className="flex items-center gap-2">
          <span className="font-mono text-xs text-text-3">
            {t('criteriaCount', { n: story.criteria.length })}
          </span>
          <DifficultyTag
            level={difficultyLevel(story.difficulty)}
            label={t(`difficulty.${story.difficulty}`)}
          />
        </span>
      </div>
      <p className="max-w-prose text-sm italic leading-6 text-text-2">{story.narrative}</p>
      <ul className="space-y-4">
        {story.criteria.map((criterion) => (
          <li key={criterion.key}>
            <GherkinSteps
              criterionKey={criterion.key}
              given={criterion.given}
              when={criterion.when}
              then={criterion.then}
              keywords={keywords}
            />
          </li>
        ))}
      </ul>
    </li>
  );
}

/** Resalta los parámetros de ruta ({id} o :id) en ámbar. */
function PathText({ path }: { path: string }) {
  const parts = path.split(/(\{[^}]+\}|:[A-Za-z0-9_]+)/).filter(Boolean);
  return (
    <code className="font-mono text-sm text-foreground">
      {parts.map((part, index) =>
        part.startsWith('{') || part.startsWith(':') ? (
          <span key={index} className="text-amber-text">
            {part}
          </span>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </code>
  );
}

function statusTone(status: number) {
  if (status < 300) return 'border-pass/60 text-pass';
  if (status < 500) return 'border-amber/60 text-amber-text';
  return 'border-fail/60 text-fail';
}

function ContractTable({ contract }: { contract: readonly ContractEndpoint[] }) {
  const t = useTranslations('challenge.contractCols');
  const tc = useTranslations('challenge');
  return (
    // Con scroll propio: enfocable para recorrerla con el teclado (WCAG 2.1.1).
    <div
      role="region"
      aria-label={tc('contract')}
      tabIndex={0}
      className="overflow-x-auto border border-border bg-panel"
    >
      <table className="w-full min-w-[44rem] border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-border">
            {(['method', 'path', 'summary', 'stories', 'responses'] as const).map((col) => (
              <th key={col} scope="col" className="label-mono px-4 py-2.5 font-normal text-text-3">
                {t(col)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {contract.map((endpoint) => (
            <tr key={`${endpoint.method} ${endpoint.path}`} className="align-top">
              <td className="px-4 py-3">
                <MethodChip method={endpoint.method} />
              </td>
              <th scope="row" className="px-4 py-3 font-normal">
                <PathText path={endpoint.path} />
              </th>
              <td className="px-4 py-3 text-text-2">{endpoint.summary}</td>
              <td className="px-4 py-3 font-mono text-xs text-text-3">
                <span className="flex flex-wrap gap-x-2">
                  {endpoint.storyKeys.map((key) => (
                    <span key={key} className="whitespace-nowrap">
                      {key}
                    </span>
                  ))}
                </span>
              </td>
              <td className="px-4 py-3">
                <ul className="space-y-1.5">
                  {endpoint.responses.map((response) => (
                    <li key={response.status} className="flex items-baseline gap-2">
                      <span
                        className={cn(
                          'inline-flex h-5 shrink-0 items-center border px-1.5 font-mono text-[0.6875rem] tabular-nums',
                          statusTone(response.status),
                        )}
                      >
                        {response.status}
                      </span>
                      <span className="text-xs text-text-2">{response.description}</span>
                    </li>
                  ))}
                </ul>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
