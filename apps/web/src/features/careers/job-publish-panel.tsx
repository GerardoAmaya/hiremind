'use client';

import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { Job } from '@hiremind/shared';
import { cn, CopyButton, MonoLabel, Notice } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useSession } from '@/features/shell/session-context';
import { useResource } from '@/features/shell/use-resource';
import { careersApi, careersPath } from '@/lib/api/careers';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';

/**
 * Publicación de la vacante en la página pública de empleos: interruptor (role=switch) y enlace
 * para copiar. Solo una vacante abierta se puede publicar; cerrarla la saca de la página.
 */
export function JobPublishPanel({ job, onUpdated }: { job: Job; onUpdated: (job: Job) => void }) {
  const t = useTranslations('jobDetail.publish');
  const apiErrorText = useApiErrorText();
  const { organization } = useSession();
  const uid = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorCode | null>(null);
  const settings = useResource(`careers:${organization.id}`, (signal) =>
    careersApi.settings(organization.id, signal),
  );

  if (settings.state.status === 'ready' && !settings.state.data.available) return null;
  const slug = settings.state.status === 'ready' ? settings.state.data.slug : null;
  const canPublish = job.status === 'OPEN';
  const live = job.published && canPublish;

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      onUpdated(await careersApi.publish(organization.id, job.id, !job.published));
    } catch (caught) {
      setError(isApiError(caught) ? caught.code : 'internal');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby={`${uid}-title`}
      className="space-y-4 border border-border bg-panel p-5"
    >
      <MonoLabel className="block" id={`${uid}-title`}>
        {t('title')}
      </MonoLabel>
      <div className="flex items-center justify-between gap-4">
        <span id={`${uid}-label`} className="text-sm">
          {t('toggle')}
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={job.published}
          aria-labelledby={`${uid}-label`}
          aria-describedby={`${uid}-help`}
          disabled={busy || (!canPublish && !job.published)}
          onClick={() => void toggle()}
          className={cn(
            'relative inline-flex h-6 w-11 shrink-0 items-center border transition-colors duration-150 disabled:opacity-50',
            job.published ? 'border-candidate bg-candidate/20' : 'border-control bg-inset',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'absolute size-4 transition-transform duration-150 motion-reduce:transition-none',
              job.published ? 'translate-x-6 bg-candidate' : 'translate-x-1 bg-text-3',
            )}
          />
        </button>
      </div>
      <p id={`${uid}-help`} className="text-xs text-text-3">
        {!canPublish ? t('needsOpen') : live ? t('live') : t('hidden')}
      </p>
      {live && slug ? (
        <CopyButton
          className="w-full"
          value={() => new URL(careersPath(slug, job.id), window.location.origin).toString()}
          label={t('copy')}
          copiedLabel={t('copied')}
          failedLabel={t('copyFailed')}
        />
      ) : null}
      <div aria-live="polite">
        {error ? <Notice tone="fail">{apiErrorText(error)}</Notice> : null}
      </div>
    </section>
  );
}
