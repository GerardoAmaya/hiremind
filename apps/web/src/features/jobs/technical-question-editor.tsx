'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_TECHNICAL_INTERVIEW_QUESTIONS,
  TECHNICAL_EXPECTED_POINTS_MAX,
  TECHNICAL_INTERVIEW_MAX_QUESTIONS,
  TECHNICAL_INTERVIEW_MIN_QUESTIONS,
  TECHNICAL_QUESTION_TEXT_MAX,
  TECHNICAL_QUESTION_TEXT_MIN,
  type TechnicalQuestionContext,
} from '@hiremind/shared';
import {
  Button,
  CellBar,
  cn,
  MonoLabel,
  Notice,
  ReorderControls,
  SegmentedControl,
  StatusIndicator,
  TextArea,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { hiringApi } from '@/lib/api/hiring';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import {
  canAddRow,
  emptyRow,
  moveRow,
  questionListProblem,
  questionsFromRows,
  rowProblem,
  rowsFromQuestions,
  type QuestionRow,
} from '@/lib/hiring/technical-questions';

const COUNTS = ['5', '6', '7', '8'] as const;

type Busy = { readonly kind: 'generate' } | { readonly kind: 'regenerate'; readonly key: string };

/**
 * Editor de las preguntas fijas de la entrevista técnica: la IA propone 5 a 8 (con sus puntos
 * esperados) o el reclutador las escribe; se editan, reordenan (botones o Alt+↑/↓ en el asa),
 * borran, agregan y se regenera una sola sin repetir las demás. Las mismas para todos los
 * candidatos de la vacante; los puntos esperados nunca llegan al entrevistador, solo a la
 * evaluación.
 */
export function TechnicalQuestionEditor({
  orgId,
  context,
  rows,
  onChange,
  error,
  locked = false,
}: {
  orgId: string;
  /** Datos de la vacante para la IA; null si el paso 1 todavía no está completo. */
  context: TechnicalQuestionContext | null;
  rows: readonly QuestionRow[];
  onChange: (rows: QuestionRow[]) => void;
  /** El paso no pasó la validación: se marcan las filas con problemas. */
  error?: boolean;
  /** Alguna entrevista ya empezó la ronda técnica: solo lectura. */
  locked?: boolean;
}) {
  const t = useTranslations('jobWizard.technical');
  const apiErrorText = useApiErrorText();
  const [count, setCount] = useState<(typeof COUNTS)[number]>(
    String(DEFAULT_TECHNICAL_INTERVIEW_QUESTIONS) as (typeof COUNTS)[number],
  );
  const [busy, setBusy] = useState<Busy | null>(null);
  const [failure, setFailure] = useState<ApiErrorCode | null>(null);
  const [announce, setAnnounce] = useState('');
  const controller = useRef<AbortController | null>(null);

  // Al salir del editor se cancela la petición en vuelo.
  useEffect(() => () => controller.current?.abort(), []);

  const problem = questionListProblem(rows);
  const n = rows.length;
  const countOk = n >= TECHNICAL_INTERVIEW_MIN_QUESTIONS && n <= TECHNICAL_INTERVIEW_MAX_QUESTIONS;
  const disabled = locked || busy !== null;

  const focusLater = (id: string) => {
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  };

  const request = async <T,>(kind: Busy, call: (signal: AbortSignal) => Promise<T>) => {
    controller.current?.abort();
    const ac = new AbortController();
    controller.current = ac;
    setBusy(kind);
    setFailure(null);
    try {
      return await call(ac.signal);
    } catch (e) {
      if (!ac.signal.aborted) setFailure(isApiError(e) ? e.code : 'internal');
      return null;
    } finally {
      if (controller.current === ac) setBusy(null);
    }
  };

  const generate = async () => {
    if (!context) return;
    const result = await request({ kind: 'generate' }, (signal) =>
      hiringApi.generateTechnicalQuestions(orgId, { job: context, count: Number(count) }, signal),
    );
    if (!result) return;
    const next = rowsFromQuestions(result.questions);
    onChange(next);
    setAnnounce(t('generated', { n: next.length }));
    const first = next[0];
    if (first) focusLater(`tq-text-${first.key}`);
  };

  const regenerate = async (index: number) => {
    const row = rows[index];
    if (!context || !row) return;
    const result = await request({ kind: 'regenerate', key: row.key }, (signal) =>
      hiringApi.regenerateTechnicalQuestion(
        orgId,
        { job: context, questions: questionsFromRows(rows).map(placeholderIfShort), index },
        signal,
      ),
    );
    if (!result) return;
    const next = rows.map((r, i) =>
      i === index
        ? { ...r, text: result.question.text, expectedPoints: result.question.expectedPoints ?? '' }
        : r,
    );
    onChange(next);
    setAnnounce(t('regenerated', { n: index + 1 }));
    focusLater(`tq-text-${row.key}`);
  };

  const update = (index: number, patch: Partial<Omit<QuestionRow, 'key'>>) => {
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const move = (index: number, delta: -1 | 1) => {
    const row = rows[index];
    if (!row) return;
    onChange(moveRow(rows, index, delta));
    setAnnounce(t('moved', { from: index + 1, to: index + 1 + delta }));
    // El foco sigue al botón que se usó (o al otro si la fila llegó a un extremo).
    const target = index + delta;
    const edge =
      target === 0 ? 'down' : target === rows.length - 1 ? 'up' : delta < 0 ? 'up' : 'down';
    focusLater(`tq-${edge}-${row.key}`);
  };

  const remove = (index: number) => {
    const next = rows.filter((_, i) => i !== index);
    onChange(next);
    setAnnounce(t('removed', { n: index + 1 }));
    const neighbour = next[Math.min(index, next.length - 1)];
    focusLater(neighbour ? `tq-text-${neighbour.key}` : 'tq-add');
  };

  const add = () => {
    if (!canAddRow(rows)) return;
    const row = emptyRow();
    onChange([...rows, row]);
    setAnnounce(t('added', { n: rows.length + 1 }));
    focusLater(`tq-text-${row.key}`);
  };

  const failureText =
    failure === 'quota_exceeded' || failure === 'rate_limited'
      ? t('quota')
      : failure
        ? (apiErrorText(failure) ?? t('failed'))
        : null;

  return (
    <div className="space-y-6">
      {locked ? (
        <Notice tone="info" label={t('lockedLabel')}>
          {t('locked')}
        </Notice>
      ) : (
        <div className="space-y-4 border border-border bg-panel p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <MonoLabel className="block text-amber-text">{t('aiLabel')}</MonoLabel>
              <p className="max-w-xl text-sm text-text-2">{t('aiBody')}</p>
            </div>
            {busy?.kind === 'generate' ? (
              <StatusIndicator tone="amber" live label={t('generating')} />
            ) : null}
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
            <SegmentedControl
              name="tq-count"
              legend={t('count')}
              value={count}
              onChange={setCount}
              options={COUNTS.map((value) => ({ value, label: value }))}
            />
            <Button
              variant={n > 0 ? 'outline' : 'primary'}
              onClick={() => void generate()}
              loading={busy?.kind === 'generate'}
              disabled={disabled || !context}
            >
              {n > 0 ? t('replaceAi') : t('generateAi')}
            </Button>
          </div>
          {!context ? <p className="text-xs text-text-3">{t('needsData')}</p> : null}
          {n > 0 && context ? <p className="text-xs text-text-3">{t('replaceHint')}</p> : null}
          {failureText ? (
            <Notice tone="fail" id="tq-failure">
              {failureText}
            </Notice>
          ) : null}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <CellBar
            filled={n}
            cells={TECHNICAL_INTERVIEW_MAX_QUESTIONS}
            tone={countOk ? 'pass' : n === 0 ? 'muted' : 'amber'}
          />
          <p
            id="tq-count-status"
            className={cn(
              'whitespace-nowrap font-mono text-xs tabular-nums',
              countOk ? 'text-pass' : 'text-text-2',
            )}
          >
            {t('countStatus', {
              n,
              min: TECHNICAL_INTERVIEW_MIN_QUESTIONS,
              max: TECHNICAL_INTERVIEW_MAX_QUESTIONS,
            })}
          </p>
        </div>
        <p className="text-xs text-text-3">{t('sameForAll')}</p>
      </div>

      {error && problem ? (
        <Notice tone="fail" id="tq-error">
          {problem.kind === 'count'
            ? t('errors.count', {
                min: TECHNICAL_INTERVIEW_MIN_QUESTIONS,
                max: TECHNICAL_INTERVIEW_MAX_QUESTIONS,
              })
            : problem.kind === 'duplicate'
              ? t('errors.duplicate', { n: problem.first + 1 })
              : t('errors.rows', { n: problem.first + 1 })}
        </Notice>
      ) : null}

      {n === 0 ? (
        <div className="border border-dashed border-border px-5 py-8 text-center">
          <p className="font-medium">{t('emptyTitle')}</p>
          <p className="mt-1 text-sm text-text-2">{t('emptyBody')}</p>
        </div>
      ) : (
        <ol aria-label={t('listLabel')} className="space-y-3">
          {rows.map((row, index) => {
            const rowError = error ? rowProblem(row) : null;
            const textLength = row.text.trim().length;
            const pointsLength = row.expectedPoints.trim().length;
            const regenerating = busy?.kind === 'regenerate' && busy.key === row.key;
            return (
              <li
                key={row.key}
                className={cn(
                  'grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 border bg-panel px-4 py-4',
                  rowError ? 'border-fail' : 'border-border',
                )}
              >
                <div className="flex flex-col items-center gap-2">
                  <span className="font-mono text-xs text-amber-text">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  {locked ? null : (
                    <ReorderControls
                      index={index}
                      count={n}
                      onMove={(delta) => {
                        move(index, delta);
                      }}
                      upLabel={t('moveUp', { n: index + 1 })}
                      downLabel={t('moveDown', { n: index + 1 })}
                      handleLabel={t('handle', { n: index + 1 })}
                      upId={`tq-up-${row.key}`}
                      downId={`tq-down-${row.key}`}
                      disabled={busy !== null}
                      className="flex-col"
                    />
                  )}
                </div>
                <div className="min-w-0 space-y-3">
                  <TextArea
                    id={`tq-text-${row.key}`}
                    label={t('question', { n: index + 1 })}
                    value={row.text}
                    rows={2}
                    maxLength={TECHNICAL_QUESTION_TEXT_MAX}
                    readOnly={locked}
                    disabled={regenerating}
                    error={
                      rowError === 'textShort'
                        ? t('errors.textShort', { min: TECHNICAL_QUESTION_TEXT_MIN })
                        : rowError === 'textLong'
                          ? t('errors.textLong', { max: TECHNICAL_QUESTION_TEXT_MAX })
                          : undefined
                    }
                    aside={
                      <span
                        className={cn(
                          'font-mono text-[0.6875rem] tabular-nums',
                          textLength > 0 && textLength < TECHNICAL_QUESTION_TEXT_MIN
                            ? 'text-fail'
                            : 'text-text-3',
                        )}
                      >
                        {textLength}/{TECHNICAL_QUESTION_TEXT_MAX}
                      </span>
                    }
                    onChange={(event) => {
                      update(index, { text: event.target.value });
                    }}
                  />
                  <TextArea
                    id={`tq-points-${row.key}`}
                    label={t('expectedPoints')}
                    hint={t('expectedPointsHint')}
                    value={row.expectedPoints}
                    rows={2}
                    maxLength={TECHNICAL_EXPECTED_POINTS_MAX}
                    readOnly={locked}
                    disabled={regenerating}
                    error={
                      rowError === 'pointsLong'
                        ? t('errors.pointsLong', { max: TECHNICAL_EXPECTED_POINTS_MAX })
                        : undefined
                    }
                    aside={
                      <span className="font-mono text-[0.6875rem] tabular-nums text-text-3">
                        {pointsLength}/{TECHNICAL_EXPECTED_POINTS_MAX}
                      </span>
                    }
                    onChange={(event) => {
                      update(index, { expectedPoints: event.target.value });
                    }}
                  />
                  {locked ? null : (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void regenerate(index)}
                        loading={regenerating}
                        disabled={disabled || !context}
                        aria-label={t('regenerateN', { n: index + 1 })}
                      >
                        {t('regenerate')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          remove(index);
                        }}
                        disabled={disabled}
                        aria-label={t('removeN', { n: index + 1 })}
                      >
                        {t('remove')}
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {locked ? null : (
        <Button id="tq-add" variant="outline" onClick={add} disabled={disabled || !canAddRow(rows)}>
          + {canAddRow(rows) ? t('add') : t('addMax', { max: TECHNICAL_INTERVIEW_MAX_QUESTIONS })}
        </Button>
      )}

      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
    </div>
  );
}

/**
 * Regenerar exige que cada pregunta de la lista pase el contrato (10+ caracteres). Una fila a medio
 * escribir se manda como un marcador neutro: solo sirve para que la IA no repita las demás.
 */
function placeholderIfShort(q: { text: string; expectedPoints: string | null }) {
  return q.text.length >= TECHNICAL_QUESTION_TEXT_MIN
    ? q
    : { text: '(empty question)', expectedPoints: null };
}
