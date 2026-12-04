'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { DefenseBankView, DefenseQuestion } from '@hiremind/shared';
import {
  Button,
  CodeExcerpt,
  ConfirmDialog,
  MonoLabel,
  Notice,
  QuoteChip,
  StatusChip,
  Tag,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useDateFormat } from '@/features/shell/format';
import { defenseApi } from '@/lib/api/defense';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import {
  bankTone,
  groupQuestions,
  kindTone,
  linesLabel,
  shouldPollBank,
} from '@/lib/defense/detail';

/**
 * Banco de preguntas de la defensa (solo reclutador): las 3 elegidas en orden de la llamada, las
 * alternas y las descartadas con su motivo. Cada una con su ancla verificada (código o sección de
 * la entrega), puntos clave esperados y repreguntas. Todo el texto de la IA se pinta como texto.
 */
export function DefenseBank({
  bank,
  orgId,
  interviewId,
  onReplaced,
}: {
  bank: DefenseBankView;
  orgId: string;
  interviewId: string;
  onReplaced: (bank: DefenseBankView) => void;
}) {
  const t = useTranslations('interviewDetail.defense.bank');
  const apiErrorText = useApiErrorText();
  const dates = useDateFormat();
  const [confirming, setConfirming] = useState(false);
  const [regen, setRegen] = useState<'idle' | 'busy' | ApiErrorCode>('idle');
  const groups = groupQuestions(bank.questions);
  const generating = shouldPollBank(bank.status);

  const regenerate = async () => {
    setRegen('busy');
    try {
      const fresh = await defenseApi.regenerateBank(orgId, interviewId);
      setConfirming(false);
      setRegen('idle');
      onReplaced(fresh);
    } catch (error) {
      setConfirming(false);
      setRegen(isApiError(error) ? error.code : 'internal');
    }
  };

  return (
    <section aria-labelledby="defense-bank-title" className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border border-border bg-panel px-4 py-3">
        <h3 id="defense-bank-title" className="label-mono text-text-3">
          {t('title')}
        </h3>
        <StatusChip
          tone={bankTone(bank.status)}
          label={t(`status.${bank.status}`)}
          live={generating}
        />
        <Fact label={t('attempt')} value={String(bank.attempt)} />
        <Fact label={t('mode')} value={t(`modes.${bank.mode}`)} />
        <Fact label={t('discarded')} value={String(bank.discarded)} />
        {bank.snapshot.sha ? <Fact label={t('sha')} value={bank.snapshot.sha.slice(0, 7)} /> : null}
        {bank.canRegenerate ? (
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            onClick={() => {
              setConfirming(true);
            }}
            loading={regen === 'busy'}
          >
            {t('regenerate')}
          </Button>
        ) : null}
      </div>

      {bank.status === 'UNAVAILABLE' ? (
        <Notice tone="fail">
          {t('unavailable', { reason: t(`failure.${failureKey(bank.failureReason)}`) })}
        </Notice>
      ) : generating ? (
        <Notice tone="info">{t('generating')}</Notice>
      ) : null}
      {regen !== 'idle' && regen !== 'busy' ? (
        <Notice tone="fail">
          {regen === 'conflict' ? t('regenConflict') : apiErrorText(regen)}
        </Notice>
      ) : null}

      {groups.selected.length > 0 ? (
        <ol className="space-y-4" aria-label={t('selected')}>
          {groups.selected.map((q) => (
            <li key={q.id}>
              <QuestionCard question={q} />
            </li>
          ))}
        </ol>
      ) : null}

      {groups.alternate.length > 0 ? (
        <details className="group border border-border bg-panel">
          <summary className="flex cursor-pointer items-center justify-between px-4 py-3 font-mono text-xs uppercase tracking-[0.12em] text-text-2 hover:text-foreground">
            {t('alternates', { n: groups.alternate.length })}
            <span aria-hidden className="text-text-3 group-open:rotate-90">
              ▸
            </span>
          </summary>
          <ul className="space-y-3 border-t border-border p-3">
            {groups.alternate.map((q) => (
              <li key={q.id}>
                <QuestionCard question={q} compact />
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {groups.discarded.length > 0 ? (
        <details className="group border border-border bg-panel">
          <summary className="flex cursor-pointer items-center justify-between px-4 py-3 font-mono text-xs uppercase tracking-[0.12em] text-text-2 hover:text-foreground">
            {t('discardedList', { n: groups.discarded.length })}
            <span aria-hidden className="text-text-3 group-open:rotate-90">
              ▸
            </span>
          </summary>
          <ul className="space-y-3 border-t border-border p-3">
            {groups.discarded.map((q) => (
              <li key={q.id}>
                <QuestionCard question={q} compact />
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <p className="font-mono text-[0.6875rem] leading-relaxed text-text-3">
        {t('meta', {
          model: bank.model ?? '—',
          prompt: bank.promptRef ?? '—',
          at: bank.generatedAt ? dates.dateTime(bank.generatedAt) : '—',
        })}
      </p>

      <ConfirmDialog
        open={confirming}
        tone="danger"
        title={t('confirmTitle')}
        confirmLabel={t('confirmRegenerate')}
        cancelLabel={t('confirmBack')}
        busy={regen === 'busy'}
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={() => void regenerate()}
      >
        {t('confirmBody')}
      </ConfirmDialog>
    </section>
  );
}

const FAILURES = [
  'budget_exceeded',
  'quota_exceeded',
  'provider_unavailable',
  'invalid_output',
  'not_enough_questions',
] as const;

/** Código controlado de la API -> clave de mensaje (lo desconocido cae en "other"). */
function failureKey(reason: string | null): (typeof FAILURES)[number] | 'other' {
  return FAILURES.find((f) => f === reason) ?? 'other';
}

function QuestionCard({
  question,
  compact = false,
}: {
  question: DefenseQuestion;
  compact?: boolean;
}) {
  const t = useTranslations('interviewDetail.defense.bank');
  const anchor = question.anchor;
  const discarded = question.status === 'discarded';
  return (
    <article
      aria-label={t('questionLabel', { id: question.id })}
      className="border border-border bg-panel"
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
        <p className="min-w-0 flex-1 font-medium">
          {question.order !== null ? (
            <span className="mr-2 font-mono text-xs text-amber-text">
              {String(question.order).padStart(2, '0')}
            </span>
          ) : null}
          {question.question}
        </p>
        <span className="flex flex-wrap items-center gap-2">
          <Tag tone={kindTone(question.kind)}>{t(`kinds.${question.kind}`)}</Tag>
          {discarded && question.discardReason ? (
            <Tag tone="fail">{t(`discardReason.${question.discardReason}`)}</Tag>
          ) : null}
        </span>
      </header>
      <div className="grid grid-cols-1 gap-4 px-4 py-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-2">
          <MonoLabel className="text-text-3">{t('anchor')}</MonoLabel>
          {anchor.kind === 'code' ? (
            <>
              {anchor.excerpt ? (
                <CodeExcerpt
                  code={anchor.excerpt}
                  startLine={anchor.startLine}
                  caption={`${anchor.path}:${linesLabel(anchor.startLine, anchor.endLine)}`}
                />
              ) : (
                <p className="font-mono text-xs text-text-2">
                  {anchor.path}:{linesLabel(anchor.startLine, anchor.endLine)}
                </p>
              )}
              <QuoteChip quote={anchor.quote} source={t('quote')} clamp={false} />
            </>
          ) : (
            <>
              <p className="font-mono text-xs text-text-2">
                {anchor.label ? `${anchor.label} · ` : ''}
                {anchor.ref}
              </p>
              <QuoteChip quote={anchor.quote} source={t('quote')} clamp={false} />
              {anchor.excerpt && !compact ? (
                <p className="max-h-48 overflow-y-auto whitespace-pre-wrap border-l-2 border-border pl-3 text-sm text-text-2">
                  {anchor.excerpt}
                </p>
              ) : null}
            </>
          )}
        </div>
        <div className="min-w-0 space-y-4">
          <div className="space-y-2">
            <MonoLabel className="text-text-3">{t('keyPoints')}</MonoLabel>
            <ol className="space-y-1.5 text-sm text-text-2">
              {question.keyPoints.map((point, i) => (
                <li key={i} className="flex gap-2">
                  <span aria-hidden className="font-mono text-xs text-amber-text">
                    {i + 1}.
                  </span>
                  <span>{point}</span>
                </li>
              ))}
            </ol>
          </div>
          {question.followUps.length > 0 ? (
            <div className="space-y-2">
              <MonoLabel className="text-text-3">{t('followUps')}</MonoLabel>
              <ul className="space-y-1.5 text-sm text-text-2">
                {question.followUps.map((f, i) => (
                  <li key={i} className="border-l-2 border-border pl-3">
                    {f}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {!compact ? (
            <div className="space-y-1">
              <MonoLabel className="text-text-3">{t('rationale')}</MonoLabel>
              <p className="text-sm text-text-3">{question.rationale}</p>
            </div>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <span className="flex flex-col">
      <span className="label-mono text-text-3">{label}</span>
      <span className="font-mono text-sm tabular-nums">{value}</span>
    </span>
  );
}
