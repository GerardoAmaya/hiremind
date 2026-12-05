'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import {
  CANDIDATE_ACCOUNT_CONSENT_VERSION,
  emailSchema,
  type CandidateAccountProfile,
} from '@hiremind/shared';
import { Button, ConfirmDialog, Icon, Notice, TextField } from '@hiremind/ui';
import { candidateAccountApi } from '@/lib/api/candidate-account';
import { CANDIDATE_PRIVACY_PATH } from '@/lib/candidate/paths';
import { setCandidateSession } from '@/lib/candidate/session';

/**
 * Privacidad de la cuenta: descargar todo en JSON y borrar la cuenta. El diálogo explica qué se
 * borra (perfil, CV, aplicaciones sin confirmar) y qué no (lo que ya está en cada empresa sigue
 * sus reglas), y pide escribir el propio correo.
 *
 * Versión del aviso: se muestra la que la persona aceptó. Si la vigente es otra, solo se avisa (con
 * el link a la política); NO se pide volver a aceptar ni se bloquea nada. Los cambios hasta ahora
 * son informativos: 'candidate-account-2026-12b' solo describe la foto de perfil opcional, que no
 * agrega fines ni destinatarios (la foto nunca sale de la cuenta) y solo existe si la persona la
 * sube o la copia de Google. Un cambio que agregue fines o destinatarios necesitaría otro flujo
 * (consentimiento nuevo antes de usar los datos así), no este aviso.
 */
export function PrivacyPanel({ profile }: { readonly profile: CandidateAccountProfile }) {
  const t = useTranslations('candidateAccount.privacy');
  const uid = useId();
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState('');
  const [deleteError, setDeleteError] = useState<string | undefined>(undefined);
  const [deleting, setDeleting] = useState(false);

  const download = async () => {
    setExportFailed(false);
    setExporting(true);
    try {
      const blob = await candidateAccountApi.exportData();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'hiremind-candidate-data.json';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      setExportFailed(true);
    } finally {
      setExporting(false);
    }
  };

  const remove = async () => {
    const typed = emailSchema.safeParse(confirmEmail);
    if (!typed.success || typed.data !== profile.email) {
      setDeleteError(t('deleteMismatch'));
      return;
    }
    setDeleting(true);
    setDeleteError(undefined);
    try {
      await candidateAccountApi.deleteAccount(typed.data);
      // El marco de la cuenta ve "borrada" y lleva a la entrada con el aviso.
      setCandidateSession(null, 'deleted');
    } catch {
      setDeleteError(t('deleteFailed'));
      setDeleting(false);
    }
  };

  return (
    <section aria-labelledby={`${uid}-title`} className="space-y-5 border-t border-border pt-10">
      <div className="space-y-2">
        <h2 id={`${uid}-title`} className="font-condensed text-2xl font-medium">
          {t('title')}
        </h2>
        <p className="max-w-[60ch] text-sm text-text-2">{t('lead')}</p>
        <p className="font-mono text-xs text-text-3">
          {t('consent', { version: profile.consentVersion })}{' '}
          {profile.consentVersion !== CANDIDATE_ACCOUNT_CONSENT_VERSION ? (
            <>{t('consentUpdated', { version: CANDIDATE_ACCOUNT_CONSENT_VERSION })} </>
          ) : null}
          <Link
            href={CANDIDATE_PRIVACY_PATH}
            className="text-candidate underline underline-offset-4"
          >
            {t('policy')}
          </Link>
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <Button variant="outline" loading={exporting} onClick={() => void download()}>
          <Icon name="report" />
          {exporting ? t('exporting') : t('export')}
        </Button>
        <Button
          variant="danger"
          onClick={() => {
            setConfirmEmail('');
            setDeleteError(undefined);
            setOpen(true);
          }}
        >
          <Icon name="trash" />
          {t('delete')}
        </Button>
      </div>
      {exportFailed ? <Notice tone="fail">{t('exportFailed')}</Notice> : null}

      <ConfirmDialog
        open={open}
        title={t('deleteTitle')}
        confirmLabel={t('deleteConfirm')}
        cancelLabel={t('deleteCancel')}
        tone="danger"
        busy={deleting}
        onConfirm={() => void remove()}
        onCancel={() => {
          setOpen(false);
        }}
      >
        <div className="space-y-3">
          <p>{t('deleteBody1')}</p>
          <p>{t('deleteBody2')}</p>
          <TextField
            id={`${uid}-confirm`}
            type="email"
            label={t('deleteConfirmLabel')}
            autoComplete="off"
            value={confirmEmail}
            placeholder={profile.email}
            onChange={(event) => {
              setConfirmEmail(event.target.value);
            }}
            {...(deleteError ? { error: deleteError } : {})}
          />
        </div>
      </ConfirmDialog>
    </section>
  );
}
