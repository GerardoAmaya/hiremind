'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Job } from '@hiremind/shared';
import { Button, Notice } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { hiringApi } from '@/lib/api/hiring';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import {
  firstShortProblem,
  shortRowsFromTexts,
  shortTextsFromRows,
  type ShortQuestionRow,
} from '@/lib/hiring/behavioral-questions';
import { technicalContextOf } from '@/lib/hiring/technical-questions';
import { BehavioralQuestionEditor } from './behavioral-question-editor';

/**
 * Ficha de la vacante en modo CHALLENGE: las preguntas técnicas cortas que el reclutador escribió
 * para la ronda conductual (solo lectura) y su edición mientras ninguna entrevista haya empezado.
 * Sin preguntas escritas, el entrevistador las elige a partir del CV (el número va en la ficha).
 */
export function JobBehavioralQuestions({
  orgId,
  job,
  onUpdated,
}: {
  orgId: string;
  job: Job;
  onUpdated: (job: Job) => void;
}) {
  const t = useTranslations('jobDetail.shortQuestions');
  const apiErrorText = useApiErrorText();
  const [rows, setRows] = useState<ShortQuestionRow[] | null>(null);
  const [showError, setShowError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiErrorCode | null>(null);
  const [saved, setSaved] = useState(false);

  const startEdit = () => {
    setRows(shortRowsFromTexts(job.behavioralTechnicalQuestions));
    setShowError(false);
    setError(null);
    setSaved(false);
    requestAnimationFrame(() => document.getElementById('job-short-questions-title')?.focus());
  };

  const save = async () => {
    if (!rows) return;
    if (firstShortProblem(rows) >= 0) {
      setShowError(true);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await hiringApi.updateJob(orgId, job.id, {
        behavioralTechnicalQuestions: shortTextsFromRows(rows),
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
    <section aria-labelledby="job-short-questions-title" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="job-short-questions-title"
          tabIndex={-1}
          className="label-mono text-text-3 focus:outline-none"
        >
          {t('title', { n: job.behavioralTechnicalQuestions.length })}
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
          <BehavioralQuestionEditor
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
      ) : job.behavioralTechnicalQuestions.length === 0 ? (
        <p className="text-sm text-text-2">{t('none', { n: job.technicalQuestions })}</p>
      ) : (
        <>
          <ol className="space-y-2">
            {job.behavioralTechnicalQuestions.map((question, index) => (
              <li key={question} className="flex gap-3 border border-border bg-panel px-4 py-3">
                <span className="font-mono text-xs text-amber-text">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <span className="text-sm text-text-2">{question}</span>
              </li>
            ))}
          </ol>
          {job.evaluationLocked ? <p className="text-xs text-text-3">{t('locked')}</p> : null}
        </>
      )}
    </section>
  );
}
