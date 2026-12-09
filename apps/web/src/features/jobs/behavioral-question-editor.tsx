'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  BEHAVIORAL_QUESTION_TEXT_MAX,
  BEHAVIORAL_QUESTION_TEXT_MIN,
  TECHNICAL_QUESTIONS_MAX,
  type TechnicalQuestionContext,
} from '@hiremind/shared';
import { Button, CellBar, cn, MonoLabel, Notice, ReorderControls, TextArea } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { hiringApi } from '@/lib/api/hiring';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import {
  canAddShortRow,
  emptyShortRow,
  shortRowProblem,
  shortRowsFromTexts,
  shortTextsFromRows,
  type ShortQuestionRow,
} from '@/lib/hiring/behavioral-questions';

type Busy = { readonly kind: 'generate' } | { readonly kind: 'regenerate'; readonly key: string };

/**
 * Editor OPCIONAL de las preguntas técnicas cortas de la ronda conductual (0 a 3). El reclutador las
 * escribe o las redacta con IA a partir de la vacante; se reordenan (botones o Alt+↑/↓ en el asa),
 * borran, agregan y se regenera una sola. Vacío = el entrevistador elige las preguntas a partir del
 * CV del candidato. Con preguntas escritas, todos los candidatos reciben exactamente esas.
 */
