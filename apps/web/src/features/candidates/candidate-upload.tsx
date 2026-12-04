'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { candidateInputSchema } from '@hiremind/shared';
import { Button, FileDrop, HudFrame, Notice, PageHeader, TextField } from '@hiremind/ui';
import { useApiErrorText, useForm } from '@/features/auth/use-form';
import { useSession } from '@/features/shell/session-context';
import { hiringApi } from '@/lib/api/hiring';
import { CV_MAX_MB, formatBytes, validateCvFile, type CvFileError } from '@/lib/hiring/cv-file';

/** Alta de candidato: nombre, correo y CV en PDF (arrastrar o elegir). */
export function CandidateUpload() {
  const t = useTranslations('candidateUpload');
  const apiErrorText = useApiErrorText();
  const locale = useLocale();
  const router = useRouter();
  const { organization } = useSession();
  const form = useForm({ name: '', email: '' });
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<CvFileError | 'required' | null>(null);
  const [checking, setChecking] = useState(false);

  const pick = async (next: File | null) => {
    setFile(null);
    setFileError(null);
    if (!next) return;
    setChecking(true);
    const problem = await validateCvFile(next);
    setChecking(false);
    if (problem) {
      setFileError(problem);
      return;
    }
    setFile(next);
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = form.validate(candidateInputSchema, event.currentTarget);
    if (!file) {
      setFileError((current) => current ?? 'required');
      if (result.ok) document.getElementById('candidate-cv')?.focus();
    }
    if (!result.ok || !file) return;
    void form.run(async () => {
      const candidate = await hiringApi.createCandidate(
        organization.id,
        result.data,
        file,
        file.name,
      );
      router.push(`/app/candidates/${candidate.id}`);
    });
  };

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede')}
        actions={
          <Link
            href="/app/candidates"
            className="font-mono text-xs uppercase tracking-[0.12em] text-text-2 hover:text-foreground"
          >
            ← {t('back')}
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <HudFrame className="p-6 sm:p-8">
          <form noValidate onSubmit={onSubmit} className="space-y-6" aria-labelledby="upload-title">
            <h2 id="upload-title" className="sr-only">
              {t('title')}
            </h2>
            {form.apiError ? (
              <Notice id={form.noticeId} tone="fail">
                {form.apiError === 'bad_request'
                  ? t('serverRejected')
                  : apiErrorText(form.apiError)}
              </Notice>
            ) : null}
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <TextField
                {...form.field('name')}
                id="candidate-name"
                label={t('name')}
                autoComplete="off"
                required
                maxLength={100}
              />
              <TextField
                {...form.field('email')}
                id="candidate-email"
                label={t('email')}
                type="email"
                inputMode="email"
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                required
                maxLength={254}
              />
            </div>
            <FileDrop
              id="candidate-cv"
              label={t('cv')}
              accept="application/pdf,.pdf"
              prompt={
                <>
                  <span className="block font-medium">{t('dropTitle')}</span>
                  <span className="mt-1 block text-text-3">{t('dropBody')}</span>
                </>
              }
              hint={t('cvHint', { mb: CV_MAX_MB })}
              error={fileError ? t(`fileErrors.${fileError}`, { mb: CV_MAX_MB }) : undefined}
              disabled={form.submitting || checking}
              file={file ? { name: file.name, sizeLabel: formatBytes(file.size, locale) } : null}
              onFile={(next) => void pick(next)}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" size="lg" loading={form.submitting}>
                {form.submitting ? t('submitting') : t('submit')}
              </Button>
              {file ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setFile(null);
                  }}
                  disabled={form.submitting}
                >
                  {t('removeFile')}
                </Button>
              ) : null}
            </div>
          </form>
        </HudFrame>

        <aside className="space-y-4 border border-border bg-panel p-5 text-sm text-text-2">
          <p className="label-mono text-text-3">{t('pipelineTitle')}</p>
          <ol className="space-y-3">
            {(['upload', 'store', 'extract', 'ready'] as const).map((step, index) => (
              <li key={step} className="flex gap-3">
                <span className="font-mono text-xs text-amber-text">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <span>{t(`pipeline.${step}`)}</span>
              </li>
            ))}
          </ol>
          <p className="border-t border-border pt-4 text-xs text-text-3">{t('privacyNote')}</p>
        </aside>
      </div>
    </div>
  );
}
