'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Job } from '@hiremind/shared';
import { Button, MonoLabel, Notice } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { hiringApi } from '@/lib/api/hiring';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import {
  questionListProblem,
  questionsFromRows,
  rowsFromQuestions,
  technicalContextOf,
  type QuestionRow,
} from '@/lib/hiring/technical-questions';
import { TechnicalQuestionEditor } from './technical-question-editor';

/**
 * Ficha de la vacante en modo TECHNICAL_INTERVIEW: las preguntas fijas (con sus puntos esperados,
 * que solo ve la empresa) y su edición mientras ninguna entrevista haya empezado la ronda técnica.
 * Después quedan bloqueadas (la API responde 409) para que todos los candidatos reciban las mismas.
 */
export function JobTechnicalQuestions({
  orgId,
  job,
  onUpdated,
}: {
  orgId: string;
  job: Job;
  onUpdated: (job: Job) => void;
}) {
  const t = useTranslations('jobDetail.technical');
  const apiErrorText = useApiErrorText();
  const [rows, setRows] = useState<QuestionRow[] | null>(null);
  const [showError, setShowError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiErrorCode | null>(null);
  const [saved, setSaved] = useState(false);

  const startEdit = () => {
    setRows(rowsFromQuestions(job.technicalInterviewQuestions));
    setShowError(false);
    setError(null);
    setSaved(false);
    requestAnimationFrame(() => document.getElementById('job-technical-title')?.focus());
  };

  const save = async () => {
    if (!rows) return;
    if (questionListProblem(rows)) {
      setShowError(true);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await hiringApi.updateJob(orgId, job.id, {
        technicalInterviewQuestions: questionsFromRows(rows),
      });
      onUpdated(updated);
      setRows(null);
      setSaved(true);
    } catch (e) {
      setError(isApiError(e) ? e.code : 'internal');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="job-technical-title" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="job-technical-title"
          tabIndex={-1}
          className="label-mono text-text-3 focus:outline-none"
        >
          {t('title', { n: job.technicalInterviewQuestions.length })}
        </h2>
        {rows === null && !job.evaluationLocked ? (
          <Button variant="outline" size="sm" onClick={startEdit}>
            {t('edit')}
          </Button>
        ) : null}
      </div>

      <div aria-live="polite">{saved ? <Notice tone="pass">{t('saved')}</Notice> : null}</div>

      {rows !== null ? (
        <div className="space-y-4">
          <TechnicalQuestionEditor
            orgId={orgId}
            context={technicalContextOf(job)}
            rows={rows}
            onChange={setRows}
            error={showError}
          />
          {error ? (
            <Notice tone="fail">
              {error === 'conflict' ? t('lockedNow') : apiErrorText(error)}
            </Notice>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => void save()} loading={saving}>
              {t('save')}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setRows(null);
              }}
              disabled={saving}
            >
              {t('cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {job.evaluationLocked ? (
            <Notice tone="info" label={t('lockedLabel')}>
              {t('locked')}
            </Notice>
          ) : null}
          <ol className="divide-y divide-border border border-border bg-panel">
            {job.technicalInterviewQuestions.map((q, i) => (
              <li key={i} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 px-4 py-4">
                <span className="font-mono text-xs text-amber-text">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <div className="min-w-0 space-y-2">
                  <p className="font-medium">{q.text}</p>
                  {q.expectedPoints ? (
                    <div className="space-y-1 border-l-2 border-border pl-3">
                      <MonoLabel className="block text-text-3">{t('expectedPoints')}</MonoLabel>
                      <p className="whitespace-pre-wrap text-sm text-text-2">{q.expectedPoints}</p>
                    </div>
                  ) : (
                    <p className="text-xs text-text-3">{t('noExpectedPoints')}</p>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <p className="text-xs text-text-3">{t('privateNote')}</p>
        </>
      )}
    </section>
  );
}
