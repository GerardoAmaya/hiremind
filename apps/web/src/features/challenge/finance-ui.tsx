'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';
import type { SignedUrl } from '@hiremind/shared';
import { Button, cn, HudFrame, Notice } from '@hiremind/ui';

/**
 * Piezas comunes de los casos de finanzas (contabilidad y auditoría), para el reclutador y el
 * candidato: formato de montos, franja de datos del caso, tablas sobrias y el botón de descarga
 * del Excel con URL firmada.
 */

/** Montos con 2 decimales en el idioma de la interfaz; con moneda si se pasa. */
export function useMoney(currency?: string) {
  const locale = useLocale();
  return useMemo(() => {
    const plain = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    let withCurrency: Intl.NumberFormat = plain;
    if (currency) {
      try {
        withCurrency = new Intl.NumberFormat(locale, {
          style: 'currency',
          currency,
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
      } catch {
        // Código de moneda que el navegador no conoce: sin símbolo.
      }
    }
    return {
      plain: (n: number) => plain.format(n),
      money: (n: number) => withCurrency.format(n),
    };
  }, [locale, currency]);
}

/** "2026-10" -> "octubre de 2026" / "October 2026" (en UTC: es un mes contable, no una hora). */
export function useMonth() {
  const locale = useLocale();
  return (period: string) => {
    const [y, m] = period.split('-').map(Number);
    if (!y || !m) return period;
    return new Intl.DateTimeFormat(locale, {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(y, m - 1, 1)));
  };
}

export function useDay() {
  const locale = useLocale();
  return (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(`${iso}T00:00:00Z`),
    );
}

/** Franja de datos del caso (empresa, periodo, banco...): celdas con etiqueta mono. */
export function FactStrip({
  facts,
  className,
}: {
  facts: readonly { key: string; label: string; value: ReactNode; mono?: boolean }[];
  className?: string;
}) {
  return (
    <dl
      className={cn(
        'grid grid-cols-2 gap-px border border-border bg-border sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]',
        className,
      )}
    >
      {facts.map((fact) => (
        <div key={fact.key} className="min-w-0 space-y-1 bg-panel px-4 py-3">
          <dt className="label-mono text-text-3">{fact.label}</dt>
          <dd
            className={cn(
              'break-words',
              fact.mono ? 'font-mono text-sm tabular-nums' : 'font-condensed text-lg font-medium',
            )}
          >
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export interface SheetColumn<T> {
  readonly key: string;
  readonly header: string;
  readonly cell: (row: T) => ReactNode;
  readonly align?: 'left' | 'right';
  readonly mono?: boolean;
  /** Celda de encabezado de fila (th scope=row). */
  readonly rowHeader?: boolean;
  readonly className?: string;
}

/** Tabla de solo lectura con aire de hoja de cálculo: montos en mono, alineados a la derecha. */
export function SheetTable<T>({
  label,
  columns,
  rows,
  rowKey,
  footer,
}: {
  label: string;
  columns: readonly SheetColumn<T>[];
  rows: readonly T[];
  rowKey: (row: T, index: number) => string;
  footer?: ReactNode;
}) {
  return (
    // Con scroll propio: enfocable para recorrerla con el teclado (WCAG 2.1.1). Sin rol de región:
    // la sección que la contiene ya se llama igual; la tabla lleva su propio nombre.
    <div tabIndex={0} className="overflow-x-auto border border-border bg-panel">
      <table aria-label={label} className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-border">
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={cn(
                  'label-mono whitespace-nowrap px-3 py-2.5 font-normal text-text-3',
                  column.align === 'right' && 'text-right',
                )}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row, index) => (
            <tr key={rowKey(row, index)} className="align-top">
              {columns.map((column) => {
                const Cell = column.rowHeader ? 'th' : 'td';
                return (
                  <Cell
                    key={column.key}
                    scope={column.rowHeader ? 'row' : undefined}
                    className={cn(
                      'px-3 py-2 font-normal',
                      column.align === 'right' && 'whitespace-nowrap text-right',
                      column.mono ? 'font-mono tabular-nums' : 'text-text-2',
                      column.className,
                    )}
                  >
                    {column.cell(row)}
                  </Cell>
                );
              })}
            </tr>
          ))}
        </tbody>
        {footer ? <tfoot className="border-t border-border">{footer}</tfoot> : null}
      </table>
    </div>
  );
}

/** Ícono de hoja con flecha (sin emoji). */
function SheetGlyph() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="square"
      className="size-4"
    >
      <path d="M3 1.75h7l3 3v9.5H3z" />
      <path d="M3 6.5h10M3 10h10M7.5 6.5v7.75" />
    </svg>
  );
}

/** Navegación a la URL firmada (objeto para poder simularla en las pruebas: jsdom no navega). */
export const downloads = {
  open(url: string) {
    window.location.assign(url);
  },
};

/**
 * Descarga del Excel del caso: pide una URL firmada y corta a la API en el momento del clic (nunca
 * se guarda) y navega a ella; el archivo se descarga sin salir de la página. La URL solo se usa si
 * es https (o http en local), por si una respuesta inesperada trae otra cosa.
 */
export function WorkbookButton({
  fetchUrl,
  label,
  busyLabel,
  errorLabel,
  hint,
  size = 'md',
  variant = 'outline',
  onError,
}: {
  fetchUrl: () => Promise<SignedUrl>;
  label: string;
  busyLabel: string;
  errorLabel: string;
  hint?: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'primary' | 'outline';
  /** Para que quien llama reaccione a 401/409 (p. ej. sesión perdida). Devuelve true si lo manejó. */
  onError?: (error: unknown) => boolean;
}) {
  const t = useTranslations('financeCase');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const download = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const { url } = await fetchUrl();
      const parsed = new URL(url);
      const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
      if (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) {
        throw new Error('unsafe url');
      }
      downloads.open(parsed.toString());
    } catch (error) {
      if (!onError?.(error)) setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <Button variant={variant} size={size} loading={busy} onClick={() => void download()}>
        <SheetGlyph />
        {busy ? busyLabel : label}
        <span className="font-mono text-[0.6875rem] opacity-70">.xlsx</span>
      </Button>
      {hint ? <p className="text-xs text-text-3">{hint}</p> : null}
      <div aria-live="polite">
        {failed ? (
          <Notice tone="fail" label={t('downloadFailedLabel')}>
            {errorLabel}
          </Notice>
        ) : null}
      </div>
    </div>
  );
}

/** Marco de la tarea del caso (lo último de la columna, en ámbar). */
export function TaskBlock({ id, title, task }: { id: string; title: string; task: string }) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h3 id={id} className="label-mono text-amber-text">
        {title}
      </h3>
      <HudFrame className="p-5">
        <p className="whitespace-pre-wrap leading-7 text-foreground">{task}</p>
      </HudFrame>
    </section>
  );
}
