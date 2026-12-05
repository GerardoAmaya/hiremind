import { getTranslations } from 'next-intl/server';
import { Icon, SpeakerLine } from '@hiremind/ui';
import { AI_INTERVIEW_ID } from '@/lib/careers/anchors';

/**
 * Qué es la entrevista por voz con IA, dicho sin rodeos: conversa, no decide; se puede pedir
 * aclaraciones; se pide permiso antes de grabar y los datos se borran desde cualquier correo. Al
 * lado, un fragmento estático de cómo suena (entrevistadora en ámbar, candidato en cian).
 */
export async function AiInterviewExplainer({ org }: { org: string }) {
  const t = await getTranslations('careers.aiInterview');
  const bullets = [t('b1'), t('b2', { org }), t('b3'), t('b4'), t('b5')];
  return (
    <div
      id={AI_INTERVIEW_ID}
      className="grid gap-8 border-t border-border pt-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-12"
    >
      <div className="space-y-5">
        <h3 className="font-condensed text-2xl font-semibold leading-tight">{t('title')}</h3>
        <ul className="space-y-3">
          {bullets.map((bullet) => (
            <li key={bullet} className="flex gap-3 text-pretty text-text-2">
              <Icon name="check" size={16} className="mt-1 shrink-0 text-brand-text" />
              <span>{bullet}</span>
            </li>
          ))}
        </ul>
      </div>
      <figure
        aria-label={t('exampleLabel')}
        className="self-start border border-border bg-background px-4 py-4 sm:px-5"
      >
        <figcaption className="mb-3 flex items-center gap-2 font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-text-2">
          <span aria-hidden className="size-1.5 bg-amber" />
          {t('example')}
        </figcaption>
        <div className="divide-y divide-border">
          <SpeakerLine speaker="interviewer" name={t('interviewer')}>
            {t('line1')}
          </SpeakerLine>
          <SpeakerLine speaker="candidate" name={t('you')}>
            {t('line2')}
          </SpeakerLine>
          <SpeakerLine speaker="interviewer" name={t('interviewer')}>
            {t('line3')}
          </SpeakerLine>
        </div>
      </figure>
    </div>
  );
}
