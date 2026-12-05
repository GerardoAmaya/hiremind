import { getTranslations } from 'next-intl/server';
import type { BenefitSummary } from '@hiremind/shared';
import { cn } from '@hiremind/ui';
import { mergeBenefits } from '@/lib/careers/stats';
import { Folio } from './folio';
import { CAREERS_SECTION_IDS } from '@/lib/careers/anchors';

/**
 * Sección 03, beneficios. Primero los de toda la empresa (fase B, los declara la empresa; llevan la
 * marca "Toda la empresa" y una regla con su acento), luego lo que ofrecen las vacantes abiertas, ya
 * resumido por la API (sin repetir mayúsculas ni espacios, de lo más común a lo menos, hasta 9) y
 * sin repetir uno de la empresa. Cada celda de vacantes dice en cuántas aparece. Rejilla de líneas
 * de 1 px, sin tarjetas ni íconos. Sin ninguno no se pinta (y el masthead no la enlaza).
 */
export async function BenefitsSection({
  benefits,
  perks = [],
  total,
  folio,
}: {
  benefits: readonly BenefitSummary[];
  /** Beneficios de toda la empresa (fase B). */
  perks?: readonly string[];
  /** Vacantes sobre las que se contó (las de la lista). */
  total: number;
  folio: string;
}) {
  const items = mergeBenefits(perks, total > 0 ? benefits : []);
  if (items.length === 0) return null;
  const t = await getTranslations('careers.benefits');
  const lede =
    perks.length > 0
      ? items.length > perks.length
        ? t('ledeMixed')
        : t('ledeCompany')
      : t('lede');
  return (
    <section
      id={CAREERS_SECTION_IDS.benefits}
      aria-labelledby="beneficios-title"
      className="mx-auto max-w-6xl px-4 pt-12 sm:px-8 lg:pt-14"
    >
      <div className="space-y-4 border-t border-border pt-4">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
          <Folio className="self-center">{folio}</Folio>
          <h2 id="beneficios-title" className="font-condensed text-section font-semibold">
            {t('title')}
          </h2>
        </div>
        <p className="max-w-[60ch] text-pretty text-lg text-text-2">{lede}</p>
      </div>
      {/* Borde completo en cada celda, con los bordes compartidos solapados (-1 px): una fila
          incompleta no deja un bloque gris ni una línea suelta sobre columnas vacías. */}
      <ul data-reveal="stagger" className="mt-8 grid pl-px pt-px sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => (
          <li
            key={`${item.kind}:${item.label}`}
            className={cn(
              '-ml-px -mt-px flex min-h-[5.5rem] flex-col justify-between gap-3 border border-border px-5 py-4',
              // Los de toda la empresa: una regla superior con el acento de la marca.
              item.kind === 'company' && 'relative',
            )}
          >
            {item.kind === 'company' ? (
              <span aria-hidden className="absolute inset-x-0 -top-px h-0.5 bg-brand-mark" />
            ) : null}
            <span className="text-pretty break-words text-base leading-snug text-foreground">
              {item.label}
            </span>
            <span
              className={cn(
                'font-mono text-xs tabular-nums',
                item.kind === 'company'
                  ? 'uppercase tracking-[0.08em] text-brand-text'
                  : 'text-text-2',
              )}
            >
              {item.kind === 'company'
                ? t('companyWide')
                : item.count >= total
                  ? t('scopeAll', { total })
                  : t('scope', { count: item.count, total })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
