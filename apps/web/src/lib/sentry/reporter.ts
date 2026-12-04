import type { SentryDsn } from './dsn';
import { scrubText, scrubUrl } from './scrub';

/**
 * Reporte mínimo de errores de la web a Sentry (capa gratuita) por su endpoint de sobres, sin el
 * SDK oficial: unas decenas de líneas en lugar de ~70 kB, sin instrumentación global ni session
 * replay, compatible con la CSP con nonce (solo `connect-src` al origen del ingest).
 *
 * Privacidad: sin usuario, IP, cookies ni cabeceras (`sendDefaultPii` en falso de hecho); la URL y
 * los textos pasan por scrub.ts. Tope de eventos por carga y deduplicación para no gastar cuota.
 */
export const MAX_EVENTS_PER_PAGE = 10;

export interface ReporterOptions {
  readonly dsn: SentryDsn;
  readonly environment?: string | undefined;
  readonly release?: string | undefined;
  /** Inyectables para tests. */
  readonly send?: (url: string, body: string) => void;
  readonly now?: () => number;
  readonly location?: () => string;
}

interface StackFrame {
  filename: string;
  function: string;
  lineno?: number;
  colno?: number;
  in_app: boolean;
}

// "    at fn (https://host/_next/static/chunks/x.js:1:2)" y "fn@https://host/x.js:1:2".
const CHROME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/;
const FIREFOX = /^\s*(.*?)@(.+?):(\d+):(\d+)$/;

export function parseStack(stack: string | undefined): StackFrame[] {
  if (!stack) return [];
  const frames: StackFrame[] = [];
  for (const line of stack.split('\n').slice(0, 40)) {
    const match = CHROME.exec(line) ?? FIREFOX.exec(line);
    if (!match) continue;
    const [, fn, file, lineno, colno] = match;
    if (!file) continue;
    const filename = scrubUrl(file);
    frames.push({
      filename,
      function: scrubText(fn ?? '?') || '?',
      lineno: Number(lineno),
      colno: Number(colno),
      in_app: filename.includes('/_next/'),
    });
  }
  // Sentry espera el frame más reciente al final.
  return frames.reverse();
}

function eventId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function createReporter(options: ReporterOptions) {
  const sent = new Set<string>();
  let count = 0;
  const now = options.now ?? (() => Date.now());
  const location = options.location ?? (() => window.location.href);
  const send =
    options.send ??
    ((url: string, body: string) => {
      // text/plain: petición simple (sin preflight); keepalive: sale aunque la página se cierre.
      void fetch(url, {
        method: 'POST',
        body,
        keepalive: true,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      }).catch(() => undefined);
    });

  /** Construye el sobre (cabecera, cabecera de ítem y evento) ya limpio. Pura salvo id y hora. */
  function envelope(error: unknown, tags: Record<string, string>): { key: string; body: string } {
    const err =
      error instanceof Error
        ? error
        : new Error(typeof error === 'string' ? error : 'Non-error thrown');
    const type = scrubText(err.name || 'Error');
    const value = scrubText(err.message || '').slice(0, 500);
    const frames = parseStack(err.stack);
    const top = frames[frames.length - 1];
    const key = `${type}:${value}:${top?.filename ?? ''}:${top?.lineno ?? ''}`;
    const id = eventId();
    const timestamp = now() / 1000;
    const event = {
      event_id: id,
      timestamp,
      platform: 'javascript',
      level: 'error',
      logger: 'web',
      environment: options.environment,
      release: options.release,
      request: { url: scrubUrl(location()) },
      tags,
      exception: {
        values: [{ type, value, ...(frames.length ? { stacktrace: { frames } } : {}) }],
      },
    };
    const payload = JSON.stringify(event);
    const header = JSON.stringify({ event_id: id, sent_at: new Date(now()).toISOString() });
    const item = JSON.stringify({ type: 'event', content_type: 'application/json' });
    return { key, body: `${header}\n${item}\n${payload}\n` };
  }

  return {
    /** Manda el error si no se mandó ya uno igual y no se pasó el tope. Devuelve si se envió. */
    capture(error: unknown, tags: Record<string, string> = {}): boolean {
      if (count >= MAX_EVENTS_PER_PAGE) return false;
      const { key, body } = envelope(error, tags);
      if (sent.has(key)) return false;
      sent.add(key);
      count += 1;
      send(options.dsn.envelopeUrl, body);
      return true;
    },
    envelope,
  };
}

export type Reporter = ReturnType<typeof createReporter>;

let shared: Reporter | null = null;

/** Reporter de la página (lo instala ErrorReporter); null si Sentry está apagado. */
export function setSharedReporter(reporter: Reporter | null): void {
  shared = reporter;
}

/** Para límites de error de React: reporta si hay Sentry configurado; si no, no hace nada. */
export function reportError(error: unknown, tags: Record<string, string> = {}): void {
  shared?.capture(error, tags);
}
