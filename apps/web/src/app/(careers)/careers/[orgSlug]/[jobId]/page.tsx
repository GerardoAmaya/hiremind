import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { ViewTransition } from 'react';
import { BrandMark, CategoryMark, Icon, LevelTicks, ScrollReveal, Tag } from '@hiremind/ui';
import { publicEnv } from '@/env';
import { ApplyPanel } from '@/features/careers/apply-panel';
import { ApplyRail, type ApplyRailFact } from '@/features/careers/apply-rail';
import { CareersBeacon } from '@/features/careers/careers-beacon';
import { HiringProcess } from '@/features/careers/hiring-process';
import {
  PostingChips,
  PostingSections,
  SalaryReadout,
} from '@/features/careers/job-posting-details';
import { ShareBar } from '@/features/careers/share-bar';
import { careersPath } from '@/lib/api/careers';
import { CATEGORY_CODE, LEVEL_STEP, WORKPLACE_ICON } from '@/lib/careers/filters';
import { fetchPublicJob } from '@/lib/careers/server';
import { hasCandidateSessionHint } from '@/lib/candidate/server';
import { ogImages } from '@/lib/careers/og-routes';
import { formatLocation, formatSalaryRange, logoPath } from '@/lib/careers/posting';
import { siteUrl } from '@/lib/site';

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

const PANEL_ID = 'apply';
const HERO_ID = 'job-hero';

/**
 * Detalle público de una vacante (SSR). Dos columnas en escritorio: la descripción y el proceso a
 * la izquierda, el panel de aplicación a la derecha y, cuando el panel queda arriba, un atajo
 * compacto fijo (ApplyRail) para que la columna nunca quede vacía; una sola columna en móvil, con
 * una barra inferior para aplicar. Las secciones de abajo se revelan al llegar (ScrollReveal); el
 * encabezado y el título se pintan de inmediato (LCP). Desconocida, cerrada o no publicada: el
 * mismo 404.
 */
export default async function CareersJobPage({ params }: PageProps<'/careers/[orgSlug]/[jobId]'>) {
  const { orgSlug, jobId } = await params;
  const detail = await fetchPublicJob(orgSlug, jobId);
  if (detail === null) notFound();
  const { organization, job } = detail;
  const t = await getTranslations('careers.job');
  const tc = await getTranslations('careers.categories');
  const tl = await getTranslations('careers.levels');
  const tlang = await getTranslations('careers.languages');
  const tp = await getTranslations('careers.posting');
  const format = await getFormatter();
  const locale = await getLocale();
  const accountHint = await hasCandidateSessionHint();
  const paragraphs = job.description
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  const canonical = new URL(careersPath(organization.slug, job.id), siteUrl()).toString();
  const logo = logoPath(organization.slug, organization.logoVersion);
  const location = formatLocation(job.location, locale);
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
      <section id={HERO_ID} className="border-b border-border">
        <div className="mx-auto max-w-6xl space-y-6 px-4 pb-10 pt-8 sm:px-8 lg:pb-12 lg:pt-10">
          <Link
            href={careersPath(organization.slug)}
            className="group inline-flex items-center gap-3 text-sm text-text-2 underline-offset-4 hover:text-foreground"
          >
            <Icon name="arrowLeft" />
            <BrandMark name={organization.name} src={logo} size="sm" decorative />
            <span className="group-hover:underline">{t('back', { org: organization.name })}</span>
          </Link>
          <div className="space-y-5">
            {/* Los mismos nombres que la tarjeta de la lista: área y título viajan al abrirla. */}
            <ViewTransition name={`careers-cat-${job.id}`}>
              <CategoryMark code={CATEGORY_CODE[job.category]} label={tc(job.category)} />
            </ViewTransition>
            <ViewTransition name={`careers-job-${job.id}`}>
              <h1 className="max-w-[22ch] text-balance font-condensed text-4xl font-semibold leading-[1.02] tracking-tight sm:text-6xl">
                {job.title}
              </h1>
            </ViewTransition>
            <PostingChips job={job} />
            {/* El atajo al formulario va fuera de la lista de definiciones (solo dt/dd adentro). */}
            <div className="flex flex-wrap items-center gap-x-8 gap-y-3 text-sm">
              <dl className="flex flex-wrap items-center gap-x-8 gap-y-3">
                <div className="flex items-center gap-3">
                  <dt className="sr-only">{t('level')}</dt>
                  <dd>
                    <LevelTicks level={LEVEL_STEP[job.level]} text={tl(job.level)} />
                  </dd>
                </div>
                <div className="flex items-center gap-2">
                  <dt className="text-text-3">{t('language')}</dt>
                  <dd className="text-text-2">{tlang(job.language)}</dd>
                </div>
                <div className="flex items-center gap-2">
                  <dt className="text-text-3">{t('posted')}</dt>
                  <dd className="font-mono text-xs tabular-nums text-text-2">
                    <time dateTime={job.postedAt}>
                      {format.dateTime(new Date(job.postedAt), { dateStyle: 'medium' })}
                    </time>
                  </dd>
                </div>
              </dl>
              <a
                href={`#${PANEL_ID}`}
                className="hm-nudge inline-flex h-9 items-center gap-2 border border-candidate/60 px-3 text-sm text-candidate transition-colors hover:bg-candidate/10 lg:hidden [--hm-nudge-x:0px] [--hm-nudge-y:2px]"
              >
                {t('jumpToApply')}
                <Icon name="arrowDown" />
              </a>
            </div>
            <SalaryReadout job={job} org={organization.name} />
          </div>
        </div>
      </section>

      <div className="mx-auto grid max-w-6xl gap-12 px-4 py-10 sm:px-8 lg:grid-cols-[minmax(0,1fr)_25rem] lg:gap-14 lg:py-14">
        <div className="min-w-0 space-y-12">
          <section aria-labelledby="job-about" data-reveal="block" className="space-y-4">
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

          <PostingSections job={job} />

          {job.stack.length > 0 ? (
            <section aria-labelledby="job-stack" data-reveal="block" className="space-y-4">
              <h2 id="job-stack" className="font-condensed text-2xl font-medium">
                {t('stack')}
              </h2>
              <ul data-reveal="stagger" className="flex flex-wrap gap-2">
                {job.stack.map((item) => (
                  <li key={item}>
                    <Tag className="normal-case">{item}</Tag>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <HiringProcess mode={job.process} org={organization.name} account={accountHint} />

          <ShareBar url={canonical} title={job.title} org={organization.name} />
        </div>

        {/* El aside ocupa todo el alto de la fila: debajo del panel, el atajo fijo tiene su carril. */}
        <aside aria-label={t('applyRegion')} className="lg:flex lg:flex-col">
          <div id={PANEL_ID} tabIndex={-1} className="scroll-mt-6 focus:outline-none">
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
      <ScrollReveal />
    </>
  );
}
