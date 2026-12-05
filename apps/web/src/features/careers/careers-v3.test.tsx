// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { CareersMetrics, PublicJobSummary, SessionResponse } from '@hiremind/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/features/shell/session-context';
import { EMBED_CONTENT_ID } from '@/lib/careers/embed-protocol';
import { EMPTY_FILTERS } from '@/lib/careers/filters';
import { ORG, UUID } from '@/test/challenge-fixtures';
import { mockFetch, renderWithIntl } from '@/test/render';
import { CareersEmbedPanel } from './careers-embed-panel';
import { CareersMetricsView, deltaPercent, parseMetricsRange } from './careers-metrics';
import { EmbedHeight } from './embed-height';
import { JobCard } from './job-card';
import { RoleManifest } from './role-manifest';

const router = { replace: vi.fn(), push: vi.fn() };
let search = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/careers/acme',
  useSearchParams: () => search,
  useParams: () => ({ orgSlug: 'acme' }),
}));

const job = (n: number, overrides: Partial<PublicJobSummary> = {}): PublicJobSummary => ({
  id: UUID(n),
  title: `Role ${String(n)}`,
  category: 'ENGINEERING',
  level: 'MID',
  language: 'es',
  stack: ['TypeScript'],
  excerpt: 'Build things.',
  postedAt: `2026-11-${String(10 + n).padStart(2, '0')}T00:00:00.000Z`,
  workplaceType: 'REMOTE',
  employmentType: 'FULL_TIME',
  location: { country: 'SV', city: null },
  ...overrides,
});

const JOBS = [
  job(1, { title: 'Backend Node', stack: ['NestJS', 'PostgreSQL'] }),
  job(2, { title: 'QA Automation', category: 'QA', level: 'SENIOR', workplaceType: 'HYBRID' }),
  job(3, { title: 'Frontend React', stack: ['React'], workplaceType: 'ONSITE', level: 'JUNIOR' }),
];

let push: ReturnType<typeof vi.spyOn>;
let replace: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  search = new URLSearchParams();
  window.history.replaceState(null, '', '/careers/acme');
  push = vi.spyOn(window.history, 'pushState');
  replace = vi.spyOn(window.history, 'replaceState');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const cardTitles = () =>
  screen.queryAllByRole('article').map((card) => within(card).getByRole('link').textContent);

