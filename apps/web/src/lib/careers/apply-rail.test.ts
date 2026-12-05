// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  ABOVE_MARGIN,
  aboveLineMargin,
  BAR_PANEL_MARGIN,
  barVisible,
  heroPassed,
  focusTarget,
  panelAwaitsApplication,
  panelNear,
  railCtaReady,
  railVisible,
  type RailGeometry,
} from './apply-rail';

// Ventana de laptop (1440x900): panel de ~1270 px y riel de ~190 px con su separación.
const base: RailGeometry = {
  panelTop: 525,
  sentinelTop: 1795,
  railNeed: 192,
  areaHeight: 281,
  viewportHeight: 900,
};

describe('apply rail visibility', () => {
  it('stays hidden while the panel fields are on screen', () => {
    expect(railVisible(base)).toBe(false);
    // Final del panel ya visible pero su encabezado también: el riel duplicaría el panel.
    expect(railVisible({ ...base, panelTop: 10, sentinelTop: 600 })).toBe(false);
  });

  it('appears once the panel head scrolled away and there is room below it', () => {
    expect(railVisible({ ...base, panelTop: -700, sentinelTop: 591 })).toBe(true);
    // Justo en el límite: cabe exacto.
    expect(railVisible({ ...base, panelTop: -700, sentinelTop: 900 - 192 })).toBe(true);
    // Un píxel menos de sitio: todavía no.
    expect(railVisible({ ...base, panelTop: -700, sentinelTop: 900 - 191 })).toBe(false);
  });

  it('stays visible (sticky) after the panel left the screen entirely', () => {
    expect(railVisible({ ...base, panelTop: -2400, sentinelTop: -1100, areaHeight: 1600 })).toBe(
      true,
    );
  });

  it('never shows when the lane under the panel is shorter than the rail or hidden', () => {
    expect(railVisible({ ...base, panelTop: -700, sentinelTop: 400, areaHeight: 120 })).toBe(false);
    // Móvil: el carril está oculto (alto 0) y el riel no se mide.
    expect(railVisible({ ...base, panelTop: -700, sentinelTop: 400, areaHeight: 0 })).toBe(false);
    expect(railVisible({ ...base, panelTop: -700, sentinelTop: 400, railNeed: 0 })).toBe(false);
  });

  it('mobile bar shows between the hero and the panel only', () => {
    expect(heroPassed(12)).toBe(false);
    expect(heroPassed(0)).toBe(true);
    expect(panelNear(844 + BAR_PANEL_MARGIN + 1, 844)).toBe(false);
    expect(panelNear(844 + BAR_PANEL_MARGIN - 1, 844)).toBe(true);
    // Panel ya arriba (pasado): sigue "cerca", la barra no vuelve sobre el pie.
    expect(panelNear(-900, 844)).toBe(true);
    expect(barVisible(false, false)).toBe(false);
    expect(barVisible(true, false)).toBe(true);
    expect(barVisible(true, true)).toBe(false);
  });

  it('builds a root margin whose top edge is effectively unbounded', () => {
    expect(aboveLineMargin('-192px')).toBe(`${String(ABOVE_MARGIN)}px 0px -192px 0px`);
    expect(aboveLineMargin('-100%')).toBe(`${String(ABOVE_MARGIN)}px 0px -100% 0px`);
  });

  it('offers the rail button only once the whole panel (and its submit) left the screen', () => {
    expect(railCtaReady(120)).toBe(false);
    expect(railCtaReady(0)).toBe(true);
    expect(railCtaReady(-800)).toBe(true);
  });
});

describe('apply rail panel helpers', () => {
  it('knows whether the panel still asks for an application', () => {
    const panel = document.createElement('div');
    panel.innerHTML = '<div aria-busy="true"></div>';
    expect(panelAwaitsApplication(panel)).toBe(true);
    panel.innerHTML = '<form><input /></form>';
    expect(panelAwaitsApplication(panel)).toBe(true);
    // "Revisa tu correo" / "ya aplicaste": sin formulario.
    panel.innerHTML = '<h2 tabindex="-1">Check your email</h2><button>Retry</button>';
    expect(panelAwaitsApplication(panel)).toBe(false);
  });

  it('focuses the panel heading, never a form control (keeps the apply_start metric honest)', () => {
    const panel = document.createElement('div');
    panel.innerHTML = '<form><h2>Apply</h2><input aria-label="Name" /></form>';
    const target = focusTarget(panel);
    expect(target.tagName).toBe('H2');
    expect(target.getAttribute('tabindex')).toBe('-1');
    const empty = document.createElement('div');
    expect(focusTarget(empty)).toBe(empty);
  });
});
