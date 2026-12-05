import { getTranslations } from 'next-intl/server';
import type { BenefitSummary } from '@hiremind/shared';
import { Folio } from './folio';
import { CAREERS_SECTION_IDS } from '@/lib/careers/anchors';

/**
 * Sección 03, beneficios: lo que ofrecen las vacantes abiertas, ya resumido por la API (sin
 * repetir mayúsculas ni espacios, de lo más común a lo menos, hasta 9). Cada celda dice en cuántas
 * vacantes aparece: el candidato sabe si es de toda la empresa o de un puesto. Rejilla de líneas de
 * 1 px, sin tarjetas ni íconos. Sin beneficios no se pinta (y el masthead no la enlaza).
 */
export async function BenefitsSection({
  benefits,
  total,
  folio,
}: {
  benefits: readonly BenefitSummary[];
  /** Vacantes sobre las que se contó (las de la lista). */
  total: number;
  folio: string;
}) {
  if (benefits.length === 0 || total === 0) return null;
  const t = await getTranslations('careers.benefits');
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
        <p className="max-w-[60ch] text-pretty text-lg text-text-2">{t('lede')}</p>
      </div>
      {/* Bordes por celda (derecho e inferior) más el superior e izquierdo del contenedor: una
          fila incompleta no deja un bloque gris vacío. */}
      <ul
        data-reveal="stagger"
        className="mt-8 grid border-l border-t border-border sm:grid-cols-2 lg:grid-cols-3"
      >
        {benefits.map((benefit) => (
          <li
            key={benefit.label}
            className="flex min-h-[5.5rem] flex-col justify-between gap-3 border-b border-r border-border px-5 py-4"
          >
            <span className="text-pretty break-words text-base leading-snug text-foreground">
              {benefit.label}
            </span>
            <span className="font-mono text-xs tabular-nums text-text-2">
              {benefit.count >= total
                ? t('scopeAll', { total })
                : t('scope', { count: benefit.count, total })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
