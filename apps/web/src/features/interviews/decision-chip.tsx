'use client';

import { useTranslations } from 'next-intl';
import type { HiringDecision } from '@hiremind/shared';
import { StatusChip } from '@hiremind/ui';
import { decisionTone } from '@/lib/hiring/status';

/**
 * Chip de decisión de contratación: texto siempre visible, el color solo acompaña. Sin acciones ni
 * datos internos (lo usan también el comparador y el informe compartido).
 */
export function DecisionChip({
  decision,
  className,
}: {
  decision: HiringDecision;
  className?: string;
}) {
  const t = useTranslations('decisions');
  return (
    <StatusChip
      tone={decisionTone(decision)}
      label={t(`labels.${decision}`)}
      className={className}
    />
  );
}
