'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import { orgSlugInputSchema, type CareersSettings } from '@hiremind/shared';
import { Button, CopyButton, Icon, Notice, Skeleton, TextField } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useSession } from '@/features/shell/session-context';
import { useResource } from '@/features/shell/use-resource';
import { careersApi, careersPath } from '@/lib/api/careers';
import { isApiError } from '@/lib/api/errors';

/** URL absoluta de la página pública (origen del navegador: el mismo que sirve /careers). */
export function careersUrl(slug: string): string {
  return new URL(careersPath(slug), window.location.origin).toString();
}

/**
 * Panel de la página pública de empleos: enlace para copiar o abrir, vacantes publicadas y, solo
 * para el OWNER, la edición del slug. Una demo no tiene página pública.
 */
export function CareersLinkPanel() {
  const t = useTranslations('applications.careers');
  const apiErrorText = useApiErrorText();
  const session = useSession();
  const orgId = session.organization.id;
  const uid = useId();
  const { state, replace } = useResource(`careers:${orgId}`, (signal) =>
    careersApi.settings(orgId, signal),
  );
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (state.status === 'loading') return <Skeleton className="h-24" />;
  if (state.status === 'error') return null;
  const settings: CareersSettings = state.data;
  if (!settings.available) {
    return (
      <Notice tone="info" className="text-sm">
        {t('unavailable')}
      </Notice>
    );
  }

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = orgSlugInputSchema.safeParse(draft);
    if (!parsed.success) {
      setError(t('slugInvalid'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      replace(await careersApi.updateSlug(orgId, parsed.data));
      setEditing(false);
    } catch (caught) {
      setError(
        isApiError(caught) && caught.status === 409
          ? t('slugTaken')
          : apiErrorText(isApiError(caught) ? caught.code : 'internal'),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-labelledby={`${uid}-title`}
      className="space-y-4 border border-border bg-panel p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h2 id={`${uid}-title`} className="label-mono text-text-3">
            {t('title')}
          </h2>
          <p className="break-all font-mono text-sm text-foreground">
            {careersPath(settings.slug)}
          </p>
          <p className="text-sm text-text-2">{t('published', { count: settings.publishedJobs })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CopyButton
            value={() => careersUrl(settings.slug)}
            label={t('copy')}
            copiedLabel={t('copied')}
            failedLabel={t('copyFailed')}
          />
          <a
            href={careersPath(settings.slug)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-2 px-3 text-sm text-text-2 hover:text-foreground"
          >
            <Icon name="external" />
            {t('open')}
            <span className="sr-only">{t('newTab')}</span>
          </a>
          <Link
            href="/app/applications/metrics"
            className="inline-flex h-8 items-center gap-2 px-3 text-sm text-text-2 hover:text-foreground"
          >
            <Icon name="chart" />
            {t('metrics')}
          </Link>
          <Link
            href="/app/settings/careers#embed"
            className="inline-flex h-8 items-center gap-2 px-3 text-sm text-text-2 hover:text-foreground"
          >
            <Icon name="embed" />
            {t('embed')}
          </Link>
          <Link
            href="/app/settings/careers"
            className="inline-flex h-8 items-center gap-2 px-3 text-sm text-text-2 hover:text-foreground"
          >
            <Icon name="building" />
            {/* Solo el OWNER edita la marca; el resto ve los ajustes en modo lectura. */}
            {session.role === 'OWNER' ? t('editBranding') : t('viewBranding')}
          </Link>
          {session.role === 'OWNER' && !editing ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft(settings.slug);
                setError(null);
                setEditing(true);
              }}
            >
              {t('editSlug')}
            </Button>
          ) : null}
        </div>
      </div>
      {editing ? (
        <form
          onSubmit={(event) => void save(event)}
          noValidate
          className="flex flex-col gap-3 sm:flex-row sm:items-start"
        >
          <TextField
            id={`${uid}-slug`}
            label={t('slugLabel')}
            hint={t('slugHint')}
            value={draft}
            maxLength={48}
            autoComplete="off"
            spellCheck={false}
            className="sm:w-80"
            onChange={(event) => {
              setDraft(event.target.value);
            }}
            {...(error ? { error } : {})}
          />
          <div className="flex gap-2 sm:pt-6">
            <Button type="submit" size="sm" loading={saving}>
              {t('saveSlug')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(false);
              }}
            >
              {t('cancel')}
            </Button>
          </div>
        </form>
      ) : null}
      {!editing && settings.publishedJobs === 0 ? (
        <p className="text-sm text-text-3">{t('noneHint')}</p>
      ) : null}
    </section>
  );
}
