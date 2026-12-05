import type { EmploymentType, PublicJobDetail } from '@hiremind/shared';
import { careersPath } from '@/lib/api/careers';
import { logoPath, safeWebsite } from '@/lib/careers/posting';
import { siteUrl } from '@/lib/site';

/** employmentType de schema.org (Google for Jobs) para cada tipo de contrato. */
const EMPLOYMENT_TYPE: Record<EmploymentType, string> = {
  FULL_TIME: 'FULL_TIME',
  PART_TIME: 'PART_TIME',
  CONTRACT: 'CONTRACTOR',
  INTERNSHIP: 'INTERN',
};

/** Objeto JobPosting (schema.org) para buscadores; lo serializa jobPostingJsonLd. */
export function jobPostingData(
  detail: PublicJobDetail,
  env: Record<string, string | undefined> = process.env,
): Record<string, unknown> {
  const origin = siteUrl(env);
  const { organization, job } = detail;
  const logo = logoPath(organization.slug, organization.logoVersion);
  const website = safeWebsite(organization.website);
  const country = job.location?.country;
  const remote = job.workplaceType === 'REMOTE';

  // Presencial o híbrido con ubicación: jobLocation con la dirección (país y ciudad si la hay).
  const jobLocation =
    !remote && country !== undefined
      ? {
          jobLocation: {
            '@type': 'Place',
            address: {
              '@type': 'PostalAddress',
              addressCountry: country,
              ...(job.location?.city ? { addressLocality: job.location.city } : {}),
            },
          },
        }
      : {};
  // Remoto: TELECOMMUTE y, si se indicó país, desde dónde se puede aplicar.
  const remoteFields = remote
    ? {
        jobLocationType: 'TELECOMMUTE',
        ...(country !== undefined
          ? { applicantLocationRequirements: { '@type': 'Country', name: country } }
          : {}),
      }
    : {};
  // El salario solo llega si la empresa lo publicó (la API lo omite si no).
  const baseSalary =
    job.salary === null
      ? {}
      : {
          baseSalary: {
            '@type': 'MonetaryAmount',
            currency: job.salary.currency,
            value: {
              '@type': 'QuantitativeValue',
              minValue: job.salary.min,
              maxValue: job.salary.max,
              unitText: job.salary.period,
            },
          },
        };
  const sections = [
    job.description,
    ...[job.responsibilities, job.requirements, job.benefits]
      .filter((list) => list.length > 0)
      .map((list) => list.map((item) => `- ${item}`).join('\n')),
  ];

  return {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: job.title,
    description: sections.join('\n\n'),
    datePosted: job.postedAt,
    directApply: true,
    url: new URL(careersPath(organization.slug, job.id), origin).toString(),
    hiringOrganization: {
      '@type': 'Organization',
      name: organization.name,
      sameAs: website ?? new URL(careersPath(organization.slug), origin).toString(),
      ...(logo !== null ? { logo: new URL(logo, origin).toString() } : {}),
    },
    ...(job.employmentType !== null ? { employmentType: EMPLOYMENT_TYPE[job.employmentType] } : {}),
    ...jobLocation,
    ...remoteFields,
    ...baseSalary,
    ...(job.stack.length > 0 ? { skills: job.stack.join(', ') } : {}),
    ...(job.responsibilities.length > 0
      ? { responsibilities: job.responsibilities.join('\n') }
      : {}),
    ...(job.requirements.length > 0 ? { qualifications: job.requirements.join('\n') } : {}),
    ...(job.benefits.length > 0 ? { jobBenefits: job.benefits.join('\n') } : {}),
  };
}

/**
 * JobPosting serializado para un <script type="application/ld+json">. Solo campos que la vacante
 * pública ya muestra: nada de datos internos ni inventados (sin validThrough: la vacante no tiene
 * fecha de cierre). Se escapan "<", ">" y "&" para que el texto nunca cierre el <script> ni abra
 * HTML (un bloque ld+json es datos: el navegador no lo ejecuta como JS).
 */
export function jobPostingJsonLd(
  detail: PublicJobDetail,
  env: Record<string, string | undefined> = process.env,
): string {
  return JSON.stringify(jobPostingData(detail, env))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}
