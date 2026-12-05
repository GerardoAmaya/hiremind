// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithIntl } from '@/test/render';
import { ApplyRail, type ApplyRailProps } from './apply-rail';

/** IntersectionObserver de mentira: guarda los observadores y deja disparar sus avisos. */
class FakeObserver {
  static instances: FakeObserver[] = [];
  readonly targets: Element[] = [];
  constructor(
    readonly callback: IntersectionObserverCallback,
    readonly options: IntersectionObserverInit = {},
  ) {
    FakeObserver.instances.push(this);
  }
  observe(target: Element) {
    this.targets.push(target);
  }
  unobserve() {}
  disconnect() {
    this.targets.length = 0;
  }
  takeRecords() {
    return [];
  }
}

/** Posiciones simuladas (respecto de la ventana de 900 px) de cada pieza. */
const geometry = { heroBottom: 400, panelTop: 525, sentinelTop: 1795 };

function rect(top: number, height = 1): DOMRect {
  return {
    top,
    bottom: top + height,
    height,
    left: 0,
    right: 0,
    width: 0,
    x: 0,
    y: top,
  } as DOMRect;
}

/** Mueve la página y avisa a todos los observadores, como al cruzar una línea. */
function moveTo(next: Partial<typeof geometry>) {
  Object.assign(geometry, next);
  act(() => {
    for (const observer of FakeObserver.instances) {
      observer.callback([], observer as unknown as IntersectionObserver);
    }
  });
}

const props: ApplyRailProps = {
  panelId: 'apply',
  heroId: 'job-hero',
  title: 'Fullstack Engineer',
  orgName: 'Acme',
  logoSrc: null,
  facts: [
    { key: 'workplace', icon: 'building', label: 'Work mode', value: 'Hybrid' },
    {
      key: 'salary',
      icon: 'salary',
      label: 'Salary',
      value: 'USD 3,000 – 4,000 a month',
      mono: true,
    },
  ],
  level: { step: 3, text: 'Senior', label: 'Level' },
};

function renderPage(extra: Partial<ApplyRailProps> = {}) {
  return renderWithIntl(
    <>
      <section id="job-hero">hero</section>
      <div id="apply" tabIndex={-1}>
        <form aria-label="Application">
          <h2>Apply for this role</h2>
          <a href="/candidate/sign-in">Sign in</a>
          <input aria-label="Full name" />
        </form>
      </div>
      <ApplyRail {...props} {...extra} />
    </>,
  );
}

const rail = () => document.querySelector<HTMLElement>('.hm-apply-rail');
const bar = () => document.querySelector<HTMLElement>('.hm-apply-bar');

beforeEach(() => {
  FakeObserver.instances = [];
  Object.assign(geometry, { heroBottom: 400, panelTop: 525, sentinelTop: 1795 });
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  vi.stubGlobal('innerHeight', 900);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.id === 'job-hero') return rect(geometry.heroBottom - 300, 300);
    if (this.id === 'apply') return rect(geometry.panelTop, 1270);
    return rect(geometry.sentinelTop);
  });
  // El riel mide 176 px y su carril 281 px (laptop con la columna izquierda algo más larga).
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('hm-apply-rail') ? 176 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(281);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.style.scrollPaddingBottom = '';
});

