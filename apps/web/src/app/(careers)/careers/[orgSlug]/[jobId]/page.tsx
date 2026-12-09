import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { ViewTransition } from 'react';
import { ScrollReveal, Tag } from '@hiremind/ui';
import { publicEnv } from '@/env';
import { ApplyPanel } from '@/features/careers/apply-panel';
import { ApplyRail, type ApplyRailFact } from '@/features/careers/apply-rail';
import { CareersBeacon } from '@/features/careers/careers-beacon';
import { HiringProcess } from '@/features/careers/hiring-process';
import { PostingChips, PostingSections } from '@/features/careers/job-posting-details';
import { MastheadTitle } from '@/features/careers/masthead-state';
import { CompanyAndMoreRoles } from '@/features/careers/more-roles';
import { RoleLedger } from '@/features/careers/role-ledger';
import { ShareBar } from '@/features/careers/share-bar';
import { careersPath } from '@/lib/api/careers';
import { LEVEL_STEP, WORKPLACE_ICON } from '@/lib/careers/filters';
import { fetchCareersPage, fetchPublicJob } from '@/lib/careers/server';
import { splitJobDeck } from '@/lib/careers/statement';
import { hasCandidateSessionHint } from '@/lib/candidate/server';
import { ogImages } from '@/lib/careers/og-routes';
import { formatLocation, formatSalaryRange, logoPath } from '@/lib/careers/posting';
import { siteUrl } from '@/lib/site';
import { APPLY_ANCHOR, JOB_TITLE_ID } from '@/lib/careers/anchors';

export async function generateMetadata({
  params,
}: PageProps<'/careers/[orgSlug]/[jobId]'>): Promise<Metadata> {
  const { orgSlug, jobId } = await params;
  const detail = await fetchPublicJob(orgSlug, jobId).catch(() => null);
  if (detail === null) return { title: 'HireMind AI', robots: { index: false } };
  const t = await getTranslations('careers.job');
  const title = t('metaTitle', { title: detail.job.title, org: detail.organization.name });
  const description = detail.job.description.replace(/\s+/g, ' ').trim().slice(0, 160);
  const url = careersPath(detail.organization.slug, detail.job.id);
  const to = await getTranslations('careers.og');
  // Tarjeta de opengraph-image.tsx en el idioma de la página, con alt traducido; la misma URL
  // sirve de twitter:image.
  const images = ogImages(
    url,
    await getLocale(),
    to('jobAlt', { title: detail.job.title, org: detail.organization.name }),
  );
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, type: 'website', url, ...images.openGraph },
    twitter: { card: 'summary_large_image', title, description, ...images.twitter },
  };
}

const PANEL_ID = APPLY_ANCHOR;
const HERO_ID = 'job-hero';

/**
 * Detalle público de una vacante (SSR). Héroe en dos columnas desde lg: a la izquierda el área, el
 * nivel, la modalidad y el idioma, el título (h1, sin animación: LCP), los chips y una entradilla; a
 * la derecha la ficha de la vacante con "Aplicar" arriba del pliegue. Debajo, la descripción y el
 * proceso a la izquierda y el panel de aplicación a la derecha, con su atajo compacto fijo bajo el
 * masthead (ApplyRail) y la barra inferior en móvil. Al final, la empresa y más vacantes suyas. Las
 * secciones de abajo se revelan al llegar (ScrollReveal). Desconocida, cerrada o no publicada: el
 * mismo 404.
 */
