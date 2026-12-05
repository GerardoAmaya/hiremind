import { getTranslations } from 'next-intl/server';
import type { EvaluationMode } from '@hiremind/shared';
import { Icon, ProcessTrack, type ProcessStep } from '@hiremind/ui';

const STEP_ICON = {
  apply: 'mailCheck',
  behavioral: 'conversation',
  challenge: 'code',
  defense: 'mic',
  technical: 'mic',
  decision: 'report',
} as const;

export type ProcessStepKey = keyof typeof STEP_ICON;

/** Pasos de cada modo, en orden. La clave apunta a careers.process.steps.<clave>. */
export const PROCESS_STEPS: Record<EvaluationMode, readonly ProcessStepKey[]> = {
  CHALLENGE: ['apply', 'behavioral', 'challenge', 'defense', 'decision'],
  TECHNICAL_INTERVIEW: ['apply', 'behavioral', 'technical', 'decision'],
};

/**
 * Cómo es el proceso para esta vacante (server component, sin JS): el candidato sabe qué le
 * espera antes de aplicar. El contenido cambia según la vacante use reto o entrevista técnica.
 * Con sesión de candidato (`account`), el primer paso no pide confirmar el correo: ya está
 * verificado y la aplicación llega directo a la empresa.
 */
export async function HiringProcess({
  mode,
  org,
  account = false,
}: {
  mode: EvaluationMode;
  org: string;
  account?: boolean;
}) {
  const t = await getTranslations('careers.process');
  const steps: ProcessStep[] = PROCESS_STEPS[mode].map((key) => {
    const copy = key === 'apply' && account ? 'applyAccount' : key;
    return {
      id: key,
      title: t(`steps.${copy}.title`, { org }),
      detail: t(`steps.${copy}.detail`, { org }),
      meta: t(`steps.${copy}.meta`),
      icon: <Icon name={STEP_ICON[key]} size={16} />,
    };
  });
  return (
    <section aria-labelledby="job-process" data-reveal="block" className="space-y-4">
      <div className="space-y-2">
        <h2 id="job-process" className="font-condensed text-2xl font-medium">
          {t('title')}
        </h2>
        <p className="max-w-[60ch] text-text-2">{t('lede')}</p>
      </div>
      <ProcessTrack label={t('title')} steps={steps} />
      <p className="flex max-w-[60ch] items-start gap-2 text-sm text-text-3">
        <Icon name="shield" className="mt-0.5 shrink-0" />
        <span>{t('privacy')}</span>
      </p>
    </section>
  );
}
