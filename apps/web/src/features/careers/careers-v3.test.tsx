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
import { JobRow } from './job-row';
import { ProcessModeSwitch } from './process-mode-switch';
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
  process: null,
  salary: null,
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
/** Conteo del encabezado: el texto visible ("03") y la frase para lectores de pantalla. */
const countLine = () => document.querySelector('[aria-live="polite"]');

describe('RoleManifest filter rail', () => {
  it('groups by area (canonical order) when nothing is filtered, even with one-role groups', () => {
    renderWithIntl(<RoleManifest slug="acme" jobs={JOBS} initial={EMPTY_FILTERS} />);
    // jsdom aún no mapea <search> a su rol implícito: se comprueba el landmark directamente.
    expect(document.querySelector('search')?.getAttribute('aria-label')).toBe(
      'Search and filter roles',
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Roles' })).toBeTruthy();
    const groups = screen.getAllByRole('heading', { level: 3 });
    expect(groups.map((heading) => heading.textContent)).toEqual([
      'Engineering022 roles',
      'QA011 role',
    ]);
    // Dentro de cada grupo, de la más reciente a la más vieja; cada fila es un h4.
    expect(cardTitles()).toEqual(['Frontend React', 'Backend Node', 'QA Automation']);
    expect(screen.getAllByRole('heading', { level: 4 })).toHaveLength(3);
    expect(countLine()?.textContent).toBe('033 roles');
  });

  it('lists a single area flat (no group headings)', () => {
    renderWithIntl(<RoleManifest slug="acme" jobs={[JOBS[0]!]} initial={EMPTY_FILTERS} />);
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 3 }).textContent).toContain('Backend Node');
    expect(countLine()?.textContent).toBe('011 role');
  });

  it('says when the company has more roles than the page lists (never hides them silently)', () => {
    renderWithIntl(
      <RoleManifest slug="acme" jobs={JOBS} initial={EMPTY_FILTERS} totalJobs={130} />,
    );
    expect(screen.getByText('showing the 3 most recent of 130')).toBeTruthy();
  });

  it('filters while typing, switches to a flat newest-first list and syncs the URL', () => {
    vi.useFakeTimers();
    renderWithIntl(<RoleManifest slug="acme" jobs={JOBS} initial={EMPTY_FILTERS} />);
    const input = screen.getByRole('searchbox', { name: 'Search roles' });
    fireEvent.change(input, { target: { value: 'react' } });
    expect(cardTitles()).toEqual(['Frontend React']);
    expect(countLine()?.textContent).toBe('01 / 031 of 3 roles');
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

  it('filters by area with pressed tabs and keeps the URL in sync', () => {
    renderWithIntl(<RoleManifest slug="acme" jobs={JOBS} initial={EMPTY_FILTERS} />);
    const tabs = screen.getByRole('group', { name: 'Area' });
    const all = within(tabs).getByRole('button', { name: /^All/ });
    expect(all.getAttribute('aria-pressed')).toBe('true');
    const qa = within(tabs).getByRole('button', { name: /^QA/ });
    fireEvent.click(qa);
    expect(qa.getAttribute('aria-pressed')).toBe('true');
    expect(all.getAttribute('aria-pressed')).toBe('false');
    expect(push).toHaveBeenLastCalledWith(null, '', '/careers/acme?category=QA');
    expect(cardTitles()).toEqual(['QA Automation']);
    fireEvent.click(all);
    expect(push).toHaveBeenLastCalledWith(null, '', '/careers/acme');
  });

  it('moves the smallest areas into "More areas" when they do not fit as tabs', () => {
    const areas = ['ENGINEERING', 'QA', 'PRODUCT', 'AUDIT', 'HR'] as const;
    const many = areas.flatMap((category, index) =>
      Array.from({ length: areas.length - index }, (_, n) =>
        job(index * 5 + n + 1, { title: `${category} ${String(n)}`, category }),
      ),
    );
    renderWithIntl(<RoleManifest slug="acme" jobs={many} initial={EMPTY_FILTERS} />);
    const tabs = screen.getByRole('group', { name: 'Area' });
    // "All" + las 3 áreas con más vacantes; el resto, en el menú.
    expect(within(tabs).getAllByRole('button', { pressed: false })).toHaveLength(3);
    const more = within(tabs).getByRole('button', { name: /^More areas/ });
    fireEvent.click(more);
    const panel = screen.getByRole('group', { name: 'More areas' });
    expect(within(panel).getAllByRole('checkbox')).toHaveLength(2);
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
        profileHref="/candidate/profile"
      />,
    );
    expect(replace).toHaveBeenCalledWith(null, '', '/careers/acme?q=cobol');
    expect(screen.getByText('No roles match “cobol”.')).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: "Create a profile and we'll let you know" })
        .getAttribute('href'),
    ).toBe('/candidate/profile');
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

  it('opens the role palette with Cmd+K and jumps to a role', () => {
    renderWithIntl(<RoleManifest slug="acme" jobs={JOBS} initial={EMPTY_FILTERS} />);
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('option', { name: /QA Automation/ }));
    expect(router.push).toHaveBeenCalledWith(`/careers/acme/${UUID(2)}`);
  });

  it('shows the empty state when the company has no roles', () => {
    renderWithIntl(
      <RoleManifest
        slug="acme"
        jobs={[]}
        initial={EMPTY_FILTERS}
        orgName="Acme"
        website={{ href: 'https://acme.example', host: 'acme.example' }}
      />,
    );
    expect(screen.getByText('Acme has no open roles today.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Create my profile' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Visit acme\.example/ })).toBeTruthy();
    expect(document.querySelector('search')).toBeNull();
  });
});

