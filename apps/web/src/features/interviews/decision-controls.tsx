'use client';

import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import {
  DECISION_REASON_MAX,
  isTerminalStatus,
  type HiringDecision,
  type Interview,
} from '@hiremind/shared';
import { Button, Checkbox, ConfirmDialog, StatusChip, TextArea } from '@hiremind/ui';
import { useSession } from '@/features/shell/session-context';
import { hiringApi } from '@/lib/api/hiring';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { decisionTone } from '@/lib/hiring/status';

/** Chip de decisión: texto siempre visible, el color solo acompaña. */
export function DecisionChip({
  decision,
  className,
}: {
  decision: HiringDecision;
  className?: string;
}) {
  const t = useTranslations('decisions');
  return (
    <StatusChip
      tone={decisionTone(decision)}
      label={t(`labels.${decision}`)}
      className={className}
    />
  );
}

type Dialog = 'discard' | 'undo' | null;

/**
 * Acciones "Descartar" (con motivo interno opcional y aviso opcional al candidato) y "Deshacer".
 * Descartar una entrevista en curso también la cancela: el diálogo lo advierte antes de confirmar.
 */
export function DecisionActions({
  interview,
  onChange,
  onError,
  size = 'sm',
}: {
  interview: Pick<Interview, 'id' | 'candidateName' | 'status' | 'decision'>;
  onChange: (updated: Interview, action: 'discarded' | 'undone') => void;
  onError: (code: ApiErrorCode) => void;
  size?: 'sm' | 'md';
}) {
  const t = useTranslations('decisions');
  const { organization } = useSession();
  const formId = useId();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [notify, setNotify] = useState(false);
  const discarded = interview.decision === 'REJECTED';
  const cancels = !isTerminalStatus(interview.status);
  const tooLong = reason.trim().length > DECISION_REASON_MAX;

  const close = () => {
    setDialog(null);
    setReason('');
    setNotify(false);
  };

  const submit = async () => {
    if (dialog === null || tooLong) return;
    setBusy(true);
    try {
      const trimmed = reason.trim();
      const updated = await hiringApi.decideInterview(
        organization.id,
        interview.id,
        dialog === 'discard'
          ? {
              decision: 'REJECTED',
              ...(trimmed ? { reason: trimmed } : {}),
              notifyCandidate: notify,
            }
          : { decision: 'PENDING' },
      );
      onChange(updated, dialog === 'discard' ? 'discarded' : 'undone');
    } catch (error) {
      onError(isApiError(error) ? error.code : 'internal');
    } finally {
      setBusy(false);
      close();
    }
  };

  return (
    <>
      {discarded ? (
        <Button
          variant="outline"
          size={size}
          aria-label={t('undoFor', { name: interview.candidateName })}
          onClick={() => {
            setDialog('undo');
          }}
        >
          {t('undo')}
        </Button>
      ) : (
        <Button
          variant="danger"
          size={size}
          aria-label={t('discardFor', { name: interview.candidateName })}
          onClick={() => {
            setDialog('discard');
          }}
        >
          {t('discard')}
        </Button>
      )}

      <ConfirmDialog
        open={dialog === 'discard'}
        busy={busy}
        tone="danger"
        title={t('discardTitle', { name: interview.candidateName })}
        confirmLabel={t('discardConfirm')}
        cancelLabel={t('back')}
        onCancel={close}
        onConfirm={() => void submit()}
      >
        <div className="space-y-4 text-left">
          <p>{cancels ? t('discardBodyCancels') : t('discardBody')}</p>
          <TextArea
            id={`${formId}-reason`}
            label={t('reasonLabel')}
            hint={t('reasonHint')}
            rows={3}
            maxLength={DECISION_REASON_MAX}
            value={reason}
            error={tooLong ? t('reasonTooLong', { max: DECISION_REASON_MAX }) : undefined}
            aside={
              <span className="font-mono text-xs tabular-nums text-text-3">
                {reason.trim().length}/{DECISION_REASON_MAX}
              </span>
            }
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
          <Checkbox
            id={`${formId}-notify`}
            label={t('notifyLabel')}
            detail={t('notifyDetail')}
            checked={notify}
            onChange={(event) => {
              setNotify(event.target.checked);
            }}
          />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'undo'}
        busy={busy}
        title={t('undoTitle', { name: interview.candidateName })}
        confirmLabel={t('undoConfirm')}
        cancelLabel={t('back')}
        onCancel={close}
        onConfirm={() => void submit()}
      >
        {interview.status === 'CANCELLED' ? t('undoBodyCancelled') : t('undoBody')}
      </ConfirmDialog>
    </>
  );
}
