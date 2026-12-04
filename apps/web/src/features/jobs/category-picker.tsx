'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { JobCategory } from '@hiremind/shared';
import { ChoiceTiles } from '@hiremind/ui';
import { CATEGORY_FAMILIES, isCategorySupported, JOB_CATEGORIES } from '@/lib/hiring/job-form';

/** Trazos de 24x24 a 1.5 px, en currentColor: heredan el tono de la celda. */
function Glyph({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="square"
      strokeLinejoin="miter"
      className="size-5"
    >
      {children}
    </svg>
  );
}

const ICONS: Record<JobCategory, ReactNode> = {
  // Corchetes y barra: código.
  ENGINEERING: (
    <Glyph>
      <path d="M8 6 3 12l5 6M16 6l5 6-5 6M13.5 4l-3 16" />
    </Glyph>
  ),
  // Lupa sobre una marca de falla.
  QA: (
    <Glyph>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 6 6M8 8.5l5 4M13 8.5l-5 4" />
    </Glyph>
  ),
  // Columnas de un tablero priorizado.
  PRODUCT: (
    <Glyph>
      <path d="M3 4h18M3 20h18" />
      <rect x="4" y="7" width="4.5" height="10" />
      <rect x="10" y="7" width="4.5" height="6.5" />
      <rect x="16" y="7" width="4" height="3.5" />
    </Glyph>
  ),
  // Portapapeles con lista de control.
  AUDIT: (
    <Glyph>
      <path d="M8 4H5v17h14V4h-3" />
      <rect x="8" y="2.5" width="8" height="3" />
      <path d="m8 11 1.5 1.5L12 10M8 16.5l1.5 1.5L12 15.5M14 11.5h3M14 17h3" />
    </Glyph>
  ),
  // Libro mayor: columnas de debe y haber.
  ACCOUNTING: (
    <Glyph>
      <rect x="3.5" y="3.5" width="17" height="17" />
      <path d="M12 3.5v17M3.5 8.5h17M6 12h3.5M6 15.5h3.5M14.5 12H18M14.5 15.5H18" />
    </Glyph>
  ),
  // Dos personas.
  HR: (
    <Glyph>
      <circle cx="8.5" cy="8" r="3" />
      <path d="M3 20v-2.5A4.5 4.5 0 0 1 7.5 13h2a4.5 4.5 0 0 1 4.5 4.5V20" />
      <circle cx="16.5" cy="9" r="2.5" />
      <path d="M16 13.5h1a4 4 0 0 1 4 4V20" />
    </Glyph>
  ),
};

/**
 * Categoría del puesto (F4.5), lo primero del asistente: decide el tipo de reto y las plantillas.
 * Agrupado por familias (Tecnología, Producto, Finanzas y control, Personas). Desde F4.5b todas se
 * pueden elegir; si el contrato vuelve a marcar alguna como no publicable, se ve como "próximamente".
 */
export function CategoryPicker({
  value,
  onChange,
  error,
}: {
  value: JobCategory;
  onChange: (category: JobCategory) => void;
  error?: string | undefined;
}) {
  const t = useTranslations('jobWizard.category');
  return (
    <ChoiceTiles
      name="job-category"
      legend={t('legend')}
      hint={t('hint')}
      value={value}
      onChange={onChange}
      error={error}
      groups={CATEGORY_FAMILIES.map((family) => ({
        label: t(`families.${family.id}`),
        values: family.categories,
      }))}
      options={JOB_CATEGORIES.map((category) => {
        const supported = isCategorySupported(category);
        return {
          value: category,
          label: t(`items.${category}.label`),
          description: t(`items.${category}.description`),
          icon: ICONS[category],
          disabled: !supported,
          ...(supported ? {} : { badge: t('soon') }),
        };
      })}
    />
  );
}
