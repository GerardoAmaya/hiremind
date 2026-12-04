'use client';

/*
 * Editor de solo lectura de la defensa (F6) con CodeMirror 6.
 *
 * Por qué CodeMirror y no Monaco (el plan decía Monaco autoalojado): la CSP de la app es
 * `style-src 'self' 'nonce-…'` sin 'unsafe-inline'. Monaco (0.58) inyecta <style> sin nonce
 * (domStylesheets.createStyleSheet) y pinta las líneas con innerHTML que lleva atributos
 * `style="top:…"`: ambas cosas las bloquea esa CSP, y la única salida sería relajarla.
 * CodeMirror 6 acepta el nonce (EditorView.cspNonce) para sus <style> y solo toca estilos por
 * CSSOM (permitido). Se importa desde `@hiremind/ui/code-view`, fuera del índice del paquete,
 * para que la página lo cargue de forma diferida y no engorde el JS inicial.
 */

import { syntaxHighlighting } from '@codemirror/language';
import {
  Compartment,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  highlightSpecialChars,
  lineNumbers,
  type DecorationSet,
} from '@codemirror/view';
import { classHighlighter } from '@lezer/highlight';
import { useEffect, useRef } from 'react';
import { cn } from '../cn';

export interface CodeHighlight {
  /** Primera y última línea (1-based, inclusive). Se recortan al tamaño del archivo. */
  readonly startLine: number;
  readonly endLine: number;
  /** Sube con cada resaltado: el mismo rango señalado otra vez vuelve a barrer y a centrarse. */
  readonly seq: number;
}

export interface CodeViewProps {
  /** Ruta del archivo (decide el lenguaje). */
  readonly path: string;
  /** Contenido: se carga como documento de CodeMirror, nunca como HTML. */
  readonly content: string;
  readonly highlight: CodeHighlight | null;
  /** Nonce de la CSP de esta respuesta: CodeMirror lo pone en los <style> que inyecta. */
  readonly nonce: string;
  /** Sin barrido animado (la banda queda estática) y sin desplazamiento suave. */
  readonly reducedMotion: boolean;
  /** Nombre accesible del área de código. */
  readonly label: string;
  readonly className?: string | undefined;
}

/**
 * Lenguaje por extensión: JS/TS (con JSX), JSON, CSS y HTML; lo demás, texto plano. Cada paquete
 * de lenguaje se descarga solo cuando se abre un archivo de ese tipo (import dinámico), para que
 * el editor base pese poco. Mientras llega, el archivo se ve sin colores.
 */
export async function loadLanguage(path: string): Promise<Extension> {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
  switch (ext) {
    case 'ts':
    case 'mts':
    case 'cts':
    case 'tsx':
    case 'js':
    case 'mjs':
    case 'cjs':
    case 'jsx': {
      const { javascript } = await import('@codemirror/lang-javascript');
      return javascript({
        typescript: ['ts', 'mts', 'cts', 'tsx'].includes(ext),
        jsx: ext === 'tsx' || ext === 'jsx',
      });
    }
    case 'json': {
      const { json } = await import('@codemirror/lang-json');
      return json();
    }
    case 'css': {
      const { css } = await import('@codemirror/lang-css');
      return css();
    }
    case 'html':
    case 'htm': {
      const { html } = await import('@codemirror/lang-html');
      return html();
    }
    default:
      return [];
  }
}

interface BandSpec {
  readonly from: number;
  readonly to: number;
  /** Variante del barrido (a/b alterna por seq) o null sin animación. */
  readonly sweep: 'a' | 'b' | null;
}

const setBand = StateEffect.define<BandSpec | null>();

/** Clases de la banda: viven en styles/code.css (tokens del sistema), no en el tema de CodeMirror. */
export function bandClass(sweep: BandSpec['sweep']): string {
  return sweep ? `hm-code-band hm-code-band-sweep-${sweep}` : 'hm-code-band';
}

const bandField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(setBand)) continue;
      const spec = effect.value;
      if (!spec) {
        next = Decoration.none;
        continue;
      }
      const builder = new RangeSetBuilder<Decoration>();
      const deco = Decoration.line({
        class: bandClass(spec.sweep),
        attributes: { 'data-hm-pointed': 'true' },
      });
      for (let n = spec.from; n <= spec.to; n++) {
        const line = tr.state.doc.line(n);
        builder.add(line.from, line.from, deco);
      }
      next = builder.finish();
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

