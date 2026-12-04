'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState, type FormEvent } from 'react';
import {
  DEFAULT_RETENTION_DAYS,
  RETENTION_MAX_DAYS,
  RETENTION_MIN_DAYS,
  type PrivacySettings,
} from '@hiremind/shared';
import { Button, Checkbox, Notice, SaveIndicator, Skeleton, TextField } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { reportApi } from '@/lib/api/report';
import { parseRetentionDays } from '@/lib/report/report';

type Load =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly code: ApiErrorCode }
  | { readonly status: 'ready'; readonly saved: PrivacySettings };

/**
 * Privacidad de la empresa (solo OWNER: el PUT es exclusivo del dueño): días de retención de
 * grabaciones, transcripciones y CV, y si el candidato ve un resumen amable al cerrar.
 */
export function PrivacySettingsForm({ orgId }: { orgId: string }) {
  const t = useTranslations('app.privacySettings');
  const apiErrorText = useApiErrorText();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [days, setDays] = useState(String(DEFAULT_RETENTION_DAYS));
  const [feedback, setFeedback] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [save, setSave] = useState<{
    state: 'idle' | 'saving' | 'saved' | 'error';
    code?: ApiErrorCode;
  }>({
    state: 'idle',
  });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    reportApi
      .privacy(orgId, controller.signal)
      .then((s) => {
        setLoad({ status: 'ready', saved: s });
        setDays(String(s.retentionDays));
        setFeedback(s.candidateFeedback);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({ status: 'error', code: isApiError(error) ? error.code : 'internal' });
      });
    return () => {
      controller.abort();
    };
  }, [orgId, nonce]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (load.status !== 'ready') return;
    const retentionDays = parseRetentionDays(days);
    if (retentionDays === null) {
      setInvalid(true);
      document.getElementById('privacy-retention')?.focus();
      return;
    }
    setInvalid(false);
    setSave({ state: 'saving' });
    try {
      const saved = await reportApi.savePrivacy(orgId, {
        retentionDays,
        candidateFeedback: feedback,
      });
      setLoad({ status: 'ready', saved });
      setDays(String(saved.retentionDays));
      setFeedback(saved.candidateFeedback);
      setSave({ state: 'saved' });
    } catch (error) {
      setSave({ state: 'error', code: isApiError(error) ? error.code : 'internal' });
    }
  };

  const dirty =
    load.status === 'ready' &&
    (days !== String(load.saved.retentionDays) || feedback !== load.saved.candidateFeedback);

  return (
    <section aria-labelledby="privacy-settings-title" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 id="privacy-settings-title" className="label-mono text-text-3">
          {t('title')}
        </h3>
        {save.state !== 'idle' ? (
          <SaveIndicator
            state={save.state}
            label={
              save.state === 'saving'
                ? t('saving')
                : save.state === 'saved'
                  ? t('saved')
                  : (apiErrorText(save.code ?? 'internal') ?? t('retry'))
            }
          />
        ) : null}
      </div>
      {load.status === 'loading' ? (
        <Skeleton className="h-32" />
      ) : load.status === 'error' ? (
        <div className="space-y-3">
          <Notice tone="fail">{apiErrorText(load.code)}</Notice>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setLoad({ status: 'loading' });
              setNonce((n) => n + 1);
            }}
          >
            {t('retry')}
          </Button>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={(e) => void submit(e)} noValidate>
          <TextField
            id="privacy-retention"
            label={t('retention')}
            hint={t('retentionHint', { min: RETENTION_MIN_DAYS, max: RETENTION_MAX_DAYS })}
            type="number"
            inputMode="numeric"
            min={RETENTION_MIN_DAYS}
            max={RETENTION_MAX_DAYS}
            step={1}
            value={days}
            error={
              invalid
                ? t('retentionInvalid', { min: RETENTION_MIN_DAYS, max: RETENTION_MAX_DAYS })
                : undefined
            }
            trailing={
              <span className="pr-3 font-mono text-xs text-code-foreground/60">{t('days')}</span>
            }
            onChange={(e) => {
              setDays(e.target.value);
              setInvalid(false);
              setSave({ state: 'idle' });
            }}
          />
          <Checkbox
            id="privacy-candidate-feedback"
            label={t('candidateFeedback')}
            detail={t('candidateFeedbackDetail')}
            checked={feedback}
            onChange={(e) => {
              setFeedback(e.currentTarget.checked);
              setSave({ state: 'idle' });
            }}
          />
          <Button type="submit" size="sm" loading={save.state === 'saving'} disabled={!dirty}>
            {t('save')}
          </Button>
        </form>
      )}
    </section>
  );
}
