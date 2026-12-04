'use client';

import { useTranslations } from 'next-intl';
import { Button, cn } from '@hiremind/ui';
import type { TourId } from '@/lib/tour/tours';
import { useTours } from './tour-provider';

/**
 * Botón "? Ver tour" para repetir el recorrido de la sección (o uno concreto con `tourId`).
 * No se pinta si la ruta no tiene recorrido.
 */
export function TourButton({ tourId, className }: { tourId?: TourId; className?: string }) {
  const t = useTranslations('tours');
  const { primary, available, start, activeId } = useTours();
  const id = tourId ?? primary?.id;
  if (!id || !available.some((def) => def.id === id)) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => {
        start(id);
      }}
      disabled={activeId !== null}
      aria-label={t('ui.replayNamed', { name: t(`${id}.name`) })}
      className={cn('gap-1.5', className)}
    >
      <span
        aria-hidden
        className="inline-flex size-4 items-center justify-center border border-current text-[0.625rem] leading-none"
      >
        ?
      </span>
      {t('ui.replay')}
    </Button>
  );
}
