'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import {
  CANDIDATE_PHOTO_MAX_BYTES,
  CANDIDATE_PHOTO_MAX_MB,
  CANDIDATE_PHOTO_MIME_TYPES,
  type CandidateAccountProfile,
} from '@hiremind/shared';
import {
  Button,
  ConfirmDialog,
  FileDrop,
  GoogleMark,
  Icon,
  Notice,
  ProfileAvatar,
} from '@hiremind/ui';
import { candidateAccountApi } from '@/lib/api/candidate-account';
import { isApiError } from '@/lib/api/errors';
import { initialsOf } from '@/lib/candidate/paths';

export interface PhotoCardProps {
  readonly profile: CandidateAccountProfile;
  readonly onChange: (profile: CandidateAccountProfile) => void;
  /** Hay una vista previa sin guardar (para el aviso de cambios sin guardar de la página). */
  readonly onPendingChange?: ((pending: boolean) => void) | undefined;
}

type Busy = 'upload' | 'google' | 'remove' | null;
type FileProblem = 'type' | 'size';
type Message = { tone: 'pass' | 'fail'; text: string } | null;
/** Adónde va el foco tras un cambio que desmonta el control enfocado. */
type FocusTarget = 'notice' | 'save' | 'file' | null;

const ACCEPT = CANDIDATE_PHOTO_MIME_TYPES.join(',');

/** Revisión rápida antes de subir (el servidor vuelve a revisar tipo, firma y dimensiones). */
export function photoFileProblem(file: File): FileProblem | null {
  if (!(CANDIDATE_PHOTO_MIME_TYPES as readonly string[]).includes(file.type)) return 'type';
  if (file.size > CANDIDATE_PHOTO_MAX_BYTES) return 'size';
  return null;
}

type FailureKey =
  | 'errors.rate'
  | 'errors.type'
  | 'errors.size'
  | 'errors.invalid'
  | 'failed'
  | 'googleFailed'
  | 'removeFailed';

/** Error de la API -> clave del mensaje (nunca el texto técnico del servidor). */
function failureKey(error: unknown, action: 'upload' | 'google' | 'remove'): FailureKey {
  if (isApiError(error)) {
    if (error.status === 429) return 'errors.rate';
    if (action === 'upload' && error.status === 415) return 'errors.type';
    if (action === 'upload' && error.status === 413) return 'errors.size';
    if (action === 'upload' && error.status === 422) return 'errors.invalid';
  }
  if (action === 'google') return 'googleFailed';
  return action === 'remove' ? 'removeFailed' : 'failed';
}

/**
 * Foto de perfil en "Mi perfil": vista previa, subir o cambiar (con vista previa del recorte antes
 * de guardar), "Usar mi foto de Google" (solo si la cuenta entra con Google y Google mandó una) y
 * quitar (con confirmación). La foto la ve solo la persona: las empresas nunca la reciben. El
 * servidor es la fuente de verdad: recorta al centro, reduce a 256 px y quita los metadatos.
 */
