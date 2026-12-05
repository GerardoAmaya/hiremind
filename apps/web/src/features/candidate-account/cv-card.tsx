'use client';

import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import type { CandidateAccountProfile, CandidateCvInfo, Locale } from '@hiremind/shared';
import { Button, ConfirmDialog, FileDrop, Icon, Notice, cn } from '@hiremind/ui';
import { candidateAccountApi } from '@/lib/api/candidate-account';
import { CV_SLOTS } from '@/lib/candidate/cv-slots';
import { CV_MAX_MB, formatBytes, validateCvFile } from '@/lib/hiring/cv-file';

export interface CvCardProps {
  readonly profile: CandidateAccountProfile;
  readonly onChange: (profile: CandidateAccountProfile) => void;
}

/**
 * Los CV guardados en la cuenta: uno en español y otro en inglés (los dos opcionales). Al aplicar
 * sale el del idioma de la vacante (o el otro si falta). Cada casilla muestra tamaño y fecha, y
 * deja verlo (URL firmada de 5 minutos, nunca pública), reemplazarlo o quitarlo. El PDF se revisa
 * por tipo, tamaño y firma antes de subirlo; la API lo vuelve a revisar.
 */
export function CvCard({ profile, onChange }: CvCardProps) {
  const t = useTranslations('candidateAccount.cv');
  const uid = useId();
  const none = CV_SLOTS.every((language) => profile.cvs[language] === undefined);
  // Un cambio de CV a la vez: cada respuesta trae el perfil completo y, con dos en vuelo, la que
  // llega última pisaría a la otra con una foto vieja.
  const [busySlot, setBusySlot] = useState<Locale | null>(null);
  return (
    <section aria-labelledby={`${uid}-title`} className="space-y-4">
      <div className="space-y-1">
        <h2 id={`${uid}-title`} className="font-condensed text-2xl font-medium">
          {t('title')}
        </h2>
        <p className="max-w-[60ch] text-sm text-text-2">{t('lead')}</p>
      </div>
      {none ? <Notice tone="warn">{t('none')}</Notice> : null}
      <ul className="grid gap-3 md:grid-cols-2">
        {CV_SLOTS.map((language) => (
          <li key={language}>
            <CvSlot
              language={language}
              cv={profile.cvs[language]}
              onChange={onChange}
              locked={busySlot !== null && busySlot !== language}
              onBusy={(busy) => {
                setBusySlot(busy ? language : null);
              }}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

interface CvSlotProps {
  readonly language: Locale;
  readonly cv: CandidateCvInfo | undefined;
  readonly onChange: (profile: CandidateAccountProfile) => void;
  /** Otra casilla está subiendo o quitando su CV: esta espera. */
  readonly locked: boolean;
  readonly onBusy: (busy: boolean) => void;
}

function CvSlot({ language, cv, onChange, locked, onBusy }: CvSlotProps) {
  const t = useTranslations('candidateAccount.cv');
  const tc = useTranslations('careers.apply.cvErrors');
  const locale = useLocale();
  const format = useFormatter();
  const uid = useId();
  const [replacing, setReplacing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState<'upload' | 'view' | 'remove' | null>(null);
  const [message, setMessage] = useState<{ tone: 'pass' | 'fail'; text: string } | null>(null);
  const [fileError, setFileError] = useState<string | undefined>(undefined);
  // Tras quitar el CV el botón que abrió el diálogo desaparece: el foco va al aviso (no a <body>).
  const noticeRef = useRef<HTMLDivElement>(null);
  const [focusNotice, setFocusNotice] = useState(false);
  useEffect(() => {
    if (!focusNotice || message === null) return;
    noticeRef.current?.focus();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- el foco se pide una sola vez.
    setFocusNotice(false);
  }, [focusNotice, message]);
  const uploadedAt = cv?.uploadedAt;
  // El CV puede llegar por otro camino ("Usar también este PDF como mi CV"): la zona se cierra.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sincroniza con el CV recibido.
    if (uploadedAt !== undefined) setReplacing(false);
  }, [uploadedAt]);
  const slot = t('slotName', { language });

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
    onBusy(true);
    try {
      onChange(await candidateAccountApi.replaceCv(language, file));
      setReplacing(false);
      setMessage({ tone: 'pass', text: t('uploaded', { slot }) });
    } catch {
      setMessage({ tone: 'fail', text: t('failed') });
    } finally {
      setBusy(null);
      onBusy(false);
    }
  };

  const view = async () => {
    setMessage(null);
    // Ventana abierta en el clic (si no, el bloqueador de popups la frena tras el await).
    const opened = window.open('', '_blank');
    setBusy('view');
    try {
      const { url } = await candidateAccountApi.cvUrl(language);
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

  const remove = async () => {
    setMessage(null);
    setBusy('remove');
    onBusy(true);
    try {
      onChange(await candidateAccountApi.deleteCv(language));
      setConfirmRemove(false);
      setMessage({ tone: 'pass', text: t('removed', { slot }) });
      setFocusNotice(true);
    } catch {
      setConfirmRemove(false);
      setMessage({ tone: 'fail', text: t('removeFailed') });
    } finally {
      setBusy(null);
      onBusy(false);
    }
  };

  return (
    <article
      aria-labelledby={`${uid}-name`}
      data-testid={`cv-slot-${language}`}
      className={cn(
        'flex h-full flex-col gap-3 border bg-panel px-4 py-4',
        cv ? 'border-border' : 'border-dashed border-border',
      )}
    >
      <header className="flex items-start gap-3">
        <span
          aria-hidden
          className={cn(
            'inline-flex size-10 shrink-0 items-center justify-center border font-mono text-xs uppercase tracking-[0.12em]',
            cv ? 'border-candidate/50 text-candidate' : 'border-border text-text-3',
          )}
        >
          {language}
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={`${uid}-name`} className="font-medium">
            {slot}
          </h3>
          <p className="text-sm text-text-2">
            {cv
              ? t('current', {
                  size: formatBytes(cv.sizeBytes, locale),
                  date: format.dateTime(new Date(cv.uploadedAt), { dateStyle: 'medium' }),
                })
              : t('empty', { language })}
          </p>
        </div>
      </header>
      <div className="mt-auto flex flex-wrap gap-2">
        {cv ? (
          <>
            <Button
              variant="outline"
              size="sm"
              loading={busy === 'view'}
              aria-label={t('viewSlot', { slot })}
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
              aria-label={t('replaceSlot', { slot })}
              disabled={locked}
              onClick={() => {
                setReplacing((value) => !value);
              }}
            >
              <Icon name="upload" />
              {t('replace')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('removeSlot', { slot })}
              disabled={busy !== null || locked}
              onClick={() => {
                setConfirmRemove(true);
              }}
            >
              <Icon name="trash" />
              {t('remove')}
            </Button>
          </>
        ) : (
          <Button
            variant="outline"
            size="sm"
            aria-expanded={replacing}
            aria-controls={`${uid}-drop`}
            aria-label={t('uploadSlot', { slot })}
            disabled={locked}
            onClick={() => {
              setReplacing((value) => !value);
            }}
          >
            <Icon name="upload" />
            {t('upload')}
          </Button>
        )}
      </div>
      {replacing ? (
        <div id={`${uid}-drop`}>
          <FileDrop
            id={`${uid}-file`}
            label={cv ? t('replaceSlot', { slot }) : t('uploadSlot', { slot })}
            accept="application/pdf,.pdf"
            disabled={busy === 'upload' || locked}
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
      {message ? (
        <Notice ref={noticeRef} tone={message.tone}>
          {message.text}
        </Notice>
      ) : null}
      <ConfirmDialog
        open={confirmRemove}
        title={t('removeTitle', { slot })}
        confirmLabel={t('removeConfirm')}
        cancelLabel={t('removeCancel')}
        tone="danger"
        busy={busy === 'remove'}
        onConfirm={() => void remove()}
        onCancel={() => {
          setConfirmRemove(false);
        }}
      >
        {t('removeBody')}
      </ConfirmDialog>
    </article>
  );
}
