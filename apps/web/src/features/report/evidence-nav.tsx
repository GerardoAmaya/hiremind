'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { EvidenceTarget } from '@/lib/report/report';

export interface EvidenceRequest {
  readonly target: EvidenceTarget;
  /** Cambia en cada clic: dos clics a la misma evidencia vuelven a navegar. */
  readonly nonce: number;
}

interface EvidenceNav {
  readonly request: EvidenceRequest | null;
  readonly go: (target: EvidenceTarget) => void;
}

const EvidenceNavContext = createContext<EvidenceNav | null>(null);

/**
 * Bus de navegación del informe hacia las secciones 01-03: el informe publica a qué ítem ir y
 * cada sección, cuando tiene sus datos, hace su parte (pestaña, scroll, foco, salto del audio).
 */
export function EvidenceNavProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<EvidenceRequest | null>(null);
  const go = useCallback((target: EvidenceTarget) => {
    setRequest((current) => ({ target, nonce: (current?.nonce ?? 0) + 1 }));
  }, []);
  const value = useMemo(() => ({ request, go }), [request, go]);
  return <EvidenceNavContext.Provider value={value}>{children}</EvidenceNavContext.Provider>;
}

/** Navegar a una evidencia (no hace nada fuera del detalle de entrevista). */
export function useEvidenceGo(): ((target: EvidenceTarget) => void) | null {
  return useContext(EvidenceNavContext)?.go ?? null;
}

// La variante cuya `section` admite S (las citas comparten variante para conductual y defensa).
type SectionTarget<S extends EvidenceTarget['section']> = EvidenceTarget extends infer T
  ? T extends { section: infer X }
    ? S extends X
      ? T
      : never
    : never
  : never;

/**
 * Ejecuta `handle` una vez por petición dirigida a `section`, cuando `ready` es true. Si la
 * sección aún carga, la petición espera; `handle` devuelve false si todavía no pudo resolverla.
 */
export function useEvidenceRequest<S extends EvidenceTarget['section']>(
  section: S,
  ready: boolean,
  handle: (target: SectionTarget<S>) => boolean | void,
) {
  const request = useContext(EvidenceNavContext)?.request ?? null;
  const handled = useRef(0);
  const handleRef = useRef(handle);
  useEffect(() => {
    handleRef.current = handle;
  });
  useEffect(() => {
    if (!ready || !request || request.target.section !== section) return;
    if (handled.current === request.nonce) return;
    const done = handleRef.current(request.target as SectionTarget<S>);
    if (done !== false) handled.current = request.nonce;
  }, [request, ready, section]);
}

/** Lleva un elemento a la vista y le da el foco (respeta reducir movimiento). */
export function revealElement(el: HTMLElement | null, reduce: boolean): boolean {
  if (!el) return false;
  if (typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  }
  if (!el.hasAttribute('tabindex') && !/^(A|BUTTON|INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
    el.setAttribute('tabindex', '-1');
  }
  el.focus({ preventScroll: true });
  return true;
}
