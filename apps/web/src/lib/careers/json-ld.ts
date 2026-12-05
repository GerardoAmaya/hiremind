import { logoFitsGoogle, type EmploymentType, type PublicJobDetail } from '@hiremind/shared';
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

/**
 * Objeto JobPosting (schema.org) para buscadores; lo serializa jobPostingJsonLd. Google exige
 * jobLocation (presencial o híbrido) o, en remoto, applicantLocationRequirements con al menos un
 * país: sin país no hay JobPosting válido y se devuelve null (la página no emite el <script>, en
 * vez de uno que Search Console marca con error). Es el caso de las vacantes anteriores a los
 * datos de publicación y de las guardadas sin país.
 */
export function jobPostingData(
  detail: PublicJobDetail,
  env: Record<string, string | undefined> = process.env,
): Record<string, unknown> | null {
  const { organization, job } = detail;
  if (job.location === null) return null;
  const origin = siteUrl(env);
  const logo = logoPath(organization.slug, organization.logoVersion);
  // Google ignora el logo si la proporción sale de 0.75–2.5: solo se manda uno que cabe.
  const googleLogo =
    logo !== null && logoFitsGoogle(organization.logoWidth, organization.logoHeight) ? logo : null;
  const website = safeWebsite(organization.website);
  const { country, city } = job.location;

  // Remoto: TELECOMMUTE y desde qué país se puede aplicar. Presencial, híbrido o sin modalidad:
  // jobLocation con la dirección (país y ciudad si la hay).
  const locationFields =
    job.workplaceType === 'REMOTE'
      ? {
          jobLocationType: 'TELECOMMUTE',
          applicantLocationRequirements: { '@type': 'Country', name: country },
        }
      : {
          jobLocation: {
            '@type': 'Place',
            address: {
              '@type': 'PostalAddress',
              addressCountry: country,
              ...(city ? { addressLocality: city } : {}),
            },
          },
        };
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
      ...(googleLogo !== null ? { logo: new URL(googleLogo, origin).toString() } : {}),
    },
    ...(job.employmentType !== null ? { employmentType: EMPLOYMENT_TYPE[job.employmentType] } : {}),
    ...locationFields,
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
 * HTML (un bloque ld+json es datos: el navegador no lo ejecuta como JS). null si la vacante no
 * tiene ubicación (ver jobPostingData).
 */
export function jobPostingJsonLd(
  detail: PublicJobDetail,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const data = jobPostingData(detail, env);
  if (data === null) return null;
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}
