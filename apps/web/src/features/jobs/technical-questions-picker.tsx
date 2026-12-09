'use client';

import { useTranslations } from 'next-intl';
import { TECHNICAL_QUESTIONS_MAX } from '@hiremind/shared';
import { SegmentedControl } from '@hiremind/ui';

const OPTIONS = Array.from({ length: TECHNICAL_QUESTIONS_MAX + 1 }, (_, n) => String(n));

/**
 * Cuántas preguntas técnicas cortas hace el entrevistador al final de la ronda conductual (0 a 3).
 * Control segmentado compacto con una línea que explica el valor elegido (aria-live).
 */
export function TechnicalQuestionsPicker({
  value,
  onChange,
  writtenCount = 0,
}: {
  value: number;
  onChange: (value: number) => void;
  /** Preguntas escritas por el reclutador: con al menos una, la cantidad es la de la lista. */
  writtenCount?: number;
}) {
  const t = useTranslations('jobWizard.technical');
  if (writtenCount > 0) {
    return (
      <p
        id="job-technical-questions-help"
        aria-live="polite"
        className="max-w-md border-l-2 border-border pl-3 text-sm text-text-2"
      >
        {t('fromList', { n: writtenCount })}
      </p>
    );
  }
  return (
    <div className="max-w-md space-y-2">
      <SegmentedControl
        name="job-technical-questions"
        legend={t('legend')}
        size="sm"
        value={String(value)}
        onChange={(next) => {
          onChange(Number(next));
        }}
        options={OPTIONS.map((n) => ({ value: n, label: n }))}
      />
      <p id="job-technical-questions-help" aria-live="polite" className="text-xs text-text-3">
        {t('explain', { n: value })}
      </p>
    </div>
  );
}
