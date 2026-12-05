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
 * Solo anima opacity y transform (sin cambio de layout, CLS 0); el CSS está en base.css. Un bloque
 * enfocado o saltado (Fin) se revela igual, y al volver a la misma página en la pestaña no se
 * arma nada.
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
    // Una sola vez por página y pestaña: al volver (atrás del navegador) el efecto corre antes de
    // que se restaure el scroll y armaría bloques que el usuario ya vio, incluida la tarjeta que
    // acaba de abrir. Lo ya armado (StrictMode monta dos veces) se sigue observando. Sin
    // sessionStorage (modo privado estricto) se revela siempre.
    const seenKey = `hm-reveal:${window.location.pathname}`;
    let revisit = false;
    try {
      revisit = window.sessionStorage.getItem(seenKey) !== null;
      window.sessionStorage.setItem(seenKey, '1');
    } catch {
      // Sin almacenamiento: no se recuerda la visita.
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.setAttribute(REVEAL_STATE_ATTR, 'in');
          observer.unobserve(entry.target);
        }
      },
      // Borde superior "infinito": un salto (Fin, ancla) que pasa por encima de un bloque también
      // lo revela. Abajo se revela un poco antes de llegar al borde: el movimiento termina a la vista.
      { rootMargin: '100000px 0px -6% 0px' },
    );
    // Primero todas las lecturas de layout y después las escrituras: alternarlas forzaría un
    // recálculo de estilos por bloque durante la hidratación.
    const viewport = window.innerHeight;
    const toArm = [...root.querySelectorAll<HTMLElement>(`[${REVEAL_ATTR}]`)].filter((element) => {
      const state = element.getAttribute(REVEAL_STATE_ATTR);
      if (state === 'in') return false;
      // Ya armado (StrictMode monta dos veces): se vuelve a observar sin medir.
      if (state === 'armed') return true;
      return !revisit && element.getBoundingClientRect().top >= viewport;
    });
    for (const element of toArm) {
      element.setAttribute(REVEAL_STATE_ATTR, 'armed');
      observer.observe(element);
    }
    // Un control que recibe el foco dentro de un bloque oculto lo revela al instante: nada
    // enfocado queda invisible aunque el navegador desplace lo justo.
    const onFocusIn = (event: FocusEvent) => {
      if (!(event.target instanceof Element)) return;
      const armed = event.target.closest(`[${REVEAL_ATTR}][${REVEAL_STATE_ATTR}="armed"]`);
      if (armed === null) return;
      armed.setAttribute(REVEAL_STATE_ATTR, 'in');
      observer.unobserve(armed);
    };
    document.addEventListener('focusin', onFocusIn);
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', onFocusIn);
    };
  }, [scope]);
  return null;
}
