'use client';

import { usePathname } from 'next/navigation';

/**
 * Línea de terminal con la ruta pedida ("GET /careers/acme → 404"): el momento dev de la página
 * 404. Solo la ruta (sin query ni fragmento: pueden traer tokens).
 */
export function RequestedPath({ status }: { status: string }) {
  const pathname = usePathname();
  return (
    <p className="overflow-hidden text-ellipsis whitespace-nowrap font-mono text-xs text-text-3">
      <span className="text-text-2">GET</span> {pathname || '/'} <span aria-hidden>→</span>{' '}
      <span className="text-amber-text">{status}</span>
    </p>
  );
}
