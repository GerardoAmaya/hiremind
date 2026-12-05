import { getTranslations } from 'next-intl/server';
import { Icon, ProcessTrack, type ProcessStep } from '@hiremind/ui';
import { formatMinutes, PROCESS_TRACK_COMMON, processMinutesRange } from '@/lib/careers/process';
import { AiInterviewExplainer } from './ai-interview-explainer';
import { CareersFaq } from './careers-faq';
import { Folio } from './folio';
import { STEP_ICON } from './hiring-process';
import { CAREERS_SECTION_IDS } from '@/lib/careers/anchors';

/**
 * Sección 02, "Cómo contratamos": lo que distingue esta página de un ATS. El recorrido común (aplicar,
 * conversación por voz, ejercicio o entrevista técnica según la vacante y la decisión de una
 * persona) en horizontal desde lg, el tiempo total (suma de las constantes de cada paso), qué es de
 * verdad la entrevista por voz con IA y las preguntas frecuentes. Banda a todo el ancho; sin JS.
 */
export async function CareersProcessSection({ org }: { org: string }) {
  const t = await getTranslations('careers.process');
  const range = processMinutesRange();
  const steps: ProcessStep[] = PROCESS_TRACK_COMMON.map((key) => ({
    id: key,
    title: t(`steps.${key}.title`, { org }),
    detail: t(`steps.${key}.detail`, { org }),
    meta: t(`steps.${key}.meta`),
    icon: <Icon name={STEP_ICON[key]} size={16} />,
  }));
  return (
    <section
      id={CAREERS_SECTION_IDS.process}
      aria-labelledby="proceso-title"
      className="bg-grid border-y border-border"
    >
      <div className="bg-panel/80">
        <div className="mx-auto max-w-6xl space-y-10 px-4 py-14 sm:px-8 lg:space-y-14 lg:py-20">
          <div className="space-y-4 border-t border-border pt-4">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
              <Folio className="self-center">02</Folio>
              <h2 id="proceso-title" className="font-condensed text-section font-semibold">
                {t('sectionTitle')}
              </h2>
            </div>
            <p className="max-w-[60ch] text-pretty text-lg text-text-2">{t('lede')}</p>
          </div>
          <div className="space-y-6">
            <ProcessTrack label={t('sectionTitle')} steps={steps} orientation="horizontal" reveal />
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-4 font-mono text-sm tabular-nums text-text-2">
              <Icon name="clock" size={14} />
              {t('totalRange', { min: formatMinutes(range.min), max: formatMinutes(range.max) })}
            </p>
          </div>
          <AiInterviewExplainer org={org} />
          <CareersFaq org={org} />
        </div>
      </div>
    </section>
  );
}
