'use client';

import { useTranslations } from 'next-intl';
import { lazy, Suspense, useState } from 'react';
import type { JobRepoView, VacancyFileResponse, VacancyFilesResponse } from '@hiremind/shared';
import {
  Button,
  cn,
  MarkdownView,
  MonoLabel,
  Notice,
  Skeleton,
  StatusChip,
  type StatusChipTone,
} from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { challengeApi } from '@/lib/api/challenge';
import { githubRepoUrl } from '@/lib/github/github';

// El editor (CodeMirror) se descarga solo al abrir un archivo.
const CodeView = lazy(() => import('@hiremind/ui/code-view'));

/** Nonce de la CSP de esta página (CodeMirror lo necesita para sus estilos). */
function pageNonce(): string {
  if (typeof document === 'undefined') return '';
  return document.querySelector<HTMLElement>('script[nonce], style[nonce]')?.nonce ?? '';
}

const STATUS_TONE: Record<JobRepoView['status'], StatusChipTone> = {
  SYNCED: 'pass',
  PENDING: 'amber',
  FAILED: 'fail',
};

/**
 * Muestra de cómo será el README del repositorio de la vacante, ANTES de generar. Texto fijo y
 * claramente marcado como ejemplo: estructura real (título, cómo correrlo, cómo entregar, HUs).
 */
export function ReadmeExample() {
  const t = useTranslations('jobChallenge.repo.example');
  return (
    <details className="border border-dashed border-border p-4">
      <summary className="label-mono cursor-pointer text-text-3">{t('summary')}</summary>
      <div className="mt-3 space-y-2">
        <MonoLabel className="text-amber-text">{t('badge')}</MonoLabel>
        <p className="text-xs text-text-3">{t('note')}</p>
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words border border-border bg-panel p-3 font-mono text-xs text-text-2">
          {t('body')}
        </pre>
      </div>
    </details>
  );
}

/**
 * Repositorio de la vacante en la organización de la empresa: enlace (armado solo con un owner/name
 * validado), estado, última sincronización, README real y visor de solo lectura. El contenido sale
 * de la copia que HireMind guardó del árbol inicial del candidato, nunca de GitHub al mirar. El
 * texto se pinta como texto plano (sin HTML).
 */
