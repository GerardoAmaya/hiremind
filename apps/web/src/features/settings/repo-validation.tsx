'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import {
  HIREMIND_CONFIG_FILE,
  ORG_REPO_INSTALL_TIMEOUT_SECONDS,
  ORG_REPO_MAX_ARCHIVE_BYTES,
  ORG_REPO_MAX_FILES,
  ORG_REPO_RUNTIMES,
  ORG_REPO_START_TIMEOUT_SECONDS,
  ownChallengeLevel,
  type OrgRepoRuntime,
  type RepoValidationIssue,
  type RepoValidationResult,
} from '@hiremind/shared';
import {
  CopyBlock,
  MonoLabel,
  SegmentedControl,
  TerminalBlock,
  type TerminalEntry,
} from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import {
  EXAMPLE_CONFIGS,
  issuePath,
  OWN_STORIES_FILE_YML,
  OWN_STORIES_INLINE_YML,
  OWN_STORIES_MARKDOWN,
  OWN_TESTS_EXAMPLE,
  OWN_TESTS_EXAMPLE_PATH,
  OWN_TESTS_YML,
  shortSha,
  toYaml,
} from '@/lib/github/github';
import { formatBytes } from '@/lib/hiring/cv-file';

const RUNTIME_LIST = ORG_REPO_RUNTIMES.join(', ');

/**
 * Resultado de la última validación del repo, como una terminal de comprobaciones (momento dev):
 * `$ hiremind repo check owner/name@sha` y una línea OK/FAIL por comprobación. Debajo, cada
 * problema tipado en lenguaje claro con cómo arreglarlo. Las líneas entran con animate-hm-rise,
 * que se apaga con prefers-reduced-motion.
 */
