'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useState, type FormEvent } from 'react';
import type { CandidateFeedbackView, DataDeletionStatus } from '@hiremind/shared';
import { Button, MonoLabel, Notice, Skeleton, TextField } from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { candidateClosingApi } from '@/lib/api/report';

/**
 * Resumen para el candidato (si la empresa lo activó): fortalezas y áreas de crecimiento cortas y
 * amables. Sin números, veredicto ni lenguaje interno; si no está disponible, no se muestra nada.
 */
export function CandidateFeedbackPanel() {
  const t = useTranslations('candidate.closing.feedback');
  const [view, setView] = useState<CandidateFeedbackView | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    candidateClosingApi
      .feedback(controller.signal)
      .then(setView)
      .catch(() => {
        // Sin resumen (o sin red): la pantalla de cierre sigue completa sin él.
      });
    return () => {
      controller.abort();
    };
  }, []);

  if (!view || view.state === 'unavailable') return null;
  if (view.state === 'preparing' || !view.feedback) {
    return (
      <section
        aria-labelledby="feedback-title"
        className="space-y-2 border border-border bg-panel p-5"
      >
        <h2 id="feedback-title" className="font-condensed text-xl font-medium">
          {t('title')}
        </h2>
        <p role="status" className="text-sm text-text-2">
          {t('preparing')}
        </p>
      </section>
    );
  }
  const { feedback } = view;
  return (
    <section
      aria-labelledby="feedback-title"
      lang={feedback.language}
      className="space-y-5 border border-border bg-panel p-5 sm:p-6"
    >
      <div className="space-y-1">
        <MonoLabel className="block text-candidate">{t('eyebrow')}</MonoLabel>
        <h2 id="feedback-title" className="font-condensed text-2xl font-semibold">
          {t('title')}
        </h2>
      </div>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <FeedbackColumn title={t('strengths')} items={feedback.strengths} mark="+" />
        <FeedbackColumn title={t('growth')} items={feedback.growthAreas} mark="→" />
      </div>
      <p className="whitespace-pre-wrap break-words border-t border-border pt-4 leading-7 text-text-2">
        {feedback.closing}
      </p>
    </section>
  );
}

function FeedbackColumn({
  title,
  items,
  mark,
}: {
  title: string;
  items: readonly string[];
  mark: string;
}) {
  return (
    <div className="space-y-2">
      <h3 className="label-mono text-text-3">{title}</h3>
      <ul className="space-y-2">
        {items.map((item, i) => (
          <li key={i} className="flex gap-2 text-sm leading-6">
            <span aria-hidden className="font-mono text-candidate">
              {mark}
            </span>
            <span className="min-w-0 break-words">{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Deletion =
  | { readonly status: 'closed' }
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly code: ApiErrorCode }
  | { readonly status: 'ready'; readonly data: DataDeletionStatus };

/**
 * "Borrar mis datos": explica qué se borra y qué no, pide escribir la palabra de confirmación y
 * muestra el estado final. Idempotente: si ya se pidió, solo se ve el estado.
 */
export function DataDeletionPanel() {
  const t = useTranslations('candidate.closing.deletion');
  const dates = useDateFormat();
  const inputId = useId();
  const [state, setState] = useState<Deletion>({ status: 'closed' });
  const [typed, setTyped] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiErrorCode | null>(null);
  const word = t('confirmWord');

  const open = async () => {
    setState({ status: 'loading' });
    try {
      const data = await candidateClosingApi.deletionStatus();
      setState({ status: 'ready', data });
      requestAnimationFrame(() => document.getElementById('deletion-title')?.focus());
    } catch (error) {
      setState({ status: 'error', code: isApiError(error) ? error.code : 'internal' });
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (typed.trim() !== word) {
      setMismatch(true);
      document.getElementById(inputId)?.focus();
      return;
    }
    setMismatch(false);
    setFailure(null);
    setBusy(true);
    try {
      const data = await candidateClosingApi.requestDeletion();
      setState({ status: 'ready', data });
      requestAnimationFrame(() => document.getElementById('deletion-title')?.focus());
    } catch (error) {
      setFailure(isApiError(error) ? error.code : 'internal');
    } finally {
      setBusy(false);
    }
  };

  if (state.status === 'closed') {
    return (
      <section aria-labelledby="deletion-entry" className="space-y-2 border-t border-border pt-6">
        <h2 id="deletion-entry" className="label-mono text-text-3">
          {t('entryTitle')}
        </h2>
        <p className="text-sm text-text-2">{t('entryBody')}</p>
        <Button variant="ghost" size="sm" onClick={() => void open()}>
          {t('open')}
        </Button>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="deletion-title"
      className="space-y-4 border border-border bg-panel p-5"
    >
      <h2
        id="deletion-title"
        tabIndex={-1}
        className="font-condensed text-2xl font-semibold focus:outline-none"
      >
        {t('title')}
      </h2>
      {state.status === 'loading' ? (
        <div aria-busy="true">
          <p role="status" className="sr-only">
            {t('loading')}
          </p>
          <Skeleton className="h-24" />
        </div>
      ) : state.status === 'error' ? (
        <div className="space-y-3">
          <Notice tone="fail">{t(state.code === 'rate_limited' ? 'rateLimited' : 'error')}</Notice>
          <Button variant="outline" size="sm" onClick={() => void open()}>
            {t('retry')}
          </Button>
        </div>
      ) : state.data.state !== 'none' ? (
        <div role="status" className="space-y-2">
          <p className="label-mono text-pass">✓ {t(`state.${state.data.state}.label`)}</p>
          <p className="text-text-2">
            {t(`state.${state.data.state}.body`, {
              at: dates.date(
                state.data.completedAt ?? state.data.requestedAt ?? new Date().toISOString(),
              ),
            })}
          </p>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={(e) => void submit(e)} noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <p className="label-mono text-fail">{t('removedTitle')}</p>
              <ul className="space-y-1 text-sm text-text-2">
                {(['recordings', 'transcripts', 'cv', 'files'] as const).map((k) => (
                  <li key={k} className="flex gap-2">
                    <span aria-hidden className="font-mono text-fail">
                      ✗
                    </span>
                    {t(`removed.${k}`)}
                  </li>
                ))}
              </ul>
            </div>
            <div className="space-y-2">
              <p className="label-mono text-text-3">{t('keptTitle')}</p>
              <p className="text-sm text-text-2">{t('kept')}</p>
            </div>
          </div>
          <Notice tone="warn" label={t('warnLabel')}>
            {t('warning')}
          </Notice>
          {failure ? (
            <Notice tone="fail">{t(failure === 'rate_limited' ? 'rateLimited' : 'error')}</Notice>
          ) : null}
          <TextField
            id={inputId}
            label={t('confirmLabel', { word })}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={typed}
            error={mismatch ? t('mismatch', { word }) : undefined}
            onChange={(e) => {
              setTyped(e.target.value);
              setMismatch(false);
            }}
          />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" variant="danger" loading={busy}>
              {t('submit')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setState({ status: 'closed' });
                setTyped('');
              }}
            >
              {t('cancel')}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