export function VacancyRepo({
  orgId,
  jobId,
  repo,
}: {
  orgId: string;
  jobId: string;
  repo: JobRepoView | null | undefined;
}) {
  const t = useTranslations('jobChallenge.repo');
  const dates = useDateFormat();
  const [current, setCurrent] = useState<JobRepoView | null | undefined>(repo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const retry = async () => {
    setBusy(true);
    setError(false);
    try {
      setCurrent(await challengeApi.retryRepository(orgId, jobId));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  // Vacante anterior a los repos por vacante (o creada sin GitHub conectado): se ofrece crearlo.
  if (!current) {
    return (
      <section
        aria-labelledby="vacancy-repo"
        className="space-y-3 border border-dashed border-border p-4"
      >
        <h3 id="vacancy-repo" className="label-mono text-text-3">
          {t('title')}
        </h3>
        <p className="text-sm text-text-2">{t('missing')}</p>
        {error ? <Notice tone="warn">{t('createFailed')}</Notice> : null}
        <Button variant="outline" size="sm" loading={busy} onClick={() => void retry()}>
          {t('create')}
        </Button>
      </section>
    );
  }
  const url = githubRepoUrl(current.fullName);

  return (
    <section aria-labelledby="vacancy-repo" className="space-y-3 border border-border bg-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="vacancy-repo" className="label-mono text-text-3">
          {t('title')}
        </h3>
        <StatusChip
          tone={STATUS_TONE[current.status]}
          label={t(`status.${current.status}`)}
          live={current.status === 'PENDING'}
        />
      </div>
      <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        {url ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-sm text-cyan-text underline underline-offset-4"
          >
            {current.fullName}
          </a>
        ) : (
          <span className="font-mono text-sm">{current.fullName}</span>
        )}
        <span className="font-mono text-xs text-text-3">
          {current.lastSyncedAt
            ? t('lastSync', { date: dates.dateTime(current.lastSyncedAt) })
            : t('neverSynced')}
        </span>
      </p>
      {current.status === 'FAILED' ? (
        <Notice tone="fail">
          {t(`errors.${current.errorCode ?? 'internal'}`)}
          <span className="mt-2 block">{t('failedNote')}</span>
        </Notice>
      ) : null}
      {error ? <Notice tone="fail">{t('retryFailed')}</Notice> : null}
      {current.status === 'FAILED' ? (
        <Button variant="outline" size="sm" loading={busy} onClick={() => void retry()}>
          {t('retry')}
        </Button>
      ) : null}
      {current.lastSyncedAt ? <RepoViewer orgId={orgId} jobId={jobId} /> : null}
    </section>
  );
}

/** Visor de solo lectura: README y lista de archivos; el contenido se pide al hacer clic. */
function RepoViewer({ orgId, jobId }: { orgId: string; jobId: string }) {
  const t = useTranslations('jobChallenge.repo');
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<VacancyFilesResponse | 'loading' | 'error' | null>(null);
  const [file, setFile] = useState<VacancyFileResponse | 'loading' | 'error' | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [nonce] = useState(pageNonce);

  const toggle = (next: boolean) => {
    setOpen(next);
    if (next && files === null) {
      setFiles('loading');
      challengeApi
        .vacancyFiles(orgId, jobId)
        .then(setFiles)
        .catch(() => {
          setFiles('error');
        });
    }
  };
  const view = (path: string) => {
    setSelected(path);
    setFile('loading');
    challengeApi
      .vacancyFile(orgId, jobId, path)
      .then(setFile)
      .catch(() => {
        setFile('error');
      });
  };

  return (
    <details
      className="border-t border-border pt-3"
      onToggle={(event) => {
        toggle(event.currentTarget.open);
      }}
    >
      <summary className="label-mono cursor-pointer text-text-3">{t('viewer')}</summary>
      {!open ? null : files === null || files === 'loading' ? (
        <Skeleton className="mt-3 h-24" />
      ) : files === 'error' ? (
        <Notice tone="fail" className="mt-3">
          {t('viewerError')}
        </Notice>
      ) : (
        <div className="mt-3 space-y-4">
          {files.readme === null ? null : (
            <div className="space-y-1">
              <MonoLabel className="text-text-3">{t('readme')}</MonoLabel>
              <div className="max-h-[32rem] overflow-auto border border-border bg-panel p-5">
                <MarkdownView source={files.readme} />
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
            <ul
              aria-label={t('files')}
              className="max-h-[28rem] overflow-auto border border-border bg-panel py-1"
            >
              {files.files.map((entry) => (
                <li key={entry.path}>
                  <button
                    type="button"
                    onClick={() => {
                      view(entry.path);
                    }}
                    aria-current={selected === entry.path ? 'true' : undefined}
                    className={cn(
                      'w-full truncate border-l-2 py-1 pl-2 text-left font-mono text-xs focus-visible:outline-2 focus-visible:outline-amber',
                      selected === entry.path
                        ? 'border-amber bg-amber/10 text-foreground'
                        : 'border-transparent text-text-2 hover:border-border hover:text-foreground',
                    )}
                  >
                    {entry.path}
                  </button>
                </li>
              ))}
              {files.truncated ? <li className="text-xs text-text-3">{t('truncated')}</li> : null}
            </ul>
            <div aria-live="polite">
              {file === null ? (
                <p className="text-xs text-text-3">{t('pickFile')}</p>
              ) : file === 'loading' ? (
                <Skeleton className="h-24" />
              ) : file === 'error' ? (
                <Notice tone="fail">{t('viewerError')}</Notice>
              ) : (
                <div className="space-y-1">
                  <MonoLabel className="text-text-3">{file.path}</MonoLabel>
                  <Suspense fallback={<Skeleton className="h-64" />}>
                    <CodeView
                      path={file.path}
                      content={file.content}
                      highlight={null}
                      nonce={nonce}
                      reducedMotion
                      label={file.path}
                      className="h-[28rem] border border-border"
                    />
                  </Suspense>
                  {file.truncated ? (
                    <p className="text-xs text-text-3">{t('fileTruncated')}</p>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </details>
  );
}
