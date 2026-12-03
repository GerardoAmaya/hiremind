'use client';

import { useTranslations } from 'next-intl';
import { safeDevLink } from '@/lib/hiring/status';

/**
 * Enlace de prueba (solo fuera de producción la API manda devOnlyMagicLink). Se muestra como en F1
 * con las invitaciones, y solo si apunta al área del candidato.
 */
export function DevLink({ raw }: { raw: string | undefined }) {
  const t = useTranslations('interviews');
  const link = safeDevLink(raw);
  if (!link) return null;
  return (
    <span className="mt-2 block break-all font-mono text-xs">
      {t('devLink')}{' '}
      <a href={link} target="_blank" rel="noopener noreferrer" className="text-candidate underline">
        {link}
      </a>
    </span>
  );
}
