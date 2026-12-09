import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { PublicOrganization } from '@hiremind/shared';
import { CountUp } from '@hiremind/ui';
import { countryName } from '@/lib/careers/posting';
import type { CareersStats } from '@/lib/careers/stats';

/**
 * Tira de datos bajo el héroe: cifras derivadas de las vacantes publicadas (áreas, ubicaciones,
 * cuántas son remotas o híbridas e idiomas de entrevista) y, si la empresa los dio (fase B), el año
 * de fundación y su sede. Una celda sin datos no se pinta; sin ninguna, la tira no existe. Las
 * cifras van en el HTML con su valor real (rastreadores, sin JS, lectores de pantalla) y el conteo
 * es solo CSS (CountUp mode="css"): arranca en el primer pintado, sin "0" antes de hidratar.
 */
export async function SpecStrip({
  stats,
  capped,
  organization,
}: {
  stats: CareersStats;
  capped: boolean;
  organization?: Pick<PublicOrganization, 'foundedYear' | 'headquarters'>;
}) {
  const t = await getTranslations('careers.spec');
  const tlang = await getTranslations('careers.languages');
  const locale = await getLocale();
  // desktop: solo desde lg (en móvil van en la ficha de la empresa y la primera vacante queda arriba
  // del pliegue en 390x844).
  const cells: { key: string; label: string; value: ReactNode; desktop?: boolean }[] = [];
  const number = (value: number) => <CountUp value={value} mode="css" className="min-w-[2ch]" />;
  if (stats.categories.length > 0) {
    cells.push({
      key: 'areas',
      label: t('areas'),
      value: number(stats.categories.length),
    });
  }
  if (stats.locations > 0) {
    cells.push({
      key: 'locations',
      label: t('locations'),
      value: number(stats.locations),
    });
  }
  // Con la lista recortada (más de 100 vacantes) "N de total" no sería exacto: no se muestra.
  if (stats.flexible !== null && !capped) {
    cells.push({
      key: 'flexible',
      label: t('flexible'),
      value: (
        <>
          {number(stats.flexible)}{' '}
          <span className="text-[0.6em] text-text-2">
            {t('flexibleOf', { total: stats.total })}
          </span>
        </>
      ),
    });
  }
  if (stats.languages.length > 0) {
    cells.push({
      key: 'languages',
      label: t('languages'),
      value: (
        <span className="inline-flex items-center gap-3 uppercase">
          {stats.languages.map((language, index) => (
            <span key={language} className="inline-flex items-center gap-3">
              {index > 0 ? <span aria-hidden className="h-4 w-px bg-border" /> : null}
              <abbr title={tlang(language)} className="no-underline">
                {language}
              </abbr>
            </span>
          ))}
        </span>
      ),
    });
  }
  // Datos de la empresa (fase B): después de las cifras de las vacantes.
  if (organization?.foundedYear != null) {
    cells.push({
      key: 'founded',
      desktop: true,
      label: t('founded'),
      value: <span className="inline-block min-w-[4ch]">{organization.foundedYear}</span>,
    });
  }
  const hq = organization?.headquarters ?? null;
  if (hq !== null) {
    cells.push({
      key: 'hq',
      desktop: true,
      label: t('hq'),
      value: (
        <span className="block break-words font-sans text-base leading-tight lg:text-lg">
          {hq.city},{' '}
          <abbr title={countryName(hq.country, locale)} className="font-mono no-underline">
            {hq.country}
          </abbr>
        </span>
      ),
    });
  }
  if (cells.length === 0) return null;
  // Sin cifras de vacantes, los datos de la empresa sí se ven en móvil (no quedaría nada).
  if (cells.every((cell) => cell.desktop === true)) {
    for (const cell of cells) cell.desktop = false;
  }
  return (
    <section aria-label={t('label')} className="mx-auto max-w-6xl px-4 sm:px-8">
      <dl className="grid grid-cols-2 border-b border-border lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
        {cells.map((cell, index) => (
          <div
            key={cell.key}
            className={[
              'flex flex-col-reverse justify-end gap-2 border-border px-3 py-3 sm:px-4 sm:py-4 lg:py-5 lg-short:py-3',
              index % 2 === 1 ? 'max-lg:border-l' : '',
              index >= 2 ? 'max-lg:border-t' : '',
              index > 0 ? 'lg:border-l' : '',
              cell.desktop === true ? 'max-lg:hidden' : '',
            ].join(' ')}
          >
            <dt className="font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-text-2">
              {cell.label}
            </dt>
            <dd className="font-mono text-lg tabular-nums leading-none text-foreground lg:text-2xl">
              <span aria-hidden className="mb-2 block h-0.5 w-4 bg-brand-mark sm:mb-3" />
              {cell.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
