'use client';

import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import type { ReportAdjustmentTarget, ReportView, Verdict } from '@hiremind/shared';
import {
  Button,
  Checkbox,
  Modal,
  Notice,
  SegmentedControl,
  TextArea,
  TextField,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { reportApi } from '@/lib/api/report';
import {
  buildAdjustment,
  formatScore,
  isPartTarget,
  VERDICTS,
  type AdjustError,
} from '@/lib/report/report';

const REASON_MAX = 1000;

/**
 * Ajuste manual de una parte o del veredicto. Motivo obligatorio y `version` del informe en
 * pantalla (concurrencia optimista): ante un 409 se recarga el informe, se explica qué pasó y el
 * diálogo sigue abierto con la versión nueva para revisar y reenviar.
 */
export function AdjustDialog({
  open,
  target,
  view,
  orgId,
  onClose,
  onSaved,
  onConflict,
}: {
  open: boolean;
  target: ReportAdjustmentTarget;
  view: ReportView;
  orgId: string;
  onClose: () => void;
  onSaved: (view: ReportView) => void;
  /** Recarga el informe (y el historial) tras un 409. */
  onConflict: () => Promise<void>;
}) {
  if (!open) return null;
  return (
    <AdjustForm
      key={target}
      target={target}
      view={view}
      orgId={orgId}
      onClose={onClose}
      onSaved={onSaved}
      onConflict={onConflict}
    />
  );
}

function AdjustForm({
  target,
  view,
  orgId,
  onClose,
  onSaved,
  onConflict,
}: {
  target: ReportAdjustmentTarget;
  view: ReportView;
  orgId: string;
  onClose: () => void;
  onSaved: (view: ReportView) => void;
  onConflict: () => Promise<void>;
}) {
  const t = useTranslations('report.adjust');
  const tp = useTranslations('report.parts');
  const tv = useTranslations('report.verdicts');
  const apiErrorText = useApiErrorText();
  const titleId = useId();
  const part = isPartTarget(target) ? view.parts.find((p) => p.key === target) : undefined;

  const [score, setScore] = useState(() =>
    part?.score !== null && part?.score !== undefined ? formatScore(part.score) : '',
  );
  const [revert, setRevert] = useState(false);
  const [verdict, setVerdict] = useState<Verdict | 'revert'>(
    () => view.verdict ?? view.aiVerdict ?? 'HIRE',
  );
  const [reason, setReason] = useState('');
  const [error, setError] = useState<AdjustError | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiErrorCode | null>(null);
  const [conflict, setConflict] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const draft =
      target === 'verdict' ? ({ target, verdict } as const) : ({ target, score, revert } as const);
    const built = buildAdjustment(view, draft, reason);
    if (!built.ok) {
      setError(built.error);
      requestAnimationFrame(() => {
        document
          .getElementById(built.error === 'reason' ? 'adjust-reason' : 'adjust-value-error')
          ?.focus();
      });
      return;
    }
    setError(null);
    setFailure(null);
    setBusy(true);
    try {
      const saved = await reportApi.adjust(orgId, view.interviewId, built.body);
      onSaved(saved);
    } catch (e) {
      const code: ApiErrorCode = isApiError(e) ? e.code : 'internal';
      if (code === 'conflict') {
        setConflict(true);
        await onConflict();
      } else {
        setFailure(code);
      }
    } finally {
      setBusy(false);
    }
  };

  const targetName = target === 'verdict' ? t('verdictTarget') : tp(target);
  const current =
    target === 'verdict'
      ? view.verdict
        ? tv(view.verdict)
        : t('noVerdict')
      : formatScore(part?.score ?? null);
  const system =
    target === 'verdict'
      ? view.aiVerdict
        ? tv(view.aiVerdict)
        : t('noVerdict')
      : formatScore(part?.computedScore ?? null);
  const reasonLength = reason.trim().length;

  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      labelledBy={titleId}
      initialFocus={target === 'verdict' ? 'input[type="radio"]:checked' : '#adjust-score'}
      className="max-w-xl"
    >
      <form onSubmit={(e) => void submit(e)} noValidate>
        <div className="space-y-1 border-b border-border px-6 py-4">
          <p className="label-mono text-amber-text">{t('eyebrow', { version: view.version })}</p>
          <h2 id={titleId} className="font-condensed text-2xl font-semibold">
            {t('title', { target: targetName })}
          </h2>
          <dl className="flex flex-wrap gap-x-6 gap-y-1 pt-1 font-mono text-xs">
            <div className="flex gap-2">
              <dt className="text-text-3">{t('current')}</dt>
              <dd className="tabular-nums">{current}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-text-3">
                {target === 'verdict' ? t('aiValue') : t('systemValue')}
              </dt>
              <dd className="tabular-nums">{system}</dd>
            </div>
          </dl>
        </div>

        <div className="space-y-5 px-6 py-5">
          {conflict ? (
            <Notice tone="warn" label={t('conflictLabel')}>
              {t('conflict', { version: view.version })}
            </Notice>
          ) : null}
          {failure ? (
            <Notice tone="fail">
              {failure === 'rate_limited' ? t('rateLimited') : apiErrorText(failure)}
            </Notice>
          ) : null}

          {target === 'verdict' ? (
            <div className="space-y-3">
              <SegmentedControl
                name="adjust-verdict"
                legend={t('newVerdict')}
                value={verdict}
                onChange={setVerdict}
                options={[
                  ...VERDICTS.map((v) => ({ value: v, label: tv(v) })),
                  ...(view.verdictAdjusted
                    ? [{ value: 'revert' as const, label: t('revertVerdict') }]
                    : []),
                ]}
              />
              <p className="text-xs text-text-3">{t('verdictFree')}</p>
            </div>
          ) : (
            <div className="space-y-3">
              <TextField
                id="adjust-score"
                label={t('newScore')}
                hint={t('scoreHint')}
                inputMode="decimal"
                autoComplete="off"
                value={score}
                disabled={revert}
                error={error === 'score' ? t('errors.score') : undefined}
                onChange={(e) => {
                  setScore(e.target.value);
                  if (error === 'score') setError(null);
                }}
              />
              {part?.adjusted ? (
                <Checkbox
                  id="adjust-revert"
                  label={t('revertScore', { score: formatScore(part.computedScore) })}
                  checked={revert}
                  onChange={(e) => {
                    setRevert(e.currentTarget.checked);
                  }}
                />
              ) : null}
            </div>
          )}

          {error === 'unchanged' ? (
            <p id="adjust-value-error" tabIndex={-1} role="alert" className="text-sm text-fail">
              <span className="label-mono mr-2">✗</span>
              {t('errors.unchanged')}
            </p>
          ) : null}

          <TextArea
            id="adjust-reason"
            label={t('reason')}
            hint={t('reasonHint')}
            required
            aria-required="true"
            rows={4}
            maxLength={REASON_MAX}
            value={reason}
            error={error === 'reason' ? t('errors.reason') : undefined}
            aside={
              <span
                className={
                  reasonLength > 0 && reasonLength < 10
                    ? 'font-mono text-xs text-amber-text'
                    : 'font-mono text-xs text-text-3'
                }
              >
                {reason.length}/{REASON_MAX}
              </span>
            }
            onChange={(e) => {
              setReason(e.target.value);
              if (error === 'reason') setError(null);
            }}
          />
          <p className="text-xs text-text-3">{t('audit')}</p>
        </div>

        <div className="flex flex-wrap justify-end gap-3 border-t border-border px-6 py-4">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button type="submit" loading={busy}>
            {t('save')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
