'use client';

import { useEffect } from 'react';

/** Atributo que marca un bloque a revelar ("block": el bloque entero; "stagger": sus hijos). */
export const REVEAL_ATTR = 'data-reveal';
/** Estado que pone el script: "armed" (oculto, esperando) o "in" (ya revelado). */
export const REVEAL_STATE_ATTR = 'data-reveal-state';

export interface ScrollRevealProps {
  /** id del contenedor donde buscar los bloques; sin él, todo el documento. */
  readonly scope?: string | undefined;
}

/**
 * Revela bloques al entrar en pantalla, una sola vez (IntersectionObserver, sin escuchar scroll).
 * Mejora progresiva: el HTML del servidor siempre se ve; tras hidratar, solo se "arman" (ocultan)
 * los bloques que todavía están debajo del borde inferior, así nada visible parpadea ni se mueve
 * y el LCP no espera. Con prefers-reduced-motion o sin IntersectionObserver no hace nada. El
 * estado vive en un atributo que React no controla (data-reveal-state): un re-render no lo borra.
 * Solo anima opacity y transform (sin cambio de layout, CLS 0); el CSS está en base.css.
 */
export function ScrollReveal({ scope }: ScrollRevealProps) {
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const root = scope === undefined ? document : document.getElementById(scope);
    if (root === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.setAttribute(REVEAL_STATE_ATTR, 'in');
          observer.unobserve(entry.target);
        }
      },
      // Se revela un poco antes de llegar al borde: el movimiento termina a la vista.
      { rootMargin: '0px 0px -6% 0px' },
    );
    const viewport = window.innerHeight;
    for (const element of root.querySelectorAll<HTMLElement>(`[${REVEAL_ATTR}]`)) {
      const state = element.getAttribute(REVEAL_STATE_ATTR);
      if (state === 'in') continue;
      // Ya armado (StrictMode monta dos veces): se vuelve a observar sin medir.
      if (state !== 'armed') {
        if (element.getBoundingClientRect().top < viewport) continue;
        element.setAttribute(REVEAL_STATE_ATTR, 'armed');
      }
      observer.observe(element);
    }
    return () => {
      observer.disconnect();
    };
  }, [scope]);
  return null;
}