export function RepoValidation({
  validation,
  repoFullName,
  defaultBranch,
  accountLogin,
}: {
  validation: RepoValidationResult | null;
  repoFullName: string;
  defaultBranch: string;
  accountLogin: string;
}) {
  const t = useTranslations('githubSettings.validation');
  const dates = useDateFormat();
  const entries = useCheckEntries(validation, repoFullName);
  const issues = validation?.ok === false ? validation.issues : [];
  const missing = issues.some((i) => i.code === 'missing_config');
  const configProblem = issues.some(
    (i) => i.code === 'invalid_config' || i.code === 'unsupported_runtime',
  );
  const storiesProblem = issues.some(
    (i) =>
      i.code === 'stories_missing' ||
      i.code === 'stories_invalid' ||
      i.code === 'hidden_tests_missing',
  );

  return (
    <div className="space-y-5">
      {validation ? (
        <TerminalBlock
          title={t('terminalTitle')}
          label={t('terminalLabel')}
          entries={entries}
          status={
            <span className="normal-case tracking-normal text-code-foreground/70">
              {t('checkedAt', { date: dates.dateTime(validation.checkedAt) })}
            </span>
          }
        />
      ) : (
        <p className="border border-dashed border-border p-4 text-sm text-text-2">{t('never')}</p>
      )}

      {validation?.ok ? <p className="text-xs text-text-3">{t('pinned')}</p> : null}

      {validation?.ok === false ? (
        <section aria-labelledby="repo-issues-title" className="space-y-3">
          <h4 id="repo-issues-title" className="label-mono text-text-3">
            {t('issuesTitle')}
          </h4>
          <ul className="space-y-3">
            {validation.issues.map((issue, index) => (
              <li key={`${issue.code}-${index}`}>
                <IssueCard issue={issue} branch={defaultBranch} account={accountLogin} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Requirements open={configProblem} showExample={!missing} />
      <OwnChallengeGuide open={storiesProblem} />
    </div>
  );
}

/** Línea del modo detectado (IA, nivel 1 o nivel 2). */
function levelLine(
  t: ReturnType<typeof useTranslations<'githubSettings.validation'>>,
  validation: Extract<RepoValidationResult, { ok: true }>,
): string {
  const level = ownChallengeLevel(validation.config);
  if (level === 'own_tests') {
    return t('lines.levelOwnTests', {
      n: validation.storyCount ?? 1,
      files: validation.hiddenTestFiles ?? 0,
      dir: validation.config.hidden_tests ?? '',
    });
  }
  if (level === 'own_stories') return t('lines.levelOwnStories', { n: validation.storyCount ?? 1 });
  return t('lines.levelAi');
}

/** Líneas de la terminal según el resultado (sin inventar comprobaciones que no se hicieron). */
function useCheckEntries(
  validation: RepoValidationResult | null,
  repoFullName: string,
): TerminalEntry[] {
  const t = useTranslations('githubSettings.validation');
  const ti = useTranslations('githubSettings.validation.issues');
  const locale = useLocale();
  if (!validation) return [];
  const command: TerminalEntry = {
    id: 'cmd',
    kind: 'command',
    text: validation.commitSha
      ? t('command', { repo: repoFullName, sha: shortSha(validation.commitSha) })
      : t('commandNoSha', { repo: repoFullName }),
  };
  if (validation.ok) {
    const { config } = validation;
    return [
      command,
      { id: 'config', kind: 'ok', text: t('lines.config', { file: HIREMIND_CONFIG_FILE }) },
      {
        id: 'runtime',
        kind: 'info',
        text: t('lines.runtime', {
          runtime: config.runtime,
          port: config.port,
          health: config.health,
        }),
      },
      {
        id: 'level',
        kind: 'info',
        text: levelLine(t, validation),
      },
      {
        id: 'size',
        kind: 'ok',
        text: t('lines.size'),
        meta: t('meta.size', {
          size: formatBytes(validation.bytes, locale),
          max: formatBytes(ORG_REPO_MAX_ARCHIVE_BYTES, locale),
        }),
      },
      {
        id: 'files',
        kind: 'ok',
        text: t('lines.files'),
        meta: t('meta.files', { files: validation.files, max: ORG_REPO_MAX_FILES }),
      },
      { id: 'ready', kind: 'ok', text: t('lines.ready') },
    ];
  }
  return [
    command,
    ...validation.issues.map((issue, index): TerminalEntry => ({
      id: `issue-${index}`,
      kind: 'fail',
      text: ti(`${issue.code}.line`, { file: HIREMIND_CONFIG_FILE, path: storiesPathOf(issue) }),
    })),
    {
      id: 'summary',
      kind: 'info',
      text: t('lines.problems', { n: validation.issues.length }),
    },
  ];
}

function IssueCard({
  issue,
  branch,
  account,
}: {
  issue: RepoValidationIssue;
  branch: string;
  account: string;
}) {
  const t = useTranslations('githubSettings.validation');
  const ti = useTranslations('githubSettings.validation.issues');
  const locale = useLocale();
  const file = HIREMIND_CONFIG_FILE;

  let body: ReactNode;
  let fix: string;
  switch (issue.code) {
    case 'missing_config':
      body = <p>{ti('missing_config.body', { file, branch })}</p>;
      fix = ti('missing_config.fix', { file, branch });
      break;
    case 'invalid_config':
      body = (
        <div className="space-y-2">
          <p>{ti('invalid_config.body', { file })}</p>
          <dl className="divide-y divide-border border border-border bg-inset font-mono text-xs text-inset-foreground">
            {issue.issues.map((detail, index) => (
              <div
                key={`${detail.path.join('.')}-${index}`}
                className="grid grid-cols-1 gap-1 px-3 py-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:gap-3"
              >
                <dt className="text-amber-text">
                  {issuePath(detail.path) ?? ti('invalid_config.wholeFile')}
                </dt>
                <dd className="break-words text-text-2">{detail.message}</dd>
              </div>
            ))}
          </dl>
        </div>
      );
      fix = ti('invalid_config.fix', { file });
      break;
    case 'too_large':
      body = (
        <p>
          {ti('too_large.body', {
            size: formatBytes(issue.bytes, locale),
            max: formatBytes(issue.maxBytes, locale),
          })}
        </p>
      );
      fix = ti('too_large.fix');
      break;
    case 'too_many_files':
      body = <p>{ti('too_many_files.body', { files: issue.files, max: issue.maxFiles })}</p>;
      fix = ti('too_many_files.fix');
      break;
    case 'unsupported_runtime':
      body = (
        <p>
          {ti('unsupported_runtime.body', { file, runtime: issue.runtime, list: RUNTIME_LIST })}
        </p>
      );
      fix = ti('unsupported_runtime.fix');
      break;
    case 'not_accessible':
      body = <p>{ti('not_accessible.body')}</p>;
      fix = ti('not_accessible.fix', { account });
      break;
    case 'hidden_tests_missing':
      body = <p>{ti('hidden_tests_missing.body', { file, path: issue.path, branch })}</p>;
      fix = ti('hidden_tests_missing.fix', { file });
      break;
    case 'stories_missing':
      body = <p>{ti('stories_missing.body', { file, path: issue.path, branch })}</p>;
      fix = ti('stories_missing.fix', { file });
      break;
    case 'stories_invalid':
      body = (
        <div className="space-y-2">
          <p>{ti('stories_invalid.body', { path: issue.path ?? file })}</p>
          <dl className="divide-y divide-border border border-border bg-inset font-mono text-xs text-inset-foreground">
            {issue.issues.map((detail, index) => (
              <div
                key={`${String(detail.line)}-${index}`}
                className="grid grid-cols-1 gap-1 px-3 py-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:gap-3"
              >
                <dt className="text-amber-text">
                  {[
                    detail.story,
                    detail.line === null
                      ? null
                      : ti('stories_invalid.lineLabel', { line: detail.line }),
                  ]
                    .filter((part) => part !== null)
                    .join(' · ') || ti('stories_invalid.wholeFile')}
                </dt>
                <dd className="break-words text-text-2">{detail.message}</dd>
              </div>
            ))}
          </dl>
        </div>
      );
      fix = ti('stories_invalid.fix');
      break;
  }

  return (
    <article className="relative space-y-3 border border-border bg-panel py-4 pl-5 pr-4">
      <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-fail" />
      <h5 className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="label-mono text-fail">{issue.code}</span>
        <span className="font-medium">{ti(`${issue.code}.title`, { file })}</span>
      </h5>
      <div className="text-sm text-text-2">{body}</div>
      <div className="space-y-2 border-t border-border pt-3">
        <p className="text-sm">
          <MonoLabel className="mr-2 text-amber-text">{t('fix')}</MonoLabel>
          {fix}
        </p>
        {issue.code === 'missing_config' ? <ExampleConfig name="issue-example-runtime" /> : null}
      </div>
    </article>
  );
}

/** hiremind.yml de ejemplo por runtime, copiable. */
export function ExampleConfig({ name }: { name: string }) {
  const t = useTranslations('githubSettings.validation.example');
  const [runtime, setRuntime] = useState<OrgRepoRuntime>('node22');
  return (
    <div className="space-y-3">
      <SegmentedControl
        name={name}
        legend={t('runtime')}
        size="sm"
        options={ORG_REPO_RUNTIMES.map((value) => ({ value, label: value }))}
        value={runtime}
        onChange={setRuntime}
        className="max-w-sm"
      />
      <CopyBlock
        title={HIREMIND_CONFIG_FILE}
        label={t('label', { runtime })}
        code={toYaml(EXAMPLE_CONFIGS[runtime])}
        copyLabel={t('copy')}
        copiedLabel={t('copied')}
        failedLabel={t('copyFailed')}
      />
    </div>
  );
}

const FIELDS = [
  'version',
  'runtime',
  'install',
  'start',
  'port',
  'health',
  'workdir',
  'stories',
  'hidden_tests',
  'test',
] as const;
const OPTIONAL_FIELDS: ReadonlySet<string> = new Set([
  'workdir',
  'stories',
  'hidden_tests',
  'test',
]);

/** Ruta del archivo de historias de un problema (para la línea de la terminal). */
function storiesPathOf(issue: RepoValidationIssue): string {
  if (issue.code === 'stories_missing' || issue.code === 'hidden_tests_missing') return issue.path;
  if (issue.code === 'stories_invalid') return issue.path ?? '';
  return '';
}

/**
 * Requisitos de hiremind.yml (abiertos si el problema es el formato). El ejemplo no se repite si
 * la tarjeta de "falta hiremind.yml" ya lo muestra.
 */
function Requirements({ open, showExample }: { open: boolean; showExample: boolean }) {
  const t = useTranslations('githubSettings.validation.requirements');
  return (
    <details open={open || undefined} className="group border border-border bg-panel">
      <summary className="label-mono flex cursor-pointer items-center gap-2 px-4 py-3 text-text-2 hover:text-foreground">
        <span aria-hidden className="text-amber-text transition-transform group-open:rotate-90">
          ›
        </span>
        {t('title', { file: HIREMIND_CONFIG_FILE })}
      </summary>
      <div className="space-y-4 border-t border-border px-4 py-4">
        <p className="text-sm text-text-2">{t('lede')}</p>
        <dl className="divide-y divide-border border border-border">
          {FIELDS.map((field) => (
            <div
              key={field}
              className="grid grid-cols-1 gap-1 px-3 py-2 text-sm sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4"
            >
              <dt className="font-mono text-xs leading-5 text-amber-text">
                {field}
                {OPTIONAL_FIELDS.has(field) ? (
                  <span className="ml-2 text-text-3">{t('optional')}</span>
                ) : null}
              </dt>
              <dd className="text-text-2">
                {t(`fields.${field}`, {
                  list: RUNTIME_LIST,
                  installSeconds: ORG_REPO_INSTALL_TIMEOUT_SECONDS,
                  startSeconds: ORG_REPO_START_TIMEOUT_SECONDS,
                })}
              </dd>
            </div>
          ))}
        </dl>
        {showExample ? <ExampleConfig name="requirements-example-runtime" /> : null}
      </div>
    </details>
  );
}

type StoriesVariant = 'file' | 'inline';

/**
 * Reto propio (documentación en la página de integración): qué cambia con `stories` en
 * hiremind.yml, el formato del markdown de historias y ejemplos copiables. Abierto si la última
 * validación falló por las historias.
 */
function OwnChallengeGuide({ open }: { open: boolean }) {
  const t = useTranslations('githubSettings.validation.own');
  const te = useTranslations('githubSettings.validation.example');
  const [variant, setVariant] = useState<StoriesVariant>('file');
  const code = (chunks: ReactNode) => (
    <code className="bg-code px-1 font-mono text-xs text-code-foreground">{chunks}</code>
  );
  const copy = { copyLabel: te('copy'), copiedLabel: te('copied'), failedLabel: te('copyFailed') };
  return (
    <details open={open || undefined} className="group border border-border bg-panel">
      <summary className="label-mono flex cursor-pointer items-center gap-2 px-4 py-3 text-text-2 hover:text-foreground">
        <span aria-hidden className="text-amber-text transition-transform group-open:rotate-90">
          ›
        </span>
        {t('title')}
      </summary>
      <div className="space-y-5 border-t border-border px-4 py-4">
        <p className="text-sm text-text-2">{t('lede', { file: HIREMIND_CONFIG_FILE })}</p>
        <section
          aria-labelledby="own-level-1"
          className="space-y-3 border-l-2 border-amber/60 pl-4"
        >
          <h5 id="own-level-1" className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <MonoLabel className="text-amber-text">{t('level1.badge')}</MonoLabel>
            <span className="font-medium">{t('level1.title')}</span>
          </h5>
          <p className="text-sm text-text-2">{t('level1.body')}</p>
          <SegmentedControl
            name="own-stories-variant"
            legend={t('variant.legend')}
            size="sm"
            options={[
              { value: 'file', label: t('variant.file') },
              { value: 'inline', label: t('variant.inline') },
            ]}
            value={variant}
            onChange={setVariant}
            className="max-w-sm"
          />
          {variant === 'file' ? (
            <div className="space-y-3">
              <CopyBlock
                title={HIREMIND_CONFIG_FILE}
                label={t('labels.yml')}
                code={OWN_STORIES_FILE_YML}
                {...copy}
              />
              <h6 className="label-mono text-text-3">{t('format.title')}</h6>
              <ul className="list-disc space-y-1 pl-5 text-sm text-text-2">
                {(['stories', 'description', 'criteria', 'plain'] as const).map((rule) => (
                  <li key={rule}>{t.rich(`format.rules.${rule}`, { code })}</li>
                ))}
              </ul>
              <CopyBlock
                title="docs/historias.md"
                label={t('labels.md')}
                code={OWN_STORIES_MARKDOWN}
                {...copy}
              />
            </div>
          ) : (
            <CopyBlock
              title={HIREMIND_CONFIG_FILE}
              label={t('labels.inline')}
              code={OWN_STORIES_INLINE_YML}
              {...copy}
            />
          )}
        </section>
        <section aria-labelledby="own-level-2" className="space-y-3 border-l-2 border-amber pl-4">
          <h5 id="own-level-2" className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <MonoLabel className="text-amber-text">{t('level2.badge')}</MonoLabel>
            <span className="font-medium">{t('level2.title')}</span>
          </h5>
          <p className="text-sm text-text-2">{t('level2.body')}</p>
          <CopyBlock
            title={HIREMIND_CONFIG_FILE}
            label={t('level2.labels.yml')}
            code={OWN_TESTS_YML}
            {...copy}
          />
          <h6 className="label-mono text-text-3">{t('level2.rulesTitle')}</h6>
          <ul className="list-disc space-y-1 pl-5 text-sm text-text-2">
            {(['strip', 'tag', 'report', 'network', 'deps', 'validation'] as const).map((rule) => (
              <li key={rule}>{t.rich(`level2.rules.${rule}`, { code })}</li>
            ))}
          </ul>
          <CopyBlock
            title={OWN_TESTS_EXAMPLE_PATH}
            label={t('level2.labels.test')}
            code={OWN_TESTS_EXAMPLE}
            {...copy}
          />
        </section>
      </div>
    </details>
  );
}
