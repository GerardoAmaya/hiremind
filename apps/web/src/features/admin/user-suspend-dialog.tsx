'use client';

import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import {
  PLATFORM_USER_REASON_MAX,
  PLATFORM_USER_REASON_MIN,
  platformUserSuspendRequestSchema,
  type PlatformUserDetail,
} from '@hiremind/shared';
import { Button, Modal, Notice, TextArea, TextField } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { adminApi } from '@/lib/api/admin';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';

export type UserSuspendMode = 'suspend' | 'reactivate';

/**
 * Suspender o reactivar una cuenta. Dos frenos antes de enviar: un motivo corto obligatorio (en
 * lista blanca, queda en la bitácora) y escribir el correo de la cuenta.
 */
export function UserSuspendDialog({
  mode,
  open,
  user,
  onClose,
  onDone,
}: {
  mode: UserSuspendMode;
  open: boolean;
  user: { id: string; name: string; email: string };
  onClose: () => void;
  onDone: (detail: PlatformUserDetail) => void;
}) {
  const t = useTranslations(`admin.userSuspend.${mode}`);
  const tc = useTranslations('admin.userSuspend');
  const apiErrorText = useApiErrorText();
  const titleId = useId();
  const bodyId = useId();
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<ApiErrorCode | null>(null);

  const parsed = platformUserSuspendRequestSchema.safeParse({ reason });
  const trimmed = reason.trim();
  const confirmValid = confirm.trim().toLowerCase() === user.email.toLowerCase();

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
    if (!parsed.success || !confirmValid) return;
    setBusy(true);
    setError(null);
    const call = mode === 'suspend' ? adminApi.suspendUser : adminApi.reactivateUser;
    call(user.id, parsed.data)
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
          <h2 id={titleId} className="break-words font-condensed text-2xl font-semibold">
            {t('title', { name: user.name })}
          </h2>
          <p id={bodyId} className="text-sm text-text-2">
            {t('body')}
          </p>
        </div>
        <TextArea
          id="admin-user-suspend-reason"
          label={tc('reason')}
          hint={tc('reasonHint', { min: PLATFORM_USER_REASON_MIN, max: PLATFORM_USER_REASON_MAX })}
          rows={3}
          maxLength={PLATFORM_USER_REASON_MAX}
          value={reason}
          error={
            showErrors && !parsed.success
              ? tc('reasonError', { min: PLATFORM_USER_REASON_MIN })
              : undefined
          }
          aside={
            <span className="font-mono text-xs text-text-3">
              {trimmed.length}/{PLATFORM_USER_REASON_MAX}
            </span>
          }
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
        <TextField
          id="admin-user-suspend-confirm"
          label={tc('confirm', { email: user.email })}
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
            disabled={!parsed.success || !confirmValid}
          >
            {t('submit')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
