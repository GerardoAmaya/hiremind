'use client';

import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import type { CandidateAccountProfile } from '@hiremind/shared';
import { Button, FileDrop, Icon, Notice } from '@hiremind/ui';
import { candidateAccountApi } from '@/lib/api/candidate-account';
import { CV_MAX_MB, formatBytes, validateCvFile } from '@/lib/hiring/cv-file';

export interface CvCardProps {
  readonly profile: CandidateAccountProfile;
  readonly onChange: (profile: CandidateAccountProfile) => void;
}

/**
 * CV guardado en la cuenta: tamaño y fecha, verlo (URL firmada de 5 minutos, nunca pública) y
 * reemplazarlo. El PDF se revisa por tipo, tamaño y firma antes de subirlo; la API lo vuelve a
 * revisar. Sin CV, la acción principal es "Importar desde CV" (arriba); subir solo el PDF queda
 * como enlace secundario que abre la zona de carga.
 */
export function CvCard({ profile, onChange }: CvCardProps) {
  const t = useTranslations('candidateAccount.cv');
  const tc = useTranslations('careers.apply.cvErrors');
  const locale = useLocale();
  const format = useFormatter();
  const uid = useId();
  const [replacing, setReplacing] = useState(false);
  const uploadedAt = profile.cv?.uploadedAt;
  // El CV puede llegar por otro camino ("Usar también este PDF como mi CV"): la zona se cierra.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sincroniza con el CV recibido.
    if (uploadedAt !== undefined) setReplacing(false);
  }, [uploadedAt]);
  const [busy, setBusy] = useState<'upload' | 'view' | null>(null);
  const [message, setMessage] = useState<{ tone: 'pass' | 'fail'; text: string } | null>(null);
  const [fileError, setFileError] = useState<string | undefined>(undefined);

  const upload = async (file: File | null) => {
    setMessage(null);
    if (file === null) return;
    const problem = await validateCvFile(file);
    if (problem) {
      setFileError(tc(problem, { max: CV_MAX_MB }));
      return;
    }
    setFileError(undefined);
    setBusy('upload');
    try {
      onChange(await candidateAccountApi.replaceCv(file));
      setReplacing(false);
      setMessage({ tone: 'pass', text: t('uploaded') });
    } catch {
      setMessage({ tone: 'fail', text: t('failed') });
    } finally {
      setBusy(null);
    }
  };

  const view = async () => {
    setMessage(null);
    // Ventana abierta en el clic (si no, el bloqueador de popups la frena tras el await).
    const opened = window.open('', '_blank');
    setBusy('view');
    try {
      const { url } = await candidateAccountApi.cvUrl();
      if (opened) {
        opened.opener = null;
        opened.location.href = url;
      } else {
        window.location.assign(url);
      }
    } catch {
      opened?.close();
      setMessage({ tone: 'fail', text: t('viewFailed') });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby={`${uid}-title`} className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id={`${uid}-title`} className="font-condensed text-2xl font-medium">
          {t('title')}
        </h2>
      </div>
      {profile.cv ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border border-border bg-panel px-4 py-3">
          <span className="inline-flex size-10 items-center justify-center border border-candidate/50 text-candidate">
            <Icon name="file" size={18} />
          </span>
          <p className="min-w-0 flex-1 text-sm text-text-2">
            {t('current', {
              size: formatBytes(profile.cv.sizeBytes, locale),
              date: format.dateTime(new Date(profile.cv.uploadedAt), { dateStyle: 'medium' }),
            })}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              loading={busy === 'view'}
              onClick={() => void view()}
            >
              <Icon name="external" />
              {t('view')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={replacing}
              aria-controls={`${uid}-drop`}
              onClick={() => {
                setReplacing((value) => !value);
              }}
            >
              <Icon name="upload" />
              {t('replace')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <Notice tone="warn">{t('none')}</Notice>
          <button
            type="button"
            aria-expanded={replacing}
            aria-controls={`${uid}-drop`}
            onClick={() => {
              setReplacing((value) => !value);
            }}
            className="text-sm text-text-2 underline underline-offset-4 hover:text-foreground"
          >
            {t('uploadOnly')}
          </button>
        </div>
      )}
      {replacing ? (
        <div id={`${uid}-drop`}>
          <FileDrop
            id={`${uid}-file`}
            label={profile.cv ? t('replace') : t('upload')}
            accept="application/pdf,.pdf"
            disabled={busy === 'upload'}
            prompt={
              <span className="flex flex-col items-center gap-2">
                <Icon
                  name={busy === 'upload' ? 'loader' : 'upload'}
                  size={20}
                  className="text-text-3"
                />
                <span>{busy === 'upload' ? t('uploading') : t('prompt')}</span>
              </span>
            }
            hint={t('hint', { max: CV_MAX_MB })}
            error={fileError}
            file={null}
            onFile={(file) => void upload(file)}
          />
        </div>
      ) : null}
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
    </section>
  );
}
