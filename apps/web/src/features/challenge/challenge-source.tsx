'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type {
  ChallengeSourceView,
  ChallengeTemplateKey,
  OwnChallengeLevel,
} from '@hiremind/shared';
import { ChoiceTiles, MonoLabel } from '@hiremind/ui';
import { githubApi } from '@/lib/api/github';
import {
  CODE_TEMPLATES,
  ORG_REPO_TEMPLATES,
  shortSha,
  usableTemplates,
  type OrgRepoOption,
} from '@/lib/github/github';

/** Elección de base: la plantilla de HireMind o una plantilla importada de la empresa (por id). */
export type SourceChoice =
  { readonly kind: 'builtin' } | { readonly kind: 'org_repo'; readonly templateId: string };
export const BUILTIN_CHOICE: SourceChoice = { kind: 'builtin' };

/**
 * Plantillas importadas de la empresa listas para usar (o []). Solo se consultan para plantillas
 * de código; cualquier fallo (sin permiso, red, función apagada) deja la plantilla de HireMind.
 * `nonce` vuelve a consultar (p. ej. tras un 409 al generar).
 */
export function useOrgTemplates(template: ChallengeTemplateKey, nonce = 0): OrgRepoOption[] {
  const [options, setOptions] = useState<OrgRepoOption[]>([]);
  const relevant = CODE_TEMPLATES.includes(template);
  useEffect(() => {
    if (!relevant) return;
    const controller = new AbortController();
    githubApi
      .connection(controller.signal)
      .then(async (connection) => {
        const active = connection.enabled && connection.connection?.status === 'ACTIVE';
        const templates = active ? await githubApi.templates(controller.signal) : null;
        setOptions(usableTemplates(connection, templates));
      })
      .catch(() => {
        if (!controller.signal.aborted) setOptions([]);
      });
    return () => {
      controller.abort();
    };
  }, [relevant, nonce]);
  return relevant ? options : [];
}

/** ¿Se muestra la elección de base? Plantilla de código y al menos una plantilla propia lista. */
export function showsSourceChoice(
  template: ChallengeTemplateKey,
  templates: readonly OrgRepoOption[],
): boolean {
  return templates.length > 0 && CODE_TEMPLATES.includes(template);
}

/** Las plantillas propias solo son elegibles para retos HTTP API en F4.6. */
export function orgRepoAllowed(template: ChallengeTemplateKey): boolean {
  return ORG_REPO_TEMPLATES.includes(template);
}

/**
 * Elección de la base de la vacante: por defecto la plantilla de HireMind (se genera un repo nuevo
 * en la organización de la empresa) o una de las plantillas importadas. Aquí no se elige ni se
 * valida ningún repo: solo se asocia una plantilla ya importada y válida.
 */
export function SourcePicker({
  name,
  template,
  templates,
  value,
  onChange,
}: {
  name: string;
  template: ChallengeTemplateKey;
  templates: readonly OrgRepoOption[];
  value: SourceChoice;
  onChange: (value: SourceChoice) => void;
}) {
  const t = useTranslations('jobChallenge.source');
  const allowed = orgRepoAllowed(template);
  const current = allowed ? value : BUILTIN_CHOICE;
  const chosen =
    current.kind === 'org_repo'
      ? templates.find((x) => x.templateId === current.templateId)
      : undefined;
  return (
    <div className="space-y-3">
      <ChoiceTiles<string>
        name={name}
        legend={t('legend')}
        hint={allowed ? t('apiOnly') : t('apiOnlyFullstack')}
        columns={2}
        value={current.kind === 'org_repo' ? current.templateId : 'builtin'}
        onChange={(id) => {
          onChange(id === 'builtin' ? BUILTIN_CHOICE : { kind: 'org_repo', templateId: id });
        }}
        options={[
          {
            value: 'builtin',
            label: t('builtin.label'),
            description: t('builtin.description', { template }),
            icon: <span className="font-mono text-xs">HM</span>,
          },
          ...templates.map((option) => ({
            value: option.templateId,
            label: t('orgRepo.label'),
            description: t('orgRepo.description', {
              repo: option.repoFullName,
              sha: shortSha(option.commitSha),
              runtime: option.runtime,
            }),
            icon: <span className="font-mono text-xs">GIT</span>,
            disabled: !allowed,
            ...(allowed ? {} : { badge: t('orgRepo.apiOnlyBadge') }),
          })),
        ]}
      />
      {chosen ? <LevelNote orgRepo={chosen} /> : null}
    </div>
  );
}

/**
 * Qué va a pasar con el repo elegido según su hiremind.yml (reto de la IA o reto propio). Región
 * viva educada: se anuncia al cambiar de origen sin robar el foco.
 */
function LevelNote({ orgRepo }: { orgRepo: OrgRepoOption }) {
  const t = useTranslations('jobChallenge.source');
  return (
    <p
      aria-live="polite"
      className="border-l-2 border-amber/60 pl-3 text-sm text-text-2"
      data-testid="org-repo-level"
    >
      <MonoLabel className="mr-2 text-amber-text">{levelLabel(orgRepo.level)}</MonoLabel>
      {orgRepo.level === 'own_tests'
        ? t('levelOwnTests', { n: orgRepo.storyCount ?? 1 })
        : orgRepo.level === 'own_stories'
          ? t('levelOwnStories', { n: orgRepo.storyCount ?? 1 })
          : t('levelAi')}
    </p>
  );
}

/** Etiqueta corta del modo (mono, igual en ambos idiomas). */
function levelLabel(level: OwnChallengeLevel): string {
  if (level === 'own_tests') return 'L2';
  return level === 'own_stories' ? 'L1' : 'AI';
}

/** Origen del reto en la revisión del reclutador, con el commit fijado completo. */
export function SourceSummary({ source }: { source: ChallengeSourceView | undefined }) {
  const t = useTranslations('jobChallenge.source');
  if (!source) return null;
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-l-2 border-amber/60 pl-3">
      <MonoLabel className="text-text-3">{t('review')}</MonoLabel>
      {source.kind === 'builtin' ? (
        <span className="text-sm">{t('reviewBuiltin')}</span>
      ) : (
        <span className="min-w-0 space-y-0.5">
          <span className="block font-mono text-sm">
            {t('reviewOrgRepo', {
              repo: source.repoFullName,
              sha: shortSha(source.commitSha),
              runtime: source.runtime,
            })}
          </span>
          {source.level === undefined ? null : (
            <span className="block text-xs text-text-2">
              <MonoLabel className="mr-2 text-amber-text">{levelLabel(source.level)}</MonoLabel>
              {source.level === 'own_tests'
                ? t('reviewLevelOwnTests')
                : source.level === 'own_stories'
                  ? t('reviewLevelOwnStories')
                  : t('reviewLevelAi')}
            </span>
          )}
          <span className="block break-all font-mono text-[0.6875rem] text-text-3">
            {t('fullSha', { sha: source.commitSha })}
          </span>
        </span>
      )}
    </div>
  );
}