// Colores solo desde los tokens (variables CSS); el fondo de código es oscuro en ambos temas.
const muted = 'color-mix(in srgb, var(--hm-code-text) 55%, transparent)';
const hairline = 'color-mix(in srgb, var(--hm-code-text) 12%, transparent)';
const missionTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      backgroundColor: 'var(--hm-code-bg)',
      color: 'var(--hm-code-text)',
      fontSize: '0.8125rem',
    },
    '.cm-scroller': {
      fontFamily: 'var(--font-plex-mono), ui-monospace, monospace',
      lineHeight: '1.65',
    },
    '.cm-content': { caretColor: 'var(--hm-amber)', padding: '0.5rem 0' },
    '.cm-line': { padding: '0 1rem 0 0.75rem' },
    '.cm-gutters': {
      backgroundColor: 'var(--hm-code-bg)',
      color: muted,
      border: 'none',
      borderRight: `1px solid ${hairline}`,
    },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 0.75rem 0 1rem', minWidth: '3.25rem' },
    '&.cm-focused': { outline: '2px solid var(--hm-amber)', outlineOffset: '-2px' },
    '.cm-content ::selection': {
      backgroundColor: 'color-mix(in srgb, var(--hm-amber) 35%, transparent)',
    },
  },
  { dark: true },
);

function extensionsFor(language: Compartment, nonce: string, label: string): Extension[] {
  return [
    EditorView.cspNonce.of(nonce),
    // Solo lectura pero navegable con teclado (cursor y selección para copiar).
    EditorState.readOnly.of(true),
    EditorView.contentAttributes.of({ 'aria-label': label, 'aria-readonly': 'true' }),
    lineNumbers(),
    highlightSpecialChars(),
    syntaxHighlighting(classHighlighter),
    language.of([]),
    bandField,
    missionTheme,
  ];
}

/** Rango pedido recortado al documento; null si el archivo está vacío. */
export function clampRange(
  lines: number,
  startLine: number,
  endLine: number,
): { from: number; to: number } | null {
  if (lines < 1) return null;
  const from = Math.min(Math.max(1, Math.floor(startLine)), lines);
  const to = Math.min(Math.max(from, Math.floor(endLine)), lines);
  return { from, to };
}

/**
 * Visor de código de solo lectura con la banda ámbar del entrevistador: al llegar un resaltado
 * abre el rango, lo centra y barre la banda una vez (estática con movimiento reducido).
 */
export function CodeView({
  path,
  content,
  highlight,
  nonce,
  reducedMotion,
  label,
  className,
}: CodeViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const loadedRef = useRef<{ path: string; content: string; label: string } | null>(null);
  const languageRef = useRef(new Compartment());

  // Una vista por nonce (en la práctica, por montaje); el archivo se cambia con setState, que
  // conserva el nodo y el foco.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // La vista nace con el nonce: su primer <style> se inserta en ese momento y, sin él, la CSP
    // lo bloquea (style-src-elem) aunque luego se le ponga.
    const view = new EditorView({
      parent: host,
      state: EditorState.create({ extensions: EditorView.cspNonce.of(nonce) }),
    });
    viewRef.current = view;
    loadedRef.current = null;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [nonce]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const previous = loadedRef.current;
    if (previous?.path === path && previous.content === content && previous.label === label) {
      return;
    }
    const language = languageRef.current;
    view.setState(
      EditorState.create({ doc: content, extensions: extensionsFor(language, nonce, label) }),
    );
    const loaded = { path, content, label };
    loadedRef.current = loaded;
    // El lenguaje llega después; si entretanto se abrió otro archivo, se descarta.
    void loadLanguage(path).then((extension) => {
      if (viewRef.current !== view || loadedRef.current !== loaded) return;
      view.dispatch({ effects: language.reconfigure(extension) });
    });
  }, [path, content, nonce, label]);

  const startLine = highlight?.startLine;
  const endLine = highlight?.endLine;
  const seq = highlight?.seq;
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (startLine === undefined || endLine === undefined || seq === undefined) {
      view.dispatch({ effects: setBand.of(null) });
      return;
    }
    const range = clampRange(view.state.doc.lines, startLine, endLine);
    if (!range) return;
    const sweep = reducedMotion ? null : seq % 2 === 0 ? 'a' : 'b';
    view.dispatch({
      effects: [
        setBand.of({ ...range, sweep }),
        EditorView.scrollIntoView(view.state.doc.line(range.from).from, { y: 'center' }),
      ],
    });
  }, [path, content, startLine, endLine, seq, reducedMotion]);

  return (
    <div
      ref={hostRef}
      data-path={path}
      data-theme="dark"
      className={cn('hm-code h-full min-h-0 overflow-hidden bg-code', className)}
    />
  );
}

export default CodeView;
