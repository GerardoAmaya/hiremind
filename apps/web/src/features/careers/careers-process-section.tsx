import { getTranslations } from 'next-intl/server';
import type { EvaluationMode } from '@hiremind/shared';
import { Icon, ProcessTrack, type ProcessStep } from '@hiremind/ui';
import {
  formatMinutes,
  PROCESS_STEPS,
  PROCESS_TRACK_COMMON,
  processMinutes,
  processMinutesRange,
  type ProcessStepKey,
} from '@/lib/careers/process';
import { processView, type CareersStats } from '@/lib/careers/stats';
import { AiInterviewExplainer } from './ai-interview-explainer';
import { CareersFaq } from './careers-faq';
import { Folio } from './folio';
import { STEP_ICON } from './hiring-process';
import { ProcessModeSwitch } from './process-mode-switch';
import { CAREERS_SECTION_IDS } from '@/lib/careers/anchors';

/**
 * Sección 02, "Cómo contratamos": lo que distingue esta página de un ATS. El recorrido (aplicar,
 * conversación por voz, ejercicio o entrevista técnica y la decisión de una persona) en horizontal
 * desde lg, el tiempo total (suma de las constantes de cada paso), qué es de verdad la entrevista
 * por voz con IA y las preguntas frecuentes. Banda a todo el ancho.
 *
 * El recorrido sale del modo de las vacantes publicadas: si todas comparten uno, ese; si hay de los
 * dos, un selector con cuántas vacantes usa cada uno (empieza en el más común); sin vacantes, o si
 * la API aún no dice el modo (despliegue a medias), el recorrido común con el rango de duración.
 */
export async function CareersProcessSection({
  org,
  modes,
}: {
  org: string;
  modes: CareersStats['modes'];
}) {
  const t = await getTranslations('careers.process');
  const view = processView(modes);
  const stepsOf = (keys: readonly ProcessStepKey[]): ProcessStep[] =>
    keys.map((key) => ({
      id: key,
      title: t(`steps.${key}.title`, { org }),
      detail: t(`steps.${key}.detail`, { org }),
      meta: t(`steps.${key}.meta`),
      icon: <Icon name={STEP_ICON[key]} size={16} />,
    }));
  const total = (text: string) => (
    <p className="flex items-start gap-3 border-t border-border pt-4 font-mono text-sm tabular-nums text-text-2">
      <Icon name="clock" size={14} className="mt-[0.1875rem] shrink-0" />
      <span>{text}</span>
    </p>
  );
  // reveal: solo el recorrido visible al cargar se dibuja al llegar (el oculto ya queda dibujado).
  const track = (mode: EvaluationMode, reveal: boolean) => (
    <div className="space-y-6">
      <ProcessTrack
        label={t('sectionTitle')}
        steps={stepsOf(PROCESS_STEPS[mode])}
        orientation="horizontal"
        reveal={reveal}
      />
      {total(t('total', { duration: formatMinutes(processMinutes(mode)) }))}
    </div>
  );
  const range = processMinutesRange();

  let body;
  if (view.kind === 'single') {
    body = track(view.mode, true);
  } else if (view.kind === 'mixed') {
    const modeLabel: Record<EvaluationMode, string> = {
      CHALLENGE: t('modeChallenge', { count: modes.CHALLENGE }),
      TECHNICAL_INTERVIEW: t('modeTechnical', { count: modes.TECHNICAL_INTERVIEW }),
    };
    body = (
      <ProcessModeSwitch
        legend={t('modeLegend')}
        initial={view.initial}
        panels={(['CHALLENGE', 'TECHNICAL_INTERVIEW'] as const).map((mode) => ({
          mode,
          label: modeLabel[mode],
          content: track(mode, mode === view.initial),
        }))}
      />
    );
  } else {
    body = (
      <div className="space-y-6">
        <ProcessTrack
          label={t('sectionTitle')}
          steps={stepsOf(PROCESS_TRACK_COMMON)}
          orientation="horizontal"
          reveal
        />
        {total(t('totalRange', { min: formatMinutes(range.min), max: formatMinutes(range.max) }))}
      </div>
    );
  }

  return (
    <section
      id={CAREERS_SECTION_IDS.process}
      aria-labelledby="proceso-title"
      className="bg-grid border-y border-border"
    >
      <div className="bg-panel/80">
        <div className="mx-auto max-w-6xl space-y-10 px-4 py-12 sm:px-8 lg:space-y-12 lg:py-14">
          <div className="space-y-4 border-t border-border pt-4">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
              <Folio className="self-center">02</Folio>
              <h2 id="proceso-title" className="font-condensed text-section font-semibold">
                {t('sectionTitle')}
              </h2>
            </div>
            <p className="max-w-[60ch] text-pretty text-lg text-text-2">{t('lede')}</p>
          </div>
          {body}
          <AiInterviewExplainer org={org} />
          <CareersFaq org={org} />
        </div>
      </div>
    </section>
  );
}
