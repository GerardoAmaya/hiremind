'use client';

import { useTranslations } from 'next-intl';
import { REDACTED_QUOTE, type ReportFinding, type ResolvedEvidence } from '@hiremind/shared';
import { cn, EvidenceChip, formatClock } from '@hiremind/ui';
import { evidenceSection, evidenceSource, evidenceTarget, paragraphs } from '@/lib/report/report';
import { useEvidenceGo } from './evidence-nav';

/** Justificación en párrafos (texto plano: nada de la IA se interpreta como HTML). */
export function Justification({ text }: { text: string }) {
  return (
    <div className="max-w-prose space-y-4 text-pretty leading-7 text-text-2">
      {paragraphs(text).map((p, i) => (
        <p key={i} className={cn('whitespace-pre-wrap break-words', i === 0 && 'text-foreground')}>
          {p}
        </p>
      ))}
    </div>
  );
}

/**
 * Fortalezas o preocupaciones: cada hallazgo numerado (S1, C1...) con su detalle y sus chips de
 * evidencia, que llevan al ítem exacto de las secciones 01-03.
 */
export function FindingList({
  kind,
  findings,
}: {
  kind: 'strengths' | 'concerns';
  findings: readonly ReportFinding[];
}) {
  const t = useTranslations('report.findings');
  const strength = kind === 'strengths';
  const prefix = strength ? 'S' : 'C';
  return (
    <section aria-labelledby={`report-${kind}`} className="min-w-0 space-y-3">
      <h3
        id={`report-${kind}`}
        className={cn('label-mono flex items-center gap-2', strength ? 'text-pass' : 'text-fail')}
      >
        <span aria-hidden>{strength ? '+' : '−'}</span>
        {t(kind)}
        <span className="tabular-nums text-text-3">{findings.length}</span>
      </h3>
      {findings.length === 0 ? (
        <p className="border border-dashed border-border px-4 py-5 text-sm text-text-3">
          {t(strength ? 'noStrengths' : 'noConcerns')}
        </p>
      ) : (
        <ol className="space-y-3">
          {findings.map((finding, i) => (
            <li key={i} className="relative border border-border bg-panel py-3 pl-5 pr-4">
              <span
                aria-hidden
                className={cn(
                  'absolute inset-y-0 left-0 w-[3px]',
                  strength ? 'bg-pass' : 'bg-fail',
                )}
              />
              <p className="flex items-baseline gap-2 font-medium">
                <span className={cn('font-mono text-xs', strength ? 'text-pass' : 'text-fail')}>
                  {prefix}
                  {i + 1}
                </span>
                <span className="min-w-0 break-words">{finding.title}</span>
              </p>
              <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-6 text-text-2">
                {finding.detail}
              </p>
              <ul
                aria-label={t('evidenceFor', { title: finding.title })}
                className="mt-3 space-y-1.5"
              >
                {finding.evidence.map((evidence, j) => (
                  <li key={j}>
                    <EvidenceLink evidence={evidence} />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function EvidenceLink({ evidence }: { evidence: ResolvedEvidence }) {
  const t = useTranslations('report.evidence');
  const ts = useTranslations('report.sections');
  const go = useEvidenceGo();
  const { ref } = evidence;
  const quote = ref.kind === 'behavioral_quote' || ref.kind === 'defense_quote';
  const redacted = quote && ref.quote === REDACTED_QUOTE;
  const text = redacted ? t('redacted') : quote ? ref.quote : evidence.label;
  const source = evidenceSource(evidence, formatClock);
  return (
    <EvidenceChip
      kind={t(`kind.${ref.kind}`)}
      tone={quote ? 'candidate' : 'amber'}
      quoted={quote && !redacted}
      source={source === '' ? undefined : source}
      onSelect={
        go
          ? () => {
              go(evidenceTarget(evidence));
            }
          : undefined
      }
      actionLabel={t('goTo', { section: ts(evidenceSection(ref.kind)) })}
    >
      {text}
    </EvidenceChip>
  );
}