describe('RoleManifest filter toolbar', () => {
  it('lists roles flat and newest first by default (small areas are not grouped)', () => {
    renderWithIntl(<RoleManifest slug="acme" jobs={JOBS} initial={EMPTY_FILTERS} />);
    // jsdom aún no mapea <search> a su rol implícito: se comprueba el landmark directamente.
    expect(document.querySelector('search')?.getAttribute('aria-label')).toBe(
      'Search and filter roles',
    );
    // Áreas de 1 y 2 vacantes: sin encabezados de grupo, cada tarjeta lleva su área.
    expect(screen.queryByRole('heading', { level: 3, name: /^Engineering/ })).toBeNull();
    expect(cardTitles()).toEqual(['Frontend React', 'QA Automation', 'Backend Node']);
    expect(screen.getAllByRole('article')).toHaveLength(3);
    expect(screen.getByRole('status').textContent).toBe('3 roles · newest first');
  });

  it('says when the company has more roles than the page lists (never hides them silently)', () => {
    renderWithIntl(
      <RoleManifest slug="acme" jobs={JOBS} initial={EMPTY_FILTERS} totalJobs={130} />,
    );
    expect(screen.getByRole('status').textContent).toBe(
      '3 roles · newest first · showing the 3 most recent of 130',
    );
  });

  it('groups by area only when every area has enough roles, in one stable grid', () => {
    const many = [
      ...[1, 2, 3].map((n) => job(n, { title: `Eng ${String(n)}` })),
      ...[4, 5, 6].map((n) => job(n, { title: `QA ${String(n)}`, category: 'QA' })),
    ];
    renderWithIntl(<RoleManifest slug="acme" jobs={many} initial={EMPTY_FILTERS} />);
    expect(screen.getByRole('heading', { level: 3, name: /Engineering/ })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 3, name: /^QA/ })).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 4 })).toHaveLength(6);
    expect(screen.getByRole('status').textContent).toBe('6 roles · by area');
    // Encabezados y tarjetas viven en la misma lista (no se vuelven a montar al filtrar).
    expect(document.querySelectorAll('ul.grid')).toHaveLength(1);
    // El área no se repite dentro de las tarjetas bajo su encabezado.
    const first = screen.getAllByRole('article')[0];
    expect(first?.textContent).not.toContain('Engineering');
  });

  it('filters while typing, switches to a flat newest-first list and syncs the URL', () => {
    vi.useFakeTimers();
    renderWithIntl(<RoleManifest slug="acme" jobs={JOBS} initial={EMPTY_FILTERS} />);
    const input = screen.getByRole('searchbox', { name: 'Search roles' });
    fireEvent.change(input, { target: { value: 'react' } });
    expect(cardTitles()).toEqual(['Frontend React']);
    // Lista plana: sin encabezados de grupo.
    expect(screen.queryByRole('heading', { level: 3, name: /Engineering/ })).toBeNull();
    expect(replace).not.toHaveBeenCalledWith(null, '', '/careers/acme?q=react');
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(replace).toHaveBeenCalledWith(null, '', '/careers/acme?q=react');
    // Esc vacía la búsqueda.
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getAllByRole('article')).toHaveLength(3);
  });

  it('focuses the search with "/" unless the user is typing elsewhere', () => {
    renderWithIntl(<RoleManifest slug="acme" jobs={JOBS} initial={EMPTY_FILTERS} />);
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Search roles' }));
  });

  it('opens a facet menu, toggles options with counts, pushes history and closes on Escape', () => {
    renderWithIntl(<RoleManifest slug="acme" jobs={JOBS} initial={EMPTY_FILTERS} />);
    const trigger = screen.getByRole('button', { name: /^Work mode/ });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const group = screen.getByRole('group', { name: 'Work mode' });
    const remote = within(group).getByRole('checkbox', { name: /Remote/ });
    expect(document.activeElement).toBe(remote);
    fireEvent.click(remote);
    expect(push).toHaveBeenLastCalledWith(null, '', '/careers/acme?workplace=REMOTE');
    expect(cardTitles()).toEqual(['Backend Node']);
    fireEvent.click(within(group).getByRole('checkbox', { name: /On-site/ }));
    expect(push).toHaveBeenLastCalledWith(null, '', '/careers/acme?workplace=REMOTE,ONSITE');
    expect(cardTitles()).toEqual(['Frontend React', 'Backend Node']);
    fireEvent.keyDown(group, { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Work mode' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.textContent).toContain('2');
  });

  it('shows removable tokens and clears everything', () => {
    const initial = { ...EMPTY_FILTERS, categories: ['QA'] as const, levels: ['SENIOR'] as const };
    // El servidor y la URL coinciden (el estado inicial sale de la misma query).
    search = new URLSearchParams('category=QA&level=SENIOR');
    renderWithIntl(<RoleManifest slug="acme" jobs={JOBS} initial={initial} />);
    const tokens = screen.getByRole('list', { name: 'Active filters' });
    expect(within(tokens).getAllByRole('button')).toHaveLength(2);
    fireEvent.click(within(tokens).getByRole('button', { name: /Remove filter: Level, Senior/ }));
    expect(push).toHaveBeenLastCalledWith(null, '', '/careers/acme?category=QA');
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(push).toHaveBeenLastCalledWith(null, '', '/careers/acme');
    expect(screen.getAllByRole('article')).toHaveLength(3);
  });

  it('follows the URL on back/forward navigation', () => {
    // La URL cambió (atrás/adelante) y el estado inicial del servidor ya no es el vigente.
    search = new URLSearchParams('category=QA');
    renderWithIntl(<RoleManifest slug="acme" jobs={JOBS} initial={EMPTY_FILTERS} />);
    expect(cardTitles()).toEqual(['QA Automation']);
  });

  it('cleans a stale shared link and offers a way out of an empty result', () => {
    search = new URLSearchParams('q=cobol&category=NOPE');
    renderWithIntl(
      <RoleManifest
        slug="acme"
        jobs={JOBS}
        initial={{ ...EMPTY_FILTERS, q: 'cobol' }}
        staleQuery
      />,
    );
    expect(replace).toHaveBeenCalledWith(null, '', '/careers/acme?q=cobol');
    expect(screen.getByText('No roles match those filters')).toBeTruthy();
    // Un solo verbo para limpiar: en la barra y en el estado vacío.
    const clears = screen.getAllByRole('button', { name: 'Clear filters' });
    expect(clears).toHaveLength(2);
    fireEvent.click(clears[1]!);
    expect(screen.getAllByRole('article')).toHaveLength(3);
  });

  it('opens the mobile filter sheet as a modal dialog with toggle chips', () => {
    renderWithIntl(<RoleManifest slug="acme" jobs={JOBS} initial={EMPTY_FILTERS} />);
    fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    const dialog = screen.getByRole('dialog', { name: 'Filter roles' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const qa = within(dialog).getByRole('button', { name: /^QA/ });
    fireEvent.click(qa);
    expect(qa.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show 1 role' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(cardTitles()).toEqual(['QA Automation']);
  });

  it('shows the empty state when the company has no roles', () => {
    renderWithIntl(<RoleManifest slug="acme" jobs={[]} initial={EMPTY_FILTERS} />);
    expect(screen.getByText('No open roles right now')).toBeTruthy();
    expect(document.querySelector('search')).toBeNull();
  });
});

describe('JobCard', () => {
  it('links only through the title, caps stack tags and opens in a new tab when embedded', () => {
    const many = job(7, { stack: ['A1', 'B2', 'C3', 'D4', 'E5', 'F6'] });
    renderWithIntl(<JobCard slug="acme" job={many} external headingLevel={2} />);
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe(`/careers/acme/${UUID(7)}`);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toContain('Role 7');
    const tags = within(screen.getByRole('list', { name: 'Stack' })).getAllByRole('listitem');
    expect(tags.slice(0, 4).map((tag) => tag.textContent)).toEqual(['A1', 'B2', 'C3', 'D4']);
    // La cuarta se oculta en pantallas angostas y "+N" cuenta lo oculto en cada ancho; el
    // indicador nunca se recorta (shrink-0) y cada etiqueta se trunca en vez de saltar de línea.
    expect(tags[3]?.className).toContain('max-sm:hidden');
    const more = tags[4];
    expect(more?.className).toContain('shrink-0');
    expect(more?.textContent).toContain('+3');
    expect(more?.textContent).toContain('+2');
    expect(more?.textContent).toContain('and 2 more technologies');
  });
});

describe('CareersEmbedPanel', () => {
  it('builds the snippet with whitelisted options and previews the embed', () => {
    renderWithIntl(<CareersEmbedPanel slug="acme" orgName={'Acme "Labs" <x>'} />);
    const code = () => screen.getByLabelText('Embed code').textContent ?? '';
    expect(code()).toContain('/careers/acme/embed?theme=dark');
    expect(code()).toContain('title="Open roles at Acme &quot;Labs&quot; &lt;x&gt;"');
    expect(code()).toContain('event.origin !== origin');
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
    fireEvent.click(screen.getByRole('radio', { name: 'English' }));
    expect(code()).toContain('/careers/acme/embed?theme=light&amp;lang=en');
    fireEvent.click(screen.getByRole('checkbox', { name: /Fit height automatically/ }));
    expect(code()).not.toContain('<script>');
    const frame = screen.getByTitle('Open roles at Acme "Labs" <x>');
    expect(frame.getAttribute('src')).toBe('/careers/acme/embed?theme=light&lang=en');
  });
});

describe('CareersMetricsView', () => {
  const session: SessionResponse = {
    user: { id: UUID(9), email: 'r@acme.test', name: 'Rita', locale: 'en' },
    organization: { id: ORG, name: 'Acme', slug: 'acme' },
    role: 'RECRUITER',
  };
  const zero = { companyViews: 0, views: 0, applyStarts: 0, submissions: 0, confirmations: 0 };
  const metrics: CareersMetrics = {
    days: 7,
    from: '2026-11-28',
    to: '2026-12-04',
    totals: { companyViews: 40, views: 120, applyStarts: 30, submissions: 12, confirmations: 9 },
    previous: { companyViews: 20, views: 150, applyStarts: 0, submissions: 6, confirmations: 3 },
    series: Array.from({ length: 7 }, (_, index) => ({
      day: `2026-12-0${String(index + 1)}`.replace('2026-12-07', '2026-11-28'),
      ...zero,
      views: index * 3,
    })),
    jobs: [
      {
        jobId: UUID(1),
        title: 'Backend Node',
        published: true,
        views: 100,
        applyStarts: 25,
        submissions: 10,
        confirmations: 8,
      },
    ],
  };

  it('reads the range from the URL and shows totals, deltas, funnel and per-job conversion', async () => {
    search = new URLSearchParams('days=7');
    mockFetch([
      {
        method: 'GET',
        path: `/orgs/${ORG}/careers/metrics?days=7`,
        status: 200,
        body: metrics,
      },
    ]);
    renderWithIntl(
      <SessionProvider value={session}>
        <CareersMetricsView />
      </SessionProvider>,
    );
    expect((await screen.findAllByText('120')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('100% more than the previous period').length).toBeGreaterThan(0);
    expect(screen.getAllByText('20% less than the previous period').length).toBeGreaterThan(0);
    expect(screen.getAllByText('No previous period').length).toBeGreaterThan(0);
    const funnel = screen.getByRole('list', { name: 'Application funnel' });
    expect(within(funnel).getByText('25 %')).toBeTruthy();
    const row = screen.getByRole('row', { name: /Backend Node/ });
    expect(within(row).getByText('8 %')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: '90 days' }));
    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith('/careers/acme?days=90', { scroll: false });
    });
  });

  it('whitelists the range and computes deltas', () => {
    expect(parseMetricsRange('90')).toBe(90);
    expect(parseMetricsRange('5')).toBe(30);
    expect(parseMetricsRange(null)).toBe(30);
    expect(deltaPercent(120, 150)).toBe(-20);
    expect(deltaPercent(5, 0)).toBeNull();
  });
});