describe('ApplyRail', () => {
  it('server-renders closed and inert, so nothing extra is focusable or announced', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    renderPage();
    expect(rail()?.dataset.state).toBe('closed');
    expect(rail()?.hasAttribute('inert')).toBe(true);
    expect(bar()?.dataset.state).toBe('closed');
    expect(bar()?.hasAttribute('inert')).toBe(true);
  });

  it('observes line crossings only (no scroll listeners), with an unbounded top margin', () => {
    const addListener = vi.spyOn(window, 'addEventListener');
    renderPage();
    expect(FakeObserver.instances.length).toBeGreaterThanOrEqual(3);
    expect(FakeObserver.instances.map((o) => o.options.rootMargin)).toContain(
      '100000px 0px -192px 0px',
    );
    expect(addListener.mock.calls.some(([type]) => type === 'scroll')).toBe(false);
  });

  it('opens below the panel once its fields scrolled away and closes when scrolling back', () => {
    renderPage();
    moveTo({ heroBottom: -500, panelTop: -100, sentinelTop: 1170 });
    expect(rail()?.dataset.state).toBe('closed');

    moveTo({ heroBottom: -900, panelTop: -680, sentinelTop: 591 });
    expect(rail()?.dataset.state).toBe('open');
    expect(rail()?.hasAttribute('inert')).toBe(false);
    // Dos grupos con el mismo nombre (riel y barra móvil); cada uno se ve en su tamaño.
    const group = screen.getAllByRole('group', { name: 'Apply shortcut' })[0] as HTMLElement;
    expect(group).toBe(rail());
    expect(group.textContent).toContain('Fullstack Engineer');
    expect(group.textContent).toContain('Senior');
    expect(group.textContent).toContain('USD 3,000 – 4,000 a month');
    // Con el "Enviar" del panel aún a la vista, solo indica dónde está: ningún segundo botón.
    expect(group.textContent).toContain('The application form is right above.');
    expect(group.querySelector('a')).toBeNull();

    moveTo({ heroBottom: 200, panelTop: 525, sentinelTop: 1795 });
    expect(rail()?.dataset.state).toBe('closed');
    expect(rail()?.hasAttribute('inert')).toBe(true);
  });

  it('stays closed when the lane under the panel cannot fit it', () => {
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(120);
    renderPage();
    moveTo({ heroBottom: -900, panelTop: -680, sentinelTop: 400 });
    expect(rail()?.dataset.state).toBe('closed');
  });

  it('mobile bar appears after the hero and hides before the panel shows up', () => {
    renderPage();
    expect(bar()?.dataset.state).toBe('closed');
    moveTo({ heroBottom: -10, panelTop: 1600 });
    expect(bar()?.dataset.state).toBe('open');
    moveTo({ heroBottom: -900, panelTop: 1000 });
    expect(bar()?.dataset.state).toBe('closed');
    // Ya pasado el panel (pie): sigue oculta.
    moveTo({ heroBottom: -3000, panelTop: -1500 });
    expect(bar()?.dataset.state).toBe('closed');
  });

  it('offers "Go to the form" once the whole panel left, and focuses the panel heading', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: query.includes('reduce'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    renderPage();
    moveTo({ heroBottom: -1900, panelTop: -1500, sentinelTop: -200 });
    expect(rail()?.dataset.state).toBe('open');
    const link = screen.getByRole('link', { name: 'Go to the form' });
    expect(link.getAttribute('href')).toBe('#apply');
    expect(link.getAttribute('aria-describedby')).toBeTruthy();
    fireEvent.click(link);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
    // El título, no el campo: enfocar un control por script contaría como "empezó a aplicar".
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: 'Apply for this role' }),
    );
  });

  it('uses neutral labels and separate hints for the rail and the mobile bar', () => {
    renderPage();
    moveTo({ heroBottom: -10, panelTop: 1600 });
    const barLink = screen.getByRole('link', { name: 'Apply' });
    const hint = document.getElementById(barLink.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe('Takes you down to the application form.');
    expect(screen.queryByRole('link', { name: /my profile/i })).toBeNull();
  });

  it('keeps the rail open while it holds keyboard focus, then closes when focus leaves', () => {
    renderPage();
    moveTo({ heroBottom: -1900, panelTop: -1500, sentinelTop: -200 });
    const link = screen.getByRole('link', { name: 'Go to the form' });
    act(() => {
      link.focus();
    });
    moveTo({ heroBottom: 200, panelTop: 525, sentinelTop: 1795 });
    expect(rail()?.dataset.state).toBe('open');
    expect(document.activeElement).toBe(link);
    act(() => {
      link.blur();
    });
    expect(rail()?.dataset.state).toBe('closed');
  });

  it('hides once the panel no longer has a form (application sent)', () => {
    renderPage();
    moveTo({ heroBottom: -10, panelTop: 1600 });
    expect(bar()?.dataset.state).toBe('open');
    act(() => {
      document.querySelector('#apply form')?.remove();
    });
    moveTo({ heroBottom: -1900, panelTop: -1500, sentinelTop: -200 });
    expect(rail()?.dataset.state).toBe('closed');
    moveTo({ heroBottom: -10, panelTop: 1600 });
    expect(bar()?.dataset.state).toBe('closed');
  });
});
