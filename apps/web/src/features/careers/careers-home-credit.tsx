'use client';

import Link from 'next/link';
import { useSyncExternalStore, type ReactNode } from 'react';
import { lastCareersCompanyHref } from '@/lib/candidate/back-navigation';

const subscribe = () => () => undefined;

/**
 * Crédito de la barra genérica ("Proceso de selección con HireMind AI"). Lleva al inicio de la
 * empresa por la que llegó el candidato (su página de empleos, recordada en la pestaña). Si no se
 * sabe cuál es (pestaña nueva, link del correo), queda como texto: nunca manda a la landing.
 */
export function CareersHomeCredit({ children }: { children: ReactNode }) {
  // sessionStorage solo existe en el navegador: el servidor y la hidratación pintan el texto.
  const href = useSyncExternalStore(
    subscribe,
    () => lastCareersCompanyHref(),
    () => null,
  );
  if (href === null) return <p className="text-sm text-text-3">{children}</p>;
  return (
    <Link
      href={href}
      className="rounded-sm text-sm text-text-3 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {children}
    </Link>
  );
}