export function BehavioralQuestionEditor({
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
  rows: readonly ShortQuestionRow[];
  onChange: (rows: ShortQuestionRow[]) => void;
  /** El paso no pasó la validación: se marcan las filas con problemas. */
  error?: boolean;
  /** Alguna entrevista ya empezó: solo lectura. */
  locked?: boolean;
}) {
  const t = useTranslations('jobWizard.shortQuestions');
  const apiErrorText = useApiErrorText();
  const [busy, setBusy] = useState<Busy | null>(null);
  const [failure, setFailure] = useState<ApiErrorCode | null>(null);
  const [announce, setAnnounce] = useState('');
  const controller = useRef<AbortController | null>(null);

  // Al salir del editor se cancela la petición en vuelo.
  useEffect(() => () => controller.current?.abort(), []);

  const n = rows.length;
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
    const count = Math.max(1, Math.min(TECHNICAL_QUESTIONS_MAX, n === 0 ? 2 : n));
    const result = await request({ kind: 'generate' }, (signal) =>
      hiringApi.generateBehavioralQuestions(orgId, { job: context, count }, signal),
    );
    if (!result) return;
    const next = shortRowsFromTexts(result.questions);
    onChange(next);
    setAnnounce(t('generated', { n: next.length }));
    const first = next[0];
    if (first) focusLater(`sq-text-${first.key}`);
  };

  const regenerate = async (index: number) => {
    const row = rows[index];
    if (!context || !row) return;
    const result = await request({ kind: 'regenerate', key: row.key }, (signal) =>
      hiringApi.regenerateBehavioralQuestion(
        orgId,
        { job: context, questions: shortTextsFromRows(rows).map(placeholderIfShort), index },
        signal,
      ),
    );
    if (!result) return;
    onChange(rows.map((r, i) => (i === index ? { ...r, text: result.question } : r)));
    setAnnounce(t('regenerated', { n: index + 1 }));
    focusLater(`sq-text-${row.key}`);
  };

  const move = (index: number, delta: -1 | 1) => {
    const row = rows[index];
    if (!row) return;
    const swapped = [...rows];
    const target = index + delta;
    const other = swapped[target];
    if (!other) return;
    swapped[target] = row;
    swapped[index] = other;
    onChange(swapped);
    setAnnounce(t('moved', { from: index + 1, to: index + 1 + delta }));
    const edge =
      target === 0 ? 'down' : target === rows.length - 1 ? 'up' : delta < 0 ? 'up' : 'down';
    focusLater(`sq-${edge}-${row.key}`);
  };

  const remove = (index: number) => {
    const next = rows.filter((_, i) => i !== index);
    onChange(next);
    setAnnounce(t('removed', { n: index + 1 }));
    const neighbour = next[Math.min(index, next.length - 1)];
    focusLater(neighbour ? `sq-text-${neighbour.key}` : 'sq-add');
  };

  const add = () => {
    if (!canAddShortRow(rows)) return;
    const row = emptyShortRow();
    onChange([...rows, row]);
    setAnnounce(t('added', { n: rows.length + 1 }));
    focusLater(`sq-text-${row.key}`);
  };

  const failureText =
    failure === 'quota_exceeded' || failure === 'rate_limited'
      ? t('quota')
      : failure
        ? (apiErrorText(failure) ?? t('failed'))
        : null;

  return (
    <div className="max-w-2xl space-y-4">
      <div className="space-y-1">
        <MonoLabel className="block text-amber-text">{t('label')}</MonoLabel>
        <p className="text-sm text-text-2">{t('hint')}</p>
      </div>

      {locked ? (
        <Notice tone="info" label={t('lockedLabel')}>
          {t('locked')}
        </Notice>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant={n > 0 ? 'outline' : 'primary'}
            size="sm"
            onClick={() => void generate()}
            loading={busy?.kind === 'generate'}
            disabled={disabled || !context}
          >
            {n > 0 ? t('replaceAi') : t('generateAi')}
          </Button>
          <div className="flex items-center gap-3">
            <CellBar filled={n} cells={TECHNICAL_QUESTIONS_MAX} tone={n === 0 ? 'muted' : 'pass'} />
            <p className="whitespace-nowrap font-mono text-xs tabular-nums text-text-2">
              {t('counter', { n, max: TECHNICAL_QUESTIONS_MAX })}
            </p>
          </div>
          {!context ? <p className="text-xs text-text-3">{t('needsData')}</p> : null}
        </div>
      )}

      {failureText ? (
        <Notice tone="fail" id="sq-failure">
          {failureText}
        </Notice>
      ) : null}

      {n > 0 ? (
        <ol aria-label={t('listLabel')} className="space-y-3">
          {rows.map((row, index) => {
            const problem = error ? shortRowProblem(row) : null;
            const length = row.text.trim().length;
            const regenerating = busy?.kind === 'regenerate' && busy.key === row.key;
            return (
              <li
                key={row.key}
                className={cn(
                  'grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 border bg-panel px-4 py-4',
                  problem ? 'border-fail' : 'border-border',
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
                      upId={`sq-up-${row.key}`}
                      downId={`sq-down-${row.key}`}
                      disabled={busy !== null}
                      className="flex-col"
                    />
                  )}
                </div>
                <div className="min-w-0 space-y-3">
                  <TextArea
                    id={`sq-text-${row.key}`}
                    label={t('question', { n: index + 1 })}
                    value={row.text}
                    rows={2}
                    maxLength={BEHAVIORAL_QUESTION_TEXT_MAX}
                    readOnly={locked}
                    disabled={regenerating}
                    error={
                      problem === 'textShort'
                        ? t('errors.textShort', { min: BEHAVIORAL_QUESTION_TEXT_MIN })
                        : problem === 'textLong'
                          ? t('errors.textLong', { max: BEHAVIORAL_QUESTION_TEXT_MAX })
                          : problem === 'invalid'
                            ? t('errors.invalid')
                            : undefined
                    }
                    aside={
                      <span
                        className={cn(
                          'font-mono text-[0.6875rem] tabular-nums',
                          length > 0 && length < BEHAVIORAL_QUESTION_TEXT_MIN
                            ? 'text-fail'
                            : 'text-text-3',
                        )}
                      >
                        {length}/{BEHAVIORAL_QUESTION_TEXT_MAX}
                      </span>
                    }
                    onChange={(event) => {
                      onChange(
                        rows.map((r, i) => (i === index ? { ...r, text: event.target.value } : r)),
                      );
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
      ) : null}

      {locked ? null : (
        <Button
          id="sq-add"
          variant="outline"
          size="sm"
          onClick={add}
          disabled={disabled || !canAddShortRow(rows)}
        >
          + {canAddShortRow(rows) ? t('add') : t('addMax', { max: TECHNICAL_QUESTIONS_MAX })}
        </Button>
      )}

      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
    </div>
  );
}

/** Una fila a medio escribir se manda como un marcador neutro: solo evita que la IA repita las demás. */
function placeholderIfShort(text: string): string {
  return text.length >= BEHAVIORAL_QUESTION_TEXT_MIN ? text : '(empty question)';
}
