'use client';

import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import { platformSuspendRequestSchema, type PlatformOrgDetail } from '@hiremind/shared';
import { Button, Modal, Notice, TextArea, TextField } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { adminApi } from '@/lib/api/admin';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';

export type SuspendMode = 'suspend' | 'unsuspend';

const REASON_MIN = 10;
const REASON_MAX = 500;

/**
 * Suspender o reactivar una empresa. Dos frenos antes de enviar: un motivo obligatorio
 * (10–500 caracteres, queda en la bitácora) y escribir el identificador de la empresa.
 */
export function SuspendDialog({
  mode,
  open,
  org,
  onClose,
  onDone,
}: {
  mode: SuspendMode;
  open: boolean;
  org: { id: string; name: string; slug: string };
  onClose: () => void;
  onDone: (detail: PlatformOrgDetail) => void;
}) {
  const t = useTranslations(`admin.suspend.${mode}`);
  const tc = useTranslations('admin.suspend');
  const apiErrorText = useApiErrorText();
  const titleId = useId();
  const bodyId = useId();
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<ApiErrorCode | null>(null);

  const trimmed = reason.trim();
  const reasonValid = trimmed.length >= REASON_MIN && trimmed.length <= REASON_MAX;
  const confirmValid = confirm.trim() === org.slug;

  const close = () => {
    if (busy) return;
    setReason('');
    setConfirm('');
    setShowErrors(false);
    setError(null);
    onClose();
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setShowErrors(true);
    const parsed = platformSuspendRequestSchema.safeParse({ reason });
    if (!parsed.success || !confirmValid) return;
    setBusy(true);
    setError(null);
    const call = mode === 'suspend' ? adminApi.suspend : adminApi.unsuspend;
    call(org.id, parsed.data)
      .then((detail) => {
        setBusy(false);
        setReason('');
        setConfirm('');
        setShowErrors(false);
        onDone(detail);
      })
      .catch((err: unknown) => {
        setBusy(false);
        setError(isApiError(err) ? err.code : 'internal');
      });
  };

  return (
    <Modal open={open} onClose={close} labelledBy={titleId} describedBy={bodyId} className="p-6">
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        <div className="space-y-2">
          <h2 id={titleId} className="font-condensed text-2xl font-semibold">
            {t('title', { name: org.name })}
          </h2>
          <p id={bodyId} className="text-sm text-text-2">
            {t('body')}
          </p>
        </div>
        <TextArea
          id="admin-suspend-reason"
          label={tc('reason')}
          hint={tc('reasonHint', { min: REASON_MIN, max: REASON_MAX })}
          rows={3}
          maxLength={REASON_MAX}
          value={reason}
          error={showErrors && !reasonValid ? tc('reasonError', { min: REASON_MIN }) : undefined}
          aside={
            <span className="font-mono text-xs text-text-3">
              {trimmed.length}/{REASON_MAX}
            </span>
          }
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
        <TextField
          id="admin-suspend-confirm"
          label={tc('confirm', { slug: org.slug })}
          autoComplete="off"
          spellCheck={false}
          value={confirm}
          error={showErrors && !confirmValid ? tc('confirmError') : undefined}
          onChange={(event) => {
            setConfirm(event.target.value);
          }}
        />
        {error ? (
          <Notice tone="fail">{error === 'conflict' ? t('conflict') : apiErrorText(error)}</Notice>
        ) : null}
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="ghost" onClick={close} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button
            type="submit"
            variant={mode === 'suspend' ? 'danger' : 'primary'}
            loading={busy}
            disabled={!reasonValid || !confirmValid}
          >
            {t('submit')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
