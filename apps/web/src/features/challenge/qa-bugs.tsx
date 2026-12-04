'use client';

import { useTranslations } from 'next-intl';
import { cn, RestrictedPanel, SeverityChip } from '@hiremind/ui';
import type { ChallengeDetail } from '@/lib/api/challenge';
import {
  bugDetection,
  severityLevel,
  sortBugs,
  type BugDetection,
} from '@/lib/challenge/challenge';

export type SeededBugView = NonNullable<ChallengeDetail['qa']>['bugs'][number];

const DETECTION: Record<BugDetection, { glyph: string; tone: string }> = {
  detected: { glyph: '✓', tone: 'text-pass' },
  missed: { glyph: '✗', tone: 'text-fail' },
  pending: { glyph: '□', tone: 'text-text-3' },
};

/** Resultado de la validación para una falla: glifo + texto (nunca solo color). */
export function DetectionMark({ detected }: { detected: boolean | null }) {
  const t = useTranslations('qaBugs.detection');
  const state = bugDetection(detected);
  const style = DETECTION[state];
  return (
    <span className={cn('inline-flex items-center gap-1.5 font-mono text-xs', style.tone)}>
      <span aria-hidden>{style.glyph}</span>
      {t(state)}
    </span>
  );
}

/**
 * Fallas sembradas de un reto QA (solo reclutador). Cada una con su severidad, la HU y el criterio
 * que rompe, y si los tests de referencia la detectan. Nunca se muestra al candidato.
 */
export function QaBugs({ bugs }: { bugs: readonly SeededBugView[] }) {
  const t = useTranslations('qaBugs');
  const ts = useTranslations('qaBugs.severity');
  const sorted = sortBugs(bugs);
  const detected = bugs.filter((b) => b.detectedByReference === true).length;
  const checked = bugs.filter((b) => b.detectedByReference !== null).length;
  return (
    <RestrictedPanel
      id="qa-bugs"
      title={
        <>
          {t('title')} <span className="text-amber-text">{bugs.length}</span>
        </>
      }
      badge={t('badge')}
      note={t('note')}
    >
      <div className="space-y-4">
        <p className="font-mono text-xs text-text-3">
          {checked === 0 ? t('summaryPending') : t('summary', { detected, total: bugs.length })}
        </p>
        <ol className="divide-y divide-border border border-border">
          {sorted.map((bug) => (
            <li
              key={bug.key}
              className="grid grid-cols-1 gap-x-4 gap-y-2 px-4 py-4 sm:grid-cols-[4.5rem_minmax(0,1fr)_9rem]"
            >
              <span className="font-mono text-xs leading-6 text-amber-text">{bug.key}</span>
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium">{bug.title}</p>
                  <SeverityChip level={severityLevel(bug.severity)} label={ts(bug.severity)} />
                </div>
                <p className="font-mono text-xs text-text-3">
                  {t('breaks', { story: bug.storyKey, criterion: bug.criterionKey })}
                </p>
                <p className="text-sm leading-6 text-text-2">{bug.description}</p>
              </div>
              <div className="space-y-1 sm:text-right">
                <p className="label-mono text-text-3">{t('reference')}</p>
                <DetectionMark detected={bug.detectedByReference} />
              </div>
            </li>
          ))}
        </ol>
      </div>
    </RestrictedPanel>
  );
}