export default async function CareersJobPage({ params }: PageProps<'/careers/[orgSlug]/[jobId]'>) {
  const { orgSlug, jobId } = await params;
  const detail = await fetchPublicJob(orgSlug, jobId);
  if (detail === null) notFound();
  const { organization, job } = detail;
  // Ya la pidió el layout (cache() de React): "más vacantes" sin otra petición. Si falló, se omite.
  const page = await fetchCareersPage(orgSlug).catch(() => null);
  const t = await getTranslations('careers.job');
  const tc = await getTranslations('careers.categories');
  const tl = await getTranslations('careers.levels');
  const tp = await getTranslations('careers.posting');
  const locale = await getLocale();
  const accountHint = await hasCandidateSessionHint();
  // Entradilla (primera oración) y el resto de la descripción, sin repetir la misma frase.
  const { deck, paragraphs } = splitJobDeck(job.description);
  const canonical = new URL(careersPath(organization.slug, job.id), siteUrl()).toString();
  const logo = logoPath(organization.slug, organization.logoVersion);
  const location = formatLocation(job.location, locale);
  const kicker = [
    tc(job.category),
    tl(job.level),
    job.workplaceType !== null ? tp(`workplace.${job.workplaceType}`) : null,
    job.language.toUpperCase(),
  ].filter((item) => item !== null);
  // Datos clave del atajo, ya traducidos y formateados aquí (el cliente no carga formateadores).
  const railFacts: ApplyRailFact[] = [];
  if (job.workplaceType !== null) {
    railFacts.push({
      key: 'workplace',
      icon: WORKPLACE_ICON[job.workplaceType],
      label: tp('workplaceLabel'),
      value: tp(`workplace.${job.workplaceType}`),
    });
  }
  if (location !== null) {
    railFacts.push({
      key: 'location',
      icon: 'mapPin',
      label: tp('locationLabel'),
      value: job.workplaceType === 'REMOTE' ? tp('remoteFrom', { country: location }) : location,
    });
  }
  if (job.salary !== null) {
    railFacts.push({
      key: 'salary',
      icon: 'salary',
      label: tp('salaryLabel'),
      value: `${formatSalaryRange(job.salary, locale)} ${tp(`period.${job.salary.period}`)}`,
      mono: true,
    });
  }

  return (
    <>
      <CareersBeacon slug={organization.slug} jobId={job.id} />
      <MastheadTitle
        title={job.title}
        level={{ step: LEVEL_STEP[job.level], text: tl(job.level) }}
      />
      <section id={HERO_ID} className="border-b border-border">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 pb-10 pt-8 sm:px-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-12 lg:pb-10 lg:pt-12">
          <div className="min-w-0 space-y-6">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-folio uppercase text-text-2">
              {kicker.map((item, index) => (
                <span key={item} className="inline-flex items-center gap-3">
                  {index > 0 ? <span aria-hidden className="h-3 w-px bg-border" /> : null}
                  {item}
                </span>
              ))}
            </p>
            {/* El mismo nombre que la fila de la lista: el título viaja al abrirla. */}
            <ViewTransition name={`careers-job-${job.id}`}>
              <h1
                id={JOB_TITLE_ID}
                className="max-w-[22ch] text-balance break-words font-condensed text-display-sm font-semibold"
              >
                {job.title}
              </h1>
            </ViewTransition>
            <PostingChips job={job} />
            {deck !== '' ? (
              <p className="max-w-[52ch] border-l-2 border-brand-mark pl-5 text-pretty text-xl leading-snug text-text-2">
                {deck}
              </p>
            ) : null}
            {/* Las tecnologías van en el encabezado: la ficha de la derecha es alta y, con un
                resumen corto, esta columna quedaba con un hueco grande debajo. */}
            {job.stack.length > 0 ? (
              <section aria-labelledby="job-stack" className="space-y-3 pt-2">
                <h2 id="job-stack" className="font-mono text-folio uppercase text-text-3">
                  {t('stack')}
                </h2>
                <ul className="flex flex-wrap gap-2">
                  {job.stack.map((item) => (
                    <li key={item}>
                      <Tag className="normal-case">{item}</Tag>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {/* "Sobre el puesto" va aquí, junto a la ficha: la ficha es alta y con poco texto a la
                izquierda quedaba un hueco grande antes del resto de la página. */}
            {paragraphs.length > 0 ? (
              <section aria-labelledby="job-about" className="space-y-3 pt-4">
                <h2 id="job-about" className="font-condensed text-2xl font-medium">
                  {t('about')}
                </h2>
                <div className="max-w-[68ch] space-y-4 text-pretty leading-relaxed text-text-2">
                  {paragraphs.map((paragraph, index) => (
                    <p key={index} className="whitespace-pre-line">
                      {paragraph}
                    </p>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
          <RoleLedger
            job={job}
            org={organization.name}
            responseSlaDays={organization.responseSlaDays}
          />
        </div>
      </section>

      <div className="mx-auto grid max-w-6xl gap-12 px-4 py-10 max-lg:pb-24 sm:px-8 lg:grid-cols-[minmax(0,1fr)_25rem] lg:gap-14 lg:pb-14 lg:pt-10">
        <div className="min-w-0 space-y-12">
          <PostingSections job={job} perks={organization.perks} />

          <HiringProcess mode={job.process} org={organization.name} account={accountHint} />

          <ShareBar url={canonical} title={job.title} org={organization.name} />
        </div>

        {/* El aside ocupa todo el alto de la fila: debajo del panel, el atajo fijo tiene su carril. */}
        <aside aria-label={t('applyRegion')} className="lg:flex lg:flex-col">
          <div id={PANEL_ID} tabIndex={-1} className="focus:outline-none">
            <ApplyPanel
              slug={organization.slug}
              jobId={job.id}
              jobTitle={job.title}
              jobLanguage={job.language}
              orgName={organization.name}
              consentVersion={detail.consentVersion}
              turnstileSiteKey={publicEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY}
              accountHint={accountHint}
            />
          </div>
          <ApplyRail
            panelId={PANEL_ID}
            heroId={HERO_ID}
            title={job.title}
            orgName={organization.name}
            logoSrc={logo}
            facts={railFacts}
            level={{ step: LEVEL_STEP[job.level], text: tl(job.level), label: t('level') }}
          />
        </aside>
      </div>
      {page !== null ? (
        <CompanyAndMoreRoles
          organization={organization}
          jobs={page.jobs}
          total={page.totalJobs ?? page.jobs.length}
          current={job}
        />
      ) : null}
      <ScrollReveal />
    </>
  );
}
