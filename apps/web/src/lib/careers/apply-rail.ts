/**
 * Lógica pura del atajo para aplicar (ApplyRail): cuándo se muestra y a dónde lleva el foco.
 * Sin React ni listeners de scroll: la alimentan IntersectionObserver y los tests.
 */

/** Aire entre el final del panel y el riel (mt-4), incluido en lo que el riel necesita. */
export const RAIL_GAP = 16;
/** La barra móvil se esconde un poco antes de que el panel asome (px), para no tapar lo de arriba. */
export const BAR_PANEL_MARGIN = 120;
/**
 * Margen superior "infinito" de los observadores: así "intersecta" equivale a "está por encima de
 * la línea" y un salto (tecla Fin, ancla) que cruza la ventana entera también dispara el aviso.
 */
export const ABOVE_MARGIN = 100_000;

export interface RailGeometry {
  /** Borde superior del panel respecto de la ventana (negativo: ya subió). */
  readonly panelTop: number;
  /** Final del panel (el centinela que va justo debajo). */
  readonly sentinelTop: number;
  /** Alto del riel más su separación del panel. */
  readonly railNeed: number;
  /** Alto del carril bajo el panel (0 si está oculto, como en móvil). */
  readonly areaHeight: number;
  readonly viewportHeight: number;
}

/**
 * Riel de escritorio: el encabezado del panel ya subió (sus campos no se ven) y el hueco de abajo
 * está a la vista con sitio para el riel. Así aparece justo donde la columna quedaría vacía y,
 * si la descripción es larga, se queda fijo arriba (sticky) mientras se lee. Si el carril es más
 * corto que el riel (columna izquierda breve), no aparece: nunca se recorta ni pisa el pie.
 */
export function railVisible(geometry: RailGeometry): boolean {
  const { panelTop, sentinelTop, railNeed, areaHeight, viewportHeight } = geometry;
  return (
    railNeed > 0 &&
    areaHeight >= railNeed &&
    panelTop < 0 &&
    sentinelTop + railNeed <= viewportHeight
  );
}

/** El encabezado de la ficha (con su botón "Aplicar") ya quedó por encima de la ventana. */
export function heroPassed(heroBottom: number): boolean {
  return heroBottom <= 0;
}

/** El panel ya asoma, está por asomar (margen) o quedó arriba: la barra móvil sobra. */
export function panelNear(panelTop: number, viewportHeight: number): boolean {
  return panelTop < viewportHeight + BAR_PANEL_MARGIN;
}

/**
 * Barra móvil: ya se pasó el encabezado (y su botón "Aplicar") y el panel todavía no está cerca.
 * Con el panel a la vista (o ya pasado) se esconde: nunca tapa el formulario ni el pie.
 */
export function barVisible(passed: boolean, near: boolean): boolean {
  return passed && !near;
}

/**
 * rootMargin cuyo "intersecta" cambia justo cuando el borde superior del objetivo cruza una línea
 * horizontal: `offsetFromBottom` mueve el borde inferior de la ventana (p. ej. "-240px", "-100%"
 * para el borde superior o "120px" para un poco más abajo del borde inferior).
 */
export function aboveLineMargin(offsetFromBottom: string): string {
  return `${String(ABOVE_MARGIN)}px 0px ${offsetFromBottom} 0px`;
}

const FIELD =
  'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])';
const CONTROL = 'button:not([disabled]), a[href]';

/**
 * Primer campo del panel (nombre, en el formulario de invitado); si aún no hay campos (cargando o
 * aplicar con perfil), el primer control; si tampoco, el propio panel (tabIndex -1).
 */
export function firstFocusTarget(panel: HTMLElement): HTMLElement {
  return (
    panel.querySelector<HTMLElement>(FIELD) ?? panel.querySelector<HTMLElement>(CONTROL) ?? panel
  );
}

/**
 * Lleva al panel y enfoca su primer campo. Con movimiento reducido el salto es instantáneo; el
 * foco va sin desplazar (preventScroll) para no cortar el desplazamiento suave.
 */
export function goToPanel(panel: HTMLElement, reducedMotion: boolean): void {
  panel.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  firstFocusTarget(panel).focus({ preventScroll: true });
}
