'use client';

import { useTranslations } from 'next-intl';
import type {
  DefenseBankView,
  DefenseRoundDetail,
  VerifiedDefenseEvidence,
} from '@hiremind/shared';
import {
  cn,
  formatClock,
  MonoLabel,
  QuoteChip,
  ScoreReadout,
  SegmentedMeter,
  StatusChip,
  Tag,
} from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { recommendationTone, scoreTone } from '@/lib/behavioral/detail';
import { coverage, kindTone } from '@/lib/defense/detail';

type Evaluation = NonNullable<DefenseRoundDetail['evaluation']>;
type EvaluatedQuestion = Evaluation['result']['questions'][number];

const DIMENSIONS = ['understanding', 'communication', 'coherence'] as const;

/**
 * Evaluación de la defensa: puntaje, recomendación y, por pregunta, puntos clave cubiertos o no,
 * las 4 dimensiones (comprensión, comunicación, coherencia y cobertura) y las citas verificadas
 * del candidato con su minuto (llevan la grabación a ese momento).
 */
export function DefenseEvaluation({
  detail,
  evaluation,
  bank,
  onSeek,
}: {
  detail: DefenseRoundDetail;
  evaluation: Evaluation;
  bank: DefenseBankView | null;
  onSeek: (seconds: number) => void;
}) {
  const t = useTranslations('interviewDetail.defense.evaluation');
  const te = useTranslations('interviewDetail.evaluation');
  const dates = useDateFormat();
  const result = evaluation.result;
  const score = detail.score === null ? null : Math.round(detail.score);
  const byId = new Map(detail.questions.map((q) => [q.id, q]));
  const bankById = new Map((bank?.questions ?? []).map((q) => [q.id, q]));
  const ordered = [...result.questions].sort(
    (a, b) => (byId.get(a.questionId)?.order ?? 9) - (byId.get(b.questionId)?.order ?? 9),
  );

  return (
    <div className="space-y-6">
      <div className="space-y-4 border border-border bg-panel p-5">
        <ScoreReadout
          score={score}
          label={t('score')}
          emptyText={te('noScore')}
          tone={scoreTone(score)}
        />
        <StatusChip
          tone={recommendationTone(result.recommendation)}
          label={te(`recommendation.${result.recommendation}`)}
        />
        <p className="text-pretty text-sm leading-relaxed text-text-2">{result.summary}</p>
      </div>

      <ol className="space-y-4" aria-label={t('questions')}>
        {ordered.map((q) => {
          const meta = byId.get(q.questionId);
          return (
            <li key={q.questionId}>
              <QuestionEvaluation
                question={q}
                order={meta?.order ?? null}
                kind={meta?.kind ?? null}
                text={meta?.question ?? q.questionId}
                keyPointText={bankById.get(q.questionId)?.keyPoints ?? []}
                onSeek={onSeek}
              />
            </li>
          );
        })}
      </ol>

      {result.aiUsage ? (
        <div className="space-y-2 border border-border bg-panel p-4">
          <MonoLabel className="text-text-3">{t('aiUsage')}</MonoLabel>
          <p className="text-sm text-text-2">{result.aiUsage.summary}</p>
          <EvidenceChips evidence={result.aiUsage.evidence} onSeek={onSeek} />
        </div>
      ) : null}

      {result.strengths.length > 0 || result.concerns.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Bullets
            title={te('strengths')}
            items={result.strengths}
            tone="pass"
            empty={te('none')}
          />
          <Bullets title={te('concerns')} items={result.concerns} tone="fail" empty={te('none')} />
        </div>
      ) : null}

      <p className="font-mono text-[0.6875rem] leading-relaxed text-text-3">
        {t('meta', {
          model: evaluation.model,
          prompt: evaluation.promptRef,
          bankPrompt: evaluation.bankPromptRef ?? '—',
          discarded: evaluation.discardedEvidence,
          at: dates.dateTime(evaluation.createdAt),
        })}
      </p>
    </div>
  );
}