describe('JobRow', () => {
  it('links through the title only, describes the meta and opens in a new tab when embedded', () => {
    const many = job(7, { stack: ['A1', 'B2', 'C3', 'D4', 'E5'] });
    renderWithIntl(<JobRow slug="acme" job={many} external headingLevel={2} />);
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe(`/careers/acme/${UUID(7)}`);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toContain('Role 7');
    // El nombre accesible es el puesto; los datos se leen como descripción.
    const meta = document.getElementById(link.getAttribute('aria-describedby') ?? '');
    expect(meta?.textContent).toContain('Remote');
    expect(meta?.textContent).toContain('Interview language: Interview in Spanish');
    // Tres tecnologías como mucho.
    expect(meta?.textContent).toContain('C3');
    expect(meta?.textContent).not.toContain('D4');
    expect(screen.queryByText('New')).toBeNull();
  });

  it('shows the "New" tag and hides the date when asked', () => {
    renderWithIntl(<JobRow slug="acme" job={job(8, { location: null })} isNew showDate={false} />);
    expect(screen.getByText('New')).toBeTruthy();
    expect(document.querySelector('time')).toBeNull();
    expect(screen.getByRole('heading', { level: 3 })).toBeTruthy();
  });
});

describe('JobRow summary fields (A2)', () => {
  it('shows the published salary in its own column and the process chip in the meta', () => {
    renderWithIntl(
      <JobRow
        slug="acme"
        job={job(9, {
          process: 'CHALLENGE',
          salary: { min: 2400, max: 3200, currency: 'USD', period: 'MONTH' },
        })}
      />,
    );
    const link = screen.getByRole('link');
    const described = (link.getAttribute('aria-describedby') ?? '').split(' ');
    expect(described).toHaveLength(2);
    const meta = document.getElementById(described[0] ?? '');
    const salary = document.getElementById(described[1] ?? '');
    expect(meta?.textContent).toContain('Process: Voice + exercise · 1 h 37 min');
    expect(salary?.textContent).toContain('Salary:');
    expect(salary?.textContent).toMatch(/USD\s?2,400.+3,200/);
    expect(salary?.textContent).toContain('per month');
    expect(link.closest('article')?.className).toContain(
      'sm:grid-cols-[minmax(0,1fr)_auto_1.5rem]',
    );
  });

  it('has no salary column, dash or placeholder when the role did not publish it', () => {
    renderWithIntl(<JobRow slug="acme" job={job(10, { process: 'TECHNICAL_INTERVIEW' })} />);
    const link = screen.getByRole('link');
    expect(link.getAttribute('aria-describedby')).toBe(`row-${UUID(10)}-meta`);
    expect(document.getElementById(`row-${UUID(10)}-salary`)).toBeNull();
    expect(link.closest('article')?.className).not.toContain('_auto_');
    expect(link.closest('article')?.textContent).toContain('Voice + technical · 52 min');
    expect(link.closest('article')?.textContent).not.toMatch(/USD|—/);
  });
});

describe('ProcessModeSwitch', () => {
  it('shows the initial track and swaps tracks with the native radios', () => {
    renderWithIntl(
      <ProcessModeSwitch
        legend="The process depends on the role"
        initial="TECHNICAL_INTERVIEW"
        panels={[
          { mode: 'CHALLENGE', label: 'With a practical exercise (1)', content: <p>exercise</p> },
          {
            mode: 'TECHNICAL_INTERVIEW',
            label: 'With a technical interview (3)',
            content: <p>technical</p>,
          },
        ]}
      />,
    );
    const panel = (text: string) => screen.getByText(text).closest('[data-process-mode]');
    expect(panel('technical')?.hasAttribute('hidden')).toBe(false);
    expect(panel('exercise')?.hasAttribute('hidden')).toBe(true);
    const group = screen.getByRole('group', { name: 'The process depends on the role' });
    fireEvent.click(within(group).getByRole('radio', { name: /practical exercise/ }));
    expect(panel('exercise')?.hasAttribute('hidden')).toBe(false);
    expect(panel('technical')?.hasAttribute('hidden')).toBe(true);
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
