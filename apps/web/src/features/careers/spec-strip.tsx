import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { CountUp } from '@hiremind/ui';
import type { CareersStats } from '@/lib/careers/stats';

/**
 * Tira de datos bajo el héroe: solo cifras derivadas de las vacantes publicadas (áreas, ubicaciones,
 * cuántas son remotas o híbridas e idiomas de entrevista). Una celda sin datos no se pinta; sin
 * ninguna, la tira no existe. Los números cuentan una vez (CountUp, 60 ms entre celdas) dentro de
 * cajas de ancho fijo (CLS 0); con movimiento reducido salen directos.
 */
export async function SpecStrip({ stats, capped }: { stats: CareersStats; capped: boolean }) {
  const t = await getTranslations('careers.spec');
  const tlang = await getTranslations('careers.languages');
  const cells: { key: string; label: string; value: ReactNode }[] = [];
  const number = (value: number, index: number) => (
    <span className="inline-block min-w-[2ch]">
      <CountUp value={value} durationMs={900} delayMs={index * 60} />
    </span>
  );
  if (stats.categories.length > 0) {
    cells.push({
      key: 'areas',
      label: t('areas'),
      value: number(stats.categories.length, cells.length),
    });
  }
  if (stats.locations > 0) {
    cells.push({
      key: 'locations',
      label: t('locations'),
      value: number(stats.locations, cells.length),
    });
  }
  // Con la lista recortada (más de 100 vacantes) "N de total" no sería exacto: no se muestra.
  if (stats.flexible !== null && !capped) {
    cells.push({
      key: 'flexible',
      label: t('flexible'),
      value: (
        <>
          {number(stats.flexible, cells.length)}{' '}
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
  if (cells.length === 0) return null;
  return (
    <section aria-label={t('label')} className="mx-auto max-w-6xl px-4 sm:px-8">
      <dl className="grid grid-cols-2 border-b border-border lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
        {cells.map((cell, index) => (
          <div
            key={cell.key}
            className={[
              'flex flex-col-reverse gap-2 border-border px-3 py-3 sm:px-4 sm:py-4 lg:py-5 lg-short:py-3',
              index % 2 === 1 ? 'max-lg:border-l' : '',
              index >= 2 ? 'max-lg:border-t' : '',
              index > 0 ? 'lg:border-l' : '',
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
