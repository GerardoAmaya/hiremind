'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, Checkbox, Notice, SaveIndicator, Skeleton, type SaveState } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { gradingApi } from '@/lib/api/grading';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';

type Load =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly code: ApiErrorCode }
  | { readonly status: 'ready'; readonly postReviewToPr: boolean };

/**
 * Ajustes de calificación (solo OWNER: el PUT es exclusivo del dueño). Por ahora un interruptor:
 * publicar el code review con IA como PR con comentarios en el repo del candidato. Se guarda al
 * cambiar; si falla, vuelve al valor anterior.
 */
export function GradingSettingsForm({ orgId }: { orgId: string }) {
  const t = useTranslations('app.gradingSettings');
  const apiErrorText = useApiErrorText();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [save, setSave] = useState<{ state: SaveState; code?: ApiErrorCode }>({ state: 'idle' });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    gradingApi
      .settings(orgId, controller.signal)
      .then((s) => {
        setLoad({ status: 'ready', postReviewToPr: s.postReviewToPr });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({ status: 'error', code: isApiError(error) ? error.code : 'internal' });
      });
    return () => {
      controller.abort();
    };
  }, [orgId, nonce]);

  const toggle = async (next: boolean) => {
    if (load.status !== 'ready') return;
    const previous = load.postReviewToPr;
    setLoad({ status: 'ready', postReviewToPr: next });
    setSave({ state: 'saving' });
    try {
      const saved = await gradingApi.saveSettings(orgId, { postReviewToPr: next });
      setLoad({ status: 'ready', postReviewToPr: saved.postReviewToPr });
      setSave({ state: 'saved' });
    } catch (error) {
      setLoad({ status: 'ready', postReviewToPr: previous });
      setSave({ state: 'error', code: isApiError(error) ? error.code : 'internal' });
    }
  };

  return (
    <section aria-labelledby="grading-settings-title" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 id="grading-settings-title" className="label-mono text-text-3">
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
        <Skeleton className="h-12" />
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
        <Checkbox
          id="grading-post-review-to-pr"
          label={t('postReviewToPr')}
          detail={t('postReviewToPrDetail')}
          checked={load.postReviewToPr}
          disabled={save.state === 'saving'}
          onChange={(event) => {
            void toggle(event.currentTarget.checked);
          }}
        />
      )}
    </section>
  );
}
