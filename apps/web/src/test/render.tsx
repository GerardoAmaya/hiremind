import { render, type RenderResult } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { vi } from 'vitest';
import en from '../../messages/en.json';
import es from '../../messages/es.json';

/** Renderiza con next-intl en inglés y zona UTC, como la app. */
export function renderWithIntl(ui: ReactElement, locale: 'en' | 'es' = 'en'): RenderResult {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === 'es' ? es : en} timeZone="UTC">
      {ui}
    </NextIntlClientProvider>,
  );
}

type Route = { method: string; path: string; status: number; body?: unknown };

/**
 * fetch simulado por ruta: cada llamada toma la primera respuesta pendiente que coincida con
 * método y ruta; la última de cada ruta se repite (útil para el sondeo).
 */
export function mockFetch(routes: Route[]) {
  const queue = [...routes];
  const fn = vi.fn(async (input: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const index = queue.findIndex((r) => r.method === method && `/api/v1${r.path}` === input);
    const matches = queue.filter((r) => r.method === method && `/api/v1${r.path}` === input);
    if (index === -1) throw new Error(`Unexpected fetch ${method} ${input}`);
    const route = queue[index] as Route;
    if (matches.length > 1) queue.splice(index, 1);
    return new Response(route.body === undefined ? null : JSON.stringify(route.body), {
      status: route.status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

export function callsTo(fn: ReturnType<typeof mockFetch>, method: string, path: string): number {
  return fn.mock.calls.filter(
    ([input, init]) => input === `/api/v1${path}` && (init?.method ?? 'GET') === method,
  ).length;
}