describe('EmbedHeight', () => {
  it('posts the content height (not the iframe viewport) and follows it up and down', () => {
    let resize: () => void = () => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const postMessage = vi.fn();
    const parent = Object.getOwnPropertyDescriptor(window, 'parent');
    Object.defineProperty(window, 'parent', { value: { postMessage }, configurable: true });
    const content = document.createElement('main');
    content.id = EMBED_CONTENT_ID;
    let height = 1709.4;
    content.getBoundingClientRect = () => ({ height }) as DOMRect;
    document.body.append(content);
    // El viewport del iframe (lo que mediría <html> con h-full) no importa.
    document.documentElement.getBoundingClientRect = () => ({ height: 480 }) as DOMRect;
    try {
      renderWithIntl(<EmbedHeight />);
      expect(postMessage).toHaveBeenLastCalledWith(
        { type: 'hiremind:embed:height', height: 1710 },
        '*',
      );
      height = 920;
      act(() => {
        resize();
      });
      expect(postMessage).toHaveBeenLastCalledWith(
        { type: 'hiremind:embed:height', height: 920 },
        '*',
      );
      // Sin cambio de alto no se repite el mensaje.
      act(() => {
        resize();
      });
      expect(postMessage).toHaveBeenCalledTimes(2);
    } finally {
      content.remove();
      if (parent) Object.defineProperty(window, 'parent', parent);
    }
  });
});
