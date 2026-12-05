'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import {
  DECISION_REASON_MAX,
  decisionAllowed,
  isTerminalStatus,
  type Interview,
  type InterviewDecisionInput,
} from '@hiremind/shared';
import { Button, Checkbox, ConfirmDialog, TextArea } from '@hiremind/ui';
import { useSession } from '@/features/shell/session-context';
import { hiringApi } from '@/lib/api/hiring';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';

export { DecisionChip } from './decision-chip';

type Dialog = 'discard' | 'advance' | 'hire' | 'undo' | null;
export type DecisionAction = 'discarded' | 'advanced' | 'hired' | 'undone';

const ACTION_OF = {
  discard: 'discarded',
  advance: 'advanced',
  hire: 'hired',
  undo: 'undone',
} as const satisfies Record<Exclude<Dialog, null>, DecisionAction>;

/**
 * Acciones de decisión: "Avanzar", "Contratar" y "Descartar" (cada una con motivo interno
 * opcional) y "Deshacer" (vuelve a sin decisión). Los botones siguen las mismas reglas que la API
 * (decisionAllowed): desde Contratado o Descartado solo se deshace; contratar, con la evaluación
 * terminada; avanzar, con el proceso empezado y vivo. Descartar una entrevista en curso también la
 * cancela; contratar pide confirmación. Ninguna acción avisa al candidato salvo "Notificar" en el
 * descarte. Cada pedido manda la decisión que se veía (`expectedDecision`): si otro reclutador
 * decidió antes, la API responde 409 en vez de actuar sobre otra decisión.
 */
export function DecisionActions({
  interview,
  onChange,
  onError,
  size = 'sm',
  density = 'full',
  showHint = false,
}: {
  interview: Pick<Interview, 'id' | 'candidateName' | 'status' | 'decision'>;
  onChange: (updated: Interview, action: DecisionAction) => void;
  onError: (code: ApiErrorCode) => void;
  size?: 'sm' | 'md';
  /**
   * `compact` (tablas): "Contratar" va con contorno para no repetir un botón principal por fila;
   * la acción de peso queda en el detalle de la entrevista.
   */
  density?: 'full' | 'compact';
  /** Explica cuándo se habilita "Contratar" (solo en el detalle, donde hay espacio). */
  showHint?: boolean;
}) {
  const t = useTranslations('decisions');
  const { organization } = useSession();
  const formId = useId();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [notify, setNotify] = useState(false);
  const { decision, status, candidateName: name } = interview;
  const cancels = !isTerminalStatus(status);
  const tooLong = reason.trim().length > DECISION_REASON_MAX;
  const canAdvance = decisionAllowed(decision, 'ADVANCED', status);
  const canHire = decisionAllowed(decision, 'HIRED', status);
  const canDiscard = decisionAllowed(decision, 'REJECTED', status);
  const canUndo = decisionAllowed(decision, 'PENDING', status);
  // Contratar existe pero aún no aplica: se explica en vez de esconderlo sin más.
  const hireLater = showHint && !canHire && (decision === 'PENDING' || decision === 'ADVANCED');

  // El botón que abrió el diálogo suele desaparecer tras decidir (p. ej. "Avanzar" tras avanzar):
  // el foco vuelve al primer botón que quede, no al <body>.
  const groupRef = useRef<HTMLSpanElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current || dialog !== null) return;
    refocus.current = false;
    groupRef.current?.querySelector<HTMLElement>('button')?.focus();
  }, [dialog, decision]);

  const close = () => {
    setDialog(null);
    setReason('');
    setNotify(false);
  };

  const body = (current: Exclude<Dialog, null>): InterviewDecisionInput => {
    const expected = { expectedDecision: decision };
    if (current === 'undo') return { decision: 'PENDING', ...expected };
    const trimmed = reason.trim();
    const withReason = trimmed ? { reason: trimmed } : {};
    if (current === 'discard') {
      return { decision: 'REJECTED', ...withReason, notifyCandidate: notify, ...expected };
    }
    return { decision: current === 'hire' ? 'HIRED' : 'ADVANCED', ...withReason, ...expected };
  };

  const submit = async () => {
    if (dialog === null || tooLong) return;
    setBusy(true);
    try {
      const updated = await hiringApi.decideInterview(organization.id, interview.id, body(dialog));
      onChange(updated, ACTION_OF[dialog]);
      refocus.current = true;
    } catch (error) {
      onError(isApiError(error) ? error.code : 'internal');
    } finally {
      setBusy(false);
      close();
    }
  };

  const reasonField = (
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
  );

  return (
    <>
      <span ref={groupRef} className="contents">
        {canAdvance ? (
          <Button
            variant="outline"
            size={size}
            aria-label={t('advanceFor', { name })}
            onClick={() => {
              setDialog('advance');
            }}
          >
            {t('advance')}
          </Button>
        ) : null}
        {canHire ? (
          <Button
            variant={density === 'compact' ? 'outline' : 'primary'}
            size={size}
            aria-label={t('hireFor', { name })}
            onClick={() => {
              setDialog('hire');
            }}
          >
            {t('hire')}
          </Button>
        ) : null}
        {canDiscard ? (
          <Button
            variant="danger"
            size={size}
            aria-label={t('discardFor', { name })}
            onClick={() => {
              setDialog('discard');
            }}
          >
            {t('discard')}
          </Button>
        ) : null}
        {canUndo ? (
          <Button
            variant="outline"
            size={size}
            aria-label={
              decision === 'REJECTED' ? t('undoFor', { name }) : t('undoDecisionFor', { name })
            }
            onClick={() => {
              setDialog('undo');
            }}
          >
            {t('undo')}
          </Button>
        ) : null}
      </span>
      {hireLater ? (
        <span className="max-w-56 text-xs leading-5 text-text-3">
          {t('hireAvailableWhenCompleted')}
        </span>
      ) : null}

      <ConfirmDialog
        open={dialog === 'advance'}
        busy={busy}
        title={t('advanceTitle', { name })}
        confirmLabel={t('advanceConfirm')}
        cancelLabel={t('back')}
        onCancel={close}
        onConfirm={() => void submit()}
      >
        <div className="space-y-4 text-left">
          <p>{t('advanceBody')}</p>
          {reasonField}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'hire'}
        busy={busy}
        title={t('hireTitle', { name })}
        confirmLabel={t('hireConfirm')}
        cancelLabel={t('back')}
        onCancel={close}
        onConfirm={() => void submit()}
      >
        <div className="space-y-4 text-left">
          <p>{t('hireBody')}</p>
          {reasonField}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'discard'}
        busy={busy}
        tone="danger"
        title={t('discardTitle', { name })}
        confirmLabel={t('discardConfirm')}
        cancelLabel={t('back')}
        onCancel={close}
        onConfirm={() => void submit()}
      >
        <div className="space-y-4 text-left">
          <p>{cancels ? t('discardBodyCancels') : t('discardBody')}</p>
          {reasonField}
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
        title={
          decision === 'REJECTED' ? t('undoTitle', { name }) : t('undoDecisionTitle', { name })
        }
        confirmLabel={t('undoConfirm')}
        cancelLabel={t('back')}
        onCancel={close}
        onConfirm={() => void submit()}
      >
        {status === 'CANCELLED' ? t('undoBodyCancelled') : t('undoBody')}
      </ConfirmDialog>
    </>
  );
}