function QuestionEvaluation({
  question,
  order,
  kind,
  text,
  keyPointText,
  onSeek,
}: {
  question: EvaluatedQuestion;
  order: number | null;
  kind: 'decision' | 'scenario' | 'missing' | null;
  text: string;
  keyPointText: readonly string[];
  onSeek: (seconds: number) => void;
}) {
  const t = useTranslations('interviewDetail.defense.evaluation');
  const tk = useTranslations('interviewDetail.defense.bank.kinds');
  const cov = coverage(question);

  return (
    <article className="border border-border bg-panel">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
        <p className="min-w-0 flex-1 font-medium">
          {order !== null ? (
            <span className="mr-2 font-mono text-xs text-amber-text">
              {String(order).padStart(2, '0')}
            </span>
          ) : null}
          {text}
        </p>
        <span className="flex flex-wrap items-center gap-2">
          {kind ? <Tag tone={kindTone(kind)}>{tk(kind)}</Tag> : null}
          {!question.asked ? <Tag tone="fail">{t('notAsked')}</Tag> : null}
          {question.honestUnknown ? <Tag tone="candidate">{t('honestUnknown')}</Tag> : null}
        </span>
      </header>

      <div className="space-y-5 px-4 py-4">
        <p className="text-sm text-text-2">{question.summary}</p>

        <dl className="grid grid-cols-1 gap-px border border-border bg-border sm:grid-cols-2 xl:grid-cols-4">
          {DIMENSIONS.map((d) => {
            const dim = question[d];
            return (
              <div key={d} className="space-y-2 bg-panel px-3 py-3">
                <dt className="flex items-baseline justify-between gap-2">
                  <span className="label-mono text-text-3">{t(`dimension.${d}`)}</span>
                  <span
                    className={cn(
                      'font-mono text-sm tabular-nums',
                      dim.score === null ? 'text-text-3' : 'text-foreground',
                    )}
                  >
                    {dim.score === null ? t('noEvidence') : `${dim.score} / 5`}
                  </span>
                </dt>
                <dd className="space-y-2">
                  <SegmentedMeter
                    label={t('dimensionMeter', { name: t(`dimension.${d}`) })}
                    value={dim.score === null ? 0 : dim.score / 5}
                    segments={5}
                    tone={dim.score === null ? 'muted' : 'amber'}
                  />
                  <p className="text-xs text-text-2">{dim.rationale}</p>
                  <EvidenceChips evidence={dim.evidence} onSeek={onSeek} />
                </dd>
              </div>
            );
          })}
          <div className="space-y-2 bg-panel px-3 py-3">
            <dt className="flex items-baseline justify-between gap-2">
              <span className="label-mono text-text-3">{t('dimension.coverage')}</span>
              <span className="font-mono text-sm tabular-nums">
                {cov === null ? t('noEvidence') : `${String(Math.round(cov * 100))}%`}
              </span>
            </dt>
            <dd>
              <SegmentedMeter
                label={t('dimensionMeter', { name: t('dimension.coverage') })}
                value={cov ?? 0}
                segments={5}
                tone={cov === null ? 'muted' : cov >= 0.6 ? 'pass' : cov >= 0.4 ? 'amber' : 'fail'}
              />
            </dd>
          </div>
        </dl>

        {question.keyPoints.length > 0 ? (
          <div className="space-y-2">
            <MonoLabel className="text-text-3">{t('keyPoints')}</MonoLabel>
            <ul className="divide-y divide-border border border-border">
              {question.keyPoints.map((k) => (
                <li key={k.index} className="space-y-2 px-3 py-2.5">
                  <p className="flex gap-2 text-sm">
                    <span
                      className={cn(
                        'shrink-0 font-mono text-xs',
                        k.covered ? 'text-pass' : 'text-fail',
                      )}
                    >
                      {k.covered ? `✓ ${t('covered')}` : `✗ ${t('missed')}`}
                    </span>
                    <span className="text-text-2">
                      {keyPointText[k.index] ?? t('keyPointN', { n: k.index + 1 })}
                    </span>
                  </p>
                  <EvidenceChips evidence={k.evidence} onSeek={onSeek} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </article>
  );
}

/** Citas textuales verificadas: el minuto lleva la grabación a ese momento. */
export function EvidenceChips({
  evidence,
  onSeek,
}: {
  evidence: readonly VerifiedDefenseEvidence[];
  onSeek: (seconds: number) => void;
}) {
  const t = useTranslations('interviewDetail.evaluation');
  if (evidence.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label={t('evidence')}>
      {evidence.map((e, i) => (
        <li key={i} className="max-w-full">
          <QuoteChip
            quote={e.quote}
            source={formatClock(e.startMs / 1000)}
            actionLabel={t('evidenceSeek')}
            onSelect={() => {
              onSeek(e.startMs / 1000);
            }}
          />
        </li>
      ))}
    </ul>
  );
}

function Bullets({
  title,
  items,
  tone,
  empty,
}: {
  title: string;
  items: readonly string[];
  tone: 'pass' | 'fail';
  empty: string;
}) {
  return (
    <div className="space-y-2 border border-border bg-panel p-4">
      <MonoLabel className={tone === 'pass' ? 'text-pass' : 'text-fail'}>{title}</MonoLabel>
      {items.length === 0 ? (
        <p className="text-sm text-text-3">{empty}</p>
      ) : (
        <ul className="space-y-2 text-sm text-text-2">
          {items.map((item, i) => (
            <li key={i} className="flex gap-2">
              <span aria-hidden className={tone === 'pass' ? 'text-pass' : 'text-fail'}>
                {tone === 'pass' ? '+' : '−'}
              </span>
              {item}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
