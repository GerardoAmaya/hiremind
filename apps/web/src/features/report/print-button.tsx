'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@hiremind/ui';

/**
 * "Descargar PDF" del informe de solo lectura: abre el diálogo de impresión del navegador
 * (Guardar como PDF). La hoja de impresión (print.css + clases print:) deja A4 en tema claro,
 * sin navegación ni botones. No sube nada a ningún servidor.
 */
export function PrintButton({ className }: { className?: string }) {
  const t = useTranslations('share.print');
  return (
    <Button
      variant="primary"
      size="sm"
      className={className}
      onClick={() => {
        window.print();
      }}
      aria-describedby="report-print-hint"
    >
      {t('action')}
      <span id="report-print-hint" className="sr-only">
        {t('hint')}
      </span>
    </Button>
  );
}