export function PhotoCard({ profile, onChange, onPendingChange }: PhotoCardProps) {
  const t = useTranslations('candidateAccount.photo');
  const format = useFormatter();
  const uid = useId();
  const [choosing, setChoosing] = useState(false);
  const [pending, setPending] = useState<{ file: File; url: string } | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [fileError, setFileError] = useState<string | undefined>(undefined);
  const noticeRef = useRef<HTMLDivElement>(null);
  const [focusTarget, setFocusTarget] = useState<FocusTarget>(null);
  // URL firmada guardada que no cargó: se pide una nueva una sola vez; si tampoco, se dice.
  const [refreshedFor, setRefreshedFor] = useState<string | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const photo = profile.photo;
  const photoBroken = photo !== null && broken === photo.updatedAt;
  const initials = initialsOf(profile.name);

  // La URL blob: de la vista previa se libera al cambiarla o al salir.
  const pendingUrl = pending?.url;
  useEffect(() => {
    if (pendingUrl === undefined) return;
    return () => {
      URL.revokeObjectURL(pendingUrl);
    };
  }, [pendingUrl]);

  const hasPending = pending !== null;
  useEffect(() => {
    onPendingChange?.(hasPending);
  }, [hasPending, onPendingChange]);

  // El control enfocado desaparece al cambiar de estado (el selector al elegir, Cancelar al
  // cancelar, el botón deshabilitado mientras carga): el foco va a lo que lo reemplaza.
  useEffect(() => {
    if (focusTarget === null) return;
    if (focusTarget === 'notice') {
      if (message === null) return;
      noticeRef.current?.focus();
    } else {
      document.getElementById(`${uid}-${focusTarget}`)?.focus();
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- el foco se pide una sola vez.
    setFocusTarget(null);
  }, [focusTarget, message, uid]);

  const finish = (next: CandidateAccountProfile, text: string) => {
    onChange(next);
    setPending(null);
    setChoosing(false);
    setMessage({ tone: 'pass', text });
    setFocusTarget('notice');
  };

  const fail = (text: string) => {
    setMessage({ tone: 'fail', text });
    setFocusTarget('notice');
  };

  const pick = (file: File | null) => {
    setMessage(null);
    if (file === null) return;
    const problem = photoFileProblem(file);
    if (problem) {
      setFileError(t(`errors.${problem}`, { max: CANDIDATE_PHOTO_MAX_MB }));
      return;
    }
    setFileError(undefined);
    setPending({ file, url: URL.createObjectURL(file) });
    setFocusTarget('save');
  };

  const save = async () => {
    if (pending === null) return;
    setMessage(null);
    setBusy('upload');
    try {
      finish(await candidateAccountApi.uploadPhoto(pending.file), t('saved'));
    } catch (error) {
      fail(t(failureKey(error, 'upload'), { max: CANDIDATE_PHOTO_MAX_MB }));
    } finally {
      setBusy(null);
    }
  };

  const importFromGoogle = async () => {
    setMessage(null);
    setBusy('google');
    try {
      finish(await candidateAccountApi.importGooglePhoto(), t('googleSaved'));
    } catch (error) {
      fail(t(failureKey(error, 'google')));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setMessage(null);
    setBusy('remove');
    try {
      const next = await candidateAccountApi.deletePhoto();
      setConfirmRemove(false);
      finish(next, t('removed'));
    } catch (error) {
      setConfirmRemove(false);
      setMessage({ tone: 'fail', text: t(failureKey(error, 'remove')) });
    } finally {
      setBusy(null);
    }
  };

  const cancelPending = () => {
    setPending(null);
    setFileError(undefined);
    // El selector de archivo vuelve a aparecer: el foco va a él.
    setFocusTarget('file');
  };

  // La URL firmada de la foto guardada no cargó (venció o se bloqueó): se pide una nueva una vez.
  const onPhotoError = (src: string) => {
    if (photo === null || src !== photo.url) return;
    if (refreshedFor === photo.updatedAt) {
      setBroken(photo.updatedAt);
      return;
    }
    setRefreshedFor(photo.updatedAt);
    candidateAccountApi
      .photoUrl()
      .then((fresh) => {
        onChange({ ...profile, photo: { ...photo, url: fresh.url, expiresAt: fresh.expiresAt } });
      })
      .catch(() => {
        setBroken(photo.updatedAt);
      });
  };

  const status = photo
    ? photoBroken
      ? t('unavailable')
      : t('current', {
          date: format.dateTime(new Date(photo.updatedAt), { dateStyle: 'medium' }),
        })
    : t('none');

  return (
    <section aria-labelledby={`${uid}-title`} className="space-y-4" data-testid="photo-card">
      <div className="space-y-1">
        <h2 id={`${uid}-title`} className="font-condensed text-2xl font-medium">
          {t('title')}
        </h2>
        <p className="flex items-center gap-2 text-sm text-text-2">
          <Icon name="shield" className="text-candidate" />
          {t('privacy')}
        </p>
      </div>
      <div className="flex flex-col gap-5 border border-border bg-panel px-4 py-4 sm:flex-row sm:items-start">
        <figure className="space-y-2">
          <ProfileAvatar
            initials={initials}
            src={pending?.url ?? photo?.url}
            size="lg"
            alt={pending ? t('previewAlt') : photo && !photoBroken ? t('currentAlt') : ''}
            onError={onPhotoError}
          />
          {pending ? (
            <figcaption className="max-w-[16ch] text-xs text-text-3">{t('previewHint')}</figcaption>
          ) : null}
        </figure>
        <div className="min-w-0 flex-1 space-y-3">
          {/* Solo la vista previa se anuncia: el resultado de una acción ya lo dice el aviso. */}
          <p className="text-sm break-words text-text-2">
            <span aria-live="polite">
              {pending ? t('previewing', { name: pending.file.name }) : ''}
            </span>
            {pending ? null : status}
          </p>
          {pending ? (
            <div className="flex flex-wrap gap-2">
              <Button
                id={`${uid}-save`}
                size="sm"
                loading={busy === 'upload'}
                onClick={() => void save()}
              >
                <Icon name="check" />
                {busy === 'upload' ? t('saving') : t('save')}
              </Button>
              <Button variant="ghost" size="sm" disabled={busy !== null} onClick={cancelPending}>
                {t('cancel')}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                aria-expanded={choosing}
                aria-controls={`${uid}-drop`}
                disabled={busy !== null}
                onClick={() => {
                  setChoosing((value) => !value);
                  setFileError(undefined);
                }}
              >
                <Icon name="imageUp" />
                {photo ? t('replace') : t('upload')}
              </Button>
              {profile.googlePhotoAvailable ? (
                <Button
                  variant="outline"
                  size="sm"
                  loading={busy === 'google'}
                  disabled={busy !== null && busy !== 'google'}
                  onClick={() => void importFromGoogle()}
                >
                  <GoogleMark className="size-4" />
                  {busy === 'google' ? t('googleLoading') : t('google')}
                </Button>
              ) : null}
              {photo ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => {
                    setConfirmRemove(true);
                  }}
                >
                  <Icon name="trash" />
                  {t('remove')}
                </Button>
              ) : null}
            </div>
          )}
          {choosing && !pending ? (
            <div id={`${uid}-drop`}>
              <FileDrop
                id={`${uid}-file`}
                label={t('choose')}
                accept={ACCEPT}
                disabled={busy !== null}
                prompt={
                  <span className="flex flex-col items-center gap-2">
                    <Icon name="imageUp" size={20} className="text-text-3" />
                    <span>{t('prompt')}</span>
                  </span>
                }
                hint={t('hint', { max: CANDIDATE_PHOTO_MAX_MB })}
                error={fileError}
                file={null}
                onFile={pick}
              />
            </div>
          ) : null}
        </div>
      </div>
      {message ? (
        <Notice ref={noticeRef} tone={message.tone}>
          {message.text}
        </Notice>
      ) : null}
      <ConfirmDialog
        open={confirmRemove}
        title={t('removeTitle')}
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
    </section>
  );
}
