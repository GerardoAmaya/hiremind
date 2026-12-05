import { getLocale, getTranslations } from 'next-intl/server';
import type { PublicJobDetail } from '@hiremind/shared';
import { MetaChip } from '@hiremind/ui';
import { WORKPLACE_ICON } from '@/lib/careers/filters';
import { formatLocation, formatSalaryRange } from '@/lib/careers/posting';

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

/**
 * Salario publicado como lectura de consola: el monto grande en mono y el periodo al lado. Solo
 * existe si la API lo envió (la empresa marcó "mostrar salario").
 */
export async function SalaryReadout({ job, org }: { job: PublicJob; org: string }) {
  if (job.salary === null) return null;
  const t = await getTranslations('careers.posting');
  const locale = await getLocale();
  return (
    <div className="inline-flex flex-col gap-1 border-l-2 border-amber pl-4">
      <p className="text-sm text-text-3">{t('salaryLabel')}</p>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-mono text-2xl tabular-nums text-foreground sm:text-3xl">
          {formatSalaryRange(job.salary, locale)}
        </span>
        <span className="text-sm text-text-2">{t(`period.${job.salary.period}`)}</span>
      </p>
      <p className="text-xs text-text-3">{t('salaryNote', { org })}</p>
    </div>
  );
}

const SECTIONS = ['responsibilities', 'requirements', 'benefits'] as const;

/**
 * Responsabilidades, requisitos y beneficios como listas reales (no texto pegado). Cada punto
 * lleva una marca corta ámbar; el texto es del reclutador y se pinta como texto.
 */
export async function PostingSections({ job }: { job: PublicJob }) {
  const t = await getTranslations('careers.posting');
  const sections = SECTIONS.filter((key) => job[key].length > 0);
  if (sections.length === 0) return null;
  return (
    <>
      {sections.map((key) => (
        <section key={key} aria-labelledby={`job-${key}`} data-reveal="block" className="space-y-4">
          <h2 id={`job-${key}`} className="font-condensed text-2xl font-medium">
            {t(key)}
          </h2>
          <ul className="max-w-[68ch] space-y-2.5 text-pretty leading-relaxed text-text-2">
            {job[key].map((item, index) => (
              <li key={index} className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-3">
                <span aria-hidden className="mt-[0.7em] h-px w-3 bg-amber-mark" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
