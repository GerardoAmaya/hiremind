import { getLocale, getTranslations } from 'next-intl/server';
import type { PublicJobDetail } from '@hiremind/shared';
import { MetaChip } from '@hiremind/ui';
import { WORKPLACE_ICON } from '@/lib/careers/filters';
import { formatLocation } from '@/lib/careers/posting';
import { roleOnlyBenefits } from '@/lib/careers/stats';

type PublicJob = PublicJobDetail['job'];

/** Chips de modalidad, contrato y ubicación bajo el título del puesto (nada si no hay datos). */
export async function PostingChips({ job }: { job: PublicJob }) {
  const t = await getTranslations('careers.posting');
  const locale = await getLocale();
  const location = formatLocation(job.location, locale);
  if (job.workplaceType === null && job.employmentType === null && location === null) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {job.workplaceType !== null ? (
        <li>
          <MetaChip
            icon={WORKPLACE_ICON[job.workplaceType]}
            label={t('workplaceLabel')}
            tone="amber"
          >
            {t(`workplace.${job.workplaceType}`)}
          </MetaChip>
        </li>
      ) : null}
      {job.employmentType !== null ? (
        <li>
          <MetaChip icon="briefcase" label={t('employmentLabel')}>
            {t(`employment.${job.employmentType}`)}
          </MetaChip>
        </li>
      ) : null}
      {location !== null ? (
        <li>
          <MetaChip icon="mapPin" label={t('locationLabel')}>
            {job.workplaceType === 'REMOTE' ? t('remoteFrom', { country: location }) : location}
          </MetaChip>
        </li>
      ) : null}
    </ul>
  );
}

const SECTIONS = ['responsibilities', 'requirements', 'benefits'] as const;

/**
 * Responsabilidades, requisitos y beneficios como listas reales (no texto pegado). Cada punto
 * lleva una marca corta con el acento; el texto es del reclutador y se pinta como texto. En
 * beneficios van primero los de toda la empresa (fase B, con su etiqueta) y luego los propios del
 * puesto que no repiten uno de ellos.
 */
export async function PostingSections({
  job,
  perks = [],
}: {
  job: PublicJob;
  /** Beneficios de toda la empresa (fase B). */
  perks?: readonly string[];
}) {
  const t = await getTranslations('careers.posting');
  const lists = {
    responsibilities: job.responsibilities.map((text) => ({ text, company: false })),
    requirements: job.requirements.map((text) => ({ text, company: false })),
    benefits: [
      ...perks.map((text) => ({ text, company: true })),
      ...roleOnlyBenefits(perks, job.benefits).map((text) => ({ text, company: false })),
    ],
  };
  const sections = SECTIONS.filter((key) => lists[key].length > 0);
  if (sections.length === 0) return null;
  return (
    <>
      {sections.map((key) => (
        <section
          key={key}
          aria-labelledby={`job-${key}`}
          data-reveal="block"
          className="space-y-4 border-t border-border pt-4"
        >
          <h2 id={`job-${key}`} className="font-condensed text-2xl font-medium">
            {t(key)}
          </h2>
          <ul className="max-w-[68ch] space-y-2.5 text-pretty leading-relaxed text-text-2">
            {lists[key].map((item, index) => (
              <li key={index} className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-3">
                <span aria-hidden className="mt-[0.7em] h-px w-3 bg-brand-mark" />
                <span>
                  {item.text}
                  {item.company ? (
                    <span className="ml-2 whitespace-nowrap font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-brand-text">
                      {t('companyWide')}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
