import { describe, expect, it } from 'vitest';
import {
  BRAND_BACKGROUNDS,
  BRAND_HEX_PATTERN,
  BRAND_TEXT_CONTRAST,
  BRAND_UI_CONTRAST,
  brandTokensSchema,
  contrastRatio,
  deriveBrand,
  deriveBrandTokens,
  type BrandTokens,
} from './brand-color.js';

/** Cada par de salida cumple su objetivo en ambos temas. */
function expectAccessible(tokens: BrandTokens): void {
  for (const theme of ['dark', 'light'] as const) {
    const { page, panel } = BRAND_BACKGROUNDS[theme];
    const t = tokens[theme];
    for (const background of [page, panel]) {
      expect(contrastRatio(t.brandText, background)).toBeGreaterThanOrEqual(BRAND_TEXT_CONTRAST);
      expect(contrastRatio(t.brandMark, background)).toBeGreaterThanOrEqual(BRAND_UI_CONTRAST);
    }
    expect(contrastRatio(t.brand, page)).toBeGreaterThanOrEqual(BRAND_UI_CONTRAST);
    expect(contrastRatio(t.onBrand, t.brand)).toBeGreaterThanOrEqual(BRAND_TEXT_CONTRAST);
    // El hover es un relleno sólido: el texto sigue en AA al pasar el cursor.
    expect(contrastRatio(t.onBrand, t.brandHover)).toBeGreaterThanOrEqual(BRAND_TEXT_CONTRAST);
    for (const value of Object.values(t)) expect(value).toMatch(BRAND_HEX_PATTERN);
  }
  expect(brandTokensSchema.safeParse(tokens).success).toBe(true);
}

/** Distancia simple entre dos hex (máximo de los canales, 0-255). */
function channelDistance(a: string, b: string): number {
  const parse = (hex: string) =>
    [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16));
  const [x, y] = [parse(a), parse(b)];
  return Math.max(...x.map((value, index) => Math.abs(value - (y[index] ?? 0))));
}

describe('contrastRatio', () => {
  it('matches the WCAG reference values', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    // El par clásico de AA: #767676 sobre blanco es 4.54:1.
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 1);
  });
});

describe('deriveBrandTokens', () => {
  it('hover fills keep AA text for colors that failed with an alpha hover (#3377cc, #e11d48)', () => {
    for (const hex of ['#3377cc', '#e11d48']) {
      const tokens = deriveBrandTokens(hex);
      expect(tokens).not.toBeNull();
      if (tokens === null) continue;
      for (const theme of ['dark', 'light'] as const) {
        const t = tokens[theme];
        expect(t.brandHover).not.toBe(t.brand);
        expect(contrastRatio(t.onBrand, t.brandHover)).toBeGreaterThanOrEqual(
          contrastRatio(t.onBrand, t.brand),
        );
      }
    }
  });

  it('the system amber yields the system amber tokens (dark exact, light within tolerance)', () => {
    const tokens = deriveBrandTokens('#ffb224');
    expect(tokens).not.toBeNull();
    if (tokens === null) return;
    expect(tokens.dark).toMatchObject({
      brand: '#ffb224',
      brandText: '#ffb224',
      brandMark: '#ffb224',
      onBrand: '#0b0c0e',
    });
    // Texto oscuro: el hover aclara el relleno (nunca lo acerca al texto).
    expect(tokens.dark.brandHover).not.toBe('#ffb224');
    // En claro, el sistema usa #8a5800 (texto) y #a87200 (marcas): el mínimo que pasa queda cerca.
    expect(channelDistance(tokens.light.brandText, '#8a5800')).toBeLessThanOrEqual(24);
    expect(channelDistance(tokens.light.brandMark, '#a87200')).toBeLessThanOrEqual(24);
    expectAccessible(tokens);
  });

  it('keeps an already accessible saturated blue and only lifts it where needed', () => {
    const result = deriveBrand('#0057ff');
    expect(result.tokens).not.toBeNull();
    if (result.tokens === null) return;
    expect(result.tokens.light.brand).toBe('#0057ff');
    expect(result.tokens.light.brandText).toBe('#0057ff');
    expect(result.tokens.light.onBrand).toBe('#ffffff');
    // En oscuro el azul se aclara para leerse sobre el grafito.
    expect(result.tokens.dark.brandText).not.toBe('#0057ff');
    expect(result.adjusted).toContain('dark');
    expectAccessible(result.tokens);
  });

  it('pure red: accessible in both themes', () => {
    const tokens = deriveBrandTokens('#ff0000');
    expect(tokens).not.toBeNull();
    if (tokens !== null) expectAccessible(tokens);
  });

  it('mid grey: accessible in both themes', () => {
    const tokens = deriveBrandTokens('#808080');
    expect(tokens).not.toBeNull();
    if (tokens !== null) expectAccessible(tokens);
  });

  it('navy on dark: text and marks are lifted, the fill stays recognisable', () => {
    const tokens = deriveBrandTokens('#001f3f');
    // Si hay tokens, cumplen; si el relleno tuviera que moverse demasiado, null (ámbar).
    if (tokens !== null) {
      expectAccessible(tokens);
      expect(tokens.light.brand).toBe('#001f3f');
    }
  });

  it('extremes that would lose the color fall back to amber (null)', () => {
    // Negro sobre grafito: el relleno tendría que volverse gris medio. Blanco y amarillo puro
    // sobre el tema claro: igual, al revés.
    for (const hex of ['#000000', '#ffffff', '#ffff00']) {
      const result = deriveBrand(hex);
      if (result.tokens !== null) expectAccessible(result.tokens);
      else expect(result.adjusted).toEqual([]);
    }
    expect(deriveBrandTokens('#000000')).toBeNull();
    expect(deriveBrandTokens('#ffffff')).toBeNull();
  });

  it('every output pair meets its target across a sweep of hues and lightness', () => {
    let derived = 0;
    for (let r = 0; r <= 255; r += 51) {
      for (let g = 0; g <= 255; g += 51) {
        for (let b = 0; b <= 255; b += 51) {
          const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
          const tokens = deriveBrandTokens(hex);
          if (tokens !== null) {
            derived += 1;
            expectAccessible(tokens);
          }
        }
      }
    }
    // La mayoría de los colores se pueden usar (el ámbar es la excepción, no la regla).
    expect(derived).toBeGreaterThan(100);
  });

  it('refuses anything that is not a lowercase #rrggbb (never builds CSS from it)', () => {
    for (const bad of [
      '#000;}body{display:none',
      '#FFB224',
      'ffb224',
      '#fff',
      'red',
      '',
      null,
      undefined,
    ]) {
      expect(deriveBrandTokens(bad)).toBeNull();
    }
  });
});
