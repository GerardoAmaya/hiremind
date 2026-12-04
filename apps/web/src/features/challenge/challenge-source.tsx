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
  usableOrgRepo,
  type OrgRepoOption,
} from '@/lib/github/github';

export type SourceKind = 'builtin' | 'org_repo';

/**
 * Repo propio de la empresa listo para generar (o null). Solo se consulta para plantillas de
 * código; cualquier fallo (sin permiso, red, función apagada) deja la plantilla de HireMind.
 * `nonce` vuelve a consultar (p. ej. tras un 409 al generar).
 */
export function useOrgRepoOption(template: ChallengeTemplateKey, nonce = 0): OrgRepoOption | null {
  const [option, setOption] = useState<OrgRepoOption | null>(null);
  const relevant = CODE_TEMPLATES.includes(template);
  useEffect(() => {
    if (!relevant) return;
    const controller = new AbortController();
    githubApi
      .connection(controller.signal)
      .then((response) => {
        setOption(usableOrgRepo(response));
      })
      .catch(() => {
        if (!controller.signal.aborted) setOption(null);
      });
    return () => {
      controller.abort();
    };
  }, [relevant, nonce]);
  return relevant ? option : null;
}

/** ¿Se muestra la elección de origen? Plantilla de código y repo propio validado. */
export function showsSourceChoice(
  template: ChallengeTemplateKey,
  orgRepo: OrgRepoOption | null,
): orgRepo is OrgRepoOption {
  return orgRepo !== null && CODE_TEMPLATES.includes(template);
}

/** El repo propio solo es elegible para retos HTTP API en F4.6. */
export function orgRepoAllowed(template: ChallengeTemplateKey): boolean {
  return ORG_REPO_TEMPLATES.includes(template);
}

/** Elección de origen del reto: plantilla de HireMind o "Nuestro repo (owner/name @ sha)". */
export function SourcePicker({
  name,
  template,
  orgRepo,
  value,
  onChange,
}: {
  name: string;
  template: ChallengeTemplateKey;
  orgRepo: OrgRepoOption;
  value: SourceKind;
  onChange: (value: SourceKind) => void;
}) {
  const t = useTranslations('jobChallenge.source');
  const allowed = orgRepoAllowed(template);
  const chosen = allowed ? value : 'builtin';
  return (
    <div className="space-y-3">
      <ChoiceTiles<SourceKind>
        name={name}
        legend={t('legend')}
        hint={allowed ? t('apiOnly') : t('apiOnlyFullstack')}
        columns={2}
        value={allowed ? value : 'builtin'}
        onChange={onChange}
        options={[
          {
            value: 'builtin',
            label: t('builtin.label'),
            description: t('builtin.description', { template }),
            icon: <span className="font-mono text-xs">HM</span>,
          },
          {
            value: 'org_repo',
            label: t('orgRepo.label'),
            description: t('orgRepo.description', {
              repo: orgRepo.repoFullName,
              sha: shortSha(orgRepo.commitSha),
              runtime: orgRepo.runtime,
            }),
            icon: <span className="font-mono text-xs">GIT</span>,
            disabled: !allowed,
            ...(allowed ? {} : { badge: t('orgRepo.apiOnlyBadge') }),
          },
        ]}
      />
      {chosen === 'org_repo' ? <LevelNote orgRepo={orgRepo} /> : null}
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
