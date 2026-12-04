// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { THEME_BACKGROUND } from './theme';

/*
 * Contraste WCAG 2.2 AA de los pares de tokens que de verdad usa la interfaz, en ambos temas.
 * Lee tokens.css (la única fuente de color), así que un cambio de paleta que baje de AA rompe CI.
 */

const css = readFileSync(fileURLToPath(new URL('../styles/tokens.css', import.meta.url)), 'utf8');

/** Declaraciones `--hm-*: #hex;` del primer bloque que empieza con `selector {`. */
function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`No se encontró el bloque ${selector}`);
  const end = css.indexOf('}', start);
  const body = css.slice(start, end);
  const vars: Record<string, string> = {};
  for (const match of body.matchAll(/--(hm-[\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)) {
    const [, name, value] = match;
    if (name && value) vars[name] = value.toLowerCase();
  }
  return vars;
}

type Rgb = readonly [number, number, number];

function rgb(hex: string): Rgb {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16)) as unknown as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function ratio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Tinte translúcido (p. ej. bg-pass/10) compuesto sobre un fondo opaco. */
function tint(color: Rgb, alpha: number, over: Rgb): Rgb {
  return color.map((c, i) =>
    Math.round(c * alpha + (over[i] ?? 0) * (1 - alpha)),
  ) as unknown as Rgb;
}

const dark = block(":root,\n[data-theme='dark']");
const light = block("[data-theme='light']");
const systemLight = block("  [data-theme='system']");
const printLight = block('  :root,\n  [data-theme]');
const shared = block(':root');

const TEXT = 4.5;
const UI = 3;

function pairs(theme: Record<string, string>) {
  const c = (name: string): Rgb => {
    const value = theme[name] ?? shared[name];
    if (!value) throw new Error(`Falta el token --${name}`);
    return rgb(value);
  };
  const surfaces = { bg: c('hm-bg'), panel: c('hm-panel'), raised: c('hm-panel-raised') };
  const list: { label: string; fg: Rgb; bg: Rgb; min: number }[] = [];
  for (const [surface, bg] of Object.entries(surfaces)) {
    for (const fg of [
      'hm-text',
      'hm-text-2',
      'hm-text-3',
      'hm-amber-text',
      'hm-cyan',
      'hm-pass',
      'hm-fail',
    ]) {
      list.push({ label: `${fg} / ${surface}`, fg: c(fg), bg, min: TEXT });
    }
    // Tags, notices y chips: texto de tono sobre su propio tinte al 10 %.
    for (const [fg, fill] of [
      ['hm-amber-text', 'hm-amber'],
      ['hm-cyan', 'hm-cyan'],
      ['hm-pass', 'hm-pass'],
      ['hm-fail', 'hm-fail'],
    ] as const) {
      list.push({
        label: `${fg} / ${fill}@10% sobre ${surface}`,
        fg: c(fg),
        bg: tint(c(fill), 0.1, bg),
        min: TEXT,
      });
    }
    // Componentes de interfaz: borde de campos y anillo de foco.
    list.push({ label: `control-border / ${surface}`, fg: c('hm-control-border'), bg, min: UI });
    list.push({ label: `ring / ${surface}`, fg: c('hm-ring'), bg, min: UI });
    // Marcas de datos en gráficos (barras, segmentos, swatches).
    list.push({ label: `amber-mark / ${surface}`, fg: c('hm-amber-mark'), bg, min: UI });
  }
  // Botón primario y selección: texto sobre relleno ámbar.
  list.push({ label: 'on-amber / amber', fg: c('hm-on-amber'), bg: c('hm-amber'), min: TEXT });
  return list;
}

describe('tokens de color', () => {
  it('el bloque system + claro es idéntico al tema claro', () => {
    expect(systemLight).toEqual(light);
  });

  it('la impresión (PDF del informe) usa exactamente la paleta clara', () => {
    expect(printLight).toEqual(light);
  });

  it('theme-color coincide con --hm-bg de cada tema', () => {
    expect(THEME_BACKGROUND.dark).toBe(dark['hm-bg']);
    expect(THEME_BACKGROUND.light).toBe(light['hm-bg']);
  });

  for (const [name, theme] of [
    ['oscuro', dark],
    ['claro', light],
  ] as const) {
    describe(`tema ${name}`, () => {
      it.each(pairs(theme).map((p) => [p.label, p] as const))('%s cumple AA', (_label, p) => {
        expect(ratio(p.fg, p.bg)).toBeGreaterThanOrEqual(p.min);
      });
    });
  }

  describe('editor y terminal (oscuros en ambos temas)', () => {
    const codeBg = rgb(shared['hm-code-bg'] ?? '');
    const fgs = [
      'hm-code-text',
      'hm-syntax-keyword',
      'hm-syntax-string',
      'hm-syntax-literal',
      'hm-syntax-type',
      'hm-syntax-comment',
      'hm-syntax-punctuation',
    ];
    it.each(fgs)('%s sobre --hm-code-bg cumple AA', (fg) => {
      expect(ratio(rgb(shared[fg] ?? ''), codeBg)).toBeGreaterThanOrEqual(TEXT);
    });
    // Las islas oscuras usan la paleta oscura: sus acentos deben leerse sobre el fondo de código.
    it.each(['hm-text-2', 'hm-text-3', 'hm-amber-text', 'hm-cyan', 'hm-pass', 'hm-fail'])(
      '%s (oscuro) sobre --hm-code-bg cumple AA',
      (fg) => {
        expect(ratio(rgb(dark[fg] ?? ''), codeBg)).toBeGreaterThanOrEqual(TEXT);
      },
    );
  });
});
