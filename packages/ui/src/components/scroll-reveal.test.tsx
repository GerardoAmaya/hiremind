import { act, cleanup, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScrollReveal } from './scroll-reveal';

class FakeObserver {
  static instances: FakeObserver[] = [];
  readonly targets = new Set<Element>();
  constructor(
    readonly callback: IntersectionObserverCallback,
    readonly options: IntersectionObserverInit = {},
  ) {
    FakeObserver.instances.push(this);
  }
  observe(target: Element) {
    this.targets.add(target);
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.targets.clear();
  }
  takeRecords() {
    return [];
  }
  /** Simula que `target` entra en pantalla. */
  enter(target: Element) {
    this.callback(
      [{ target, isIntersecting: true } as unknown as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

const TOPS: Record<string, number> = { above: -400, visible: 200, below: 1400, later: 2600 };

function Page() {
  return (
    <main id="scope">
      {Object.keys(TOPS).map((id) => (
        <section key={id} id={id} data-reveal="block">
          {id}
          <button type="button">{`share-${id}`}</button>
        </section>
      ))}
      <ScrollReveal scope="scope" />
    </main>
  );
}

const state = (id: string) => document.getElementById(id)?.getAttribute('data-reveal-state');

beforeEach(() => {
  FakeObserver.instances = [];
  window.sessionStorage.clear();
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  vi.stubGlobal('innerHeight', 900);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const top = TOPS[this.id] ?? 0;
    return { top, bottom: top + 100, height: 100 } as DOMRect;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ScrollReveal', () => {
  it('arms only blocks below the fold, so visible server HTML never flickers', () => {
    render(<Page />);
    expect(state('above')).toBeNull();
    expect(state('visible')).toBeNull();
    expect(state('below')).toBe('armed');
    expect(state('later')).toBe('armed');
  });

  it('reveals each block once when it enters the screen', () => {
    render(<Page />);
    const observer = FakeObserver.instances.at(-1) as FakeObserver;
    const below = document.getElementById('below') as HTMLElement;
    act(() => {
      observer.enter(below);
    });
    expect(state('below')).toBe('in');
    expect(observer.targets.has(below)).toBe(false);
    expect(state('later')).toBe('armed');
  });

  it('keeps armed blocks observed across StrictMode double mounting', () => {
    render(
      <StrictMode>
        <Page />
      </StrictMode>,
    );
    const observer = FakeObserver.instances.at(-1) as FakeObserver;
    expect(observer.targets.has(document.getElementById('later') as HTMLElement)).toBe(true);
  });

  it('does nothing with reduced motion or without IntersectionObserver', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query }));
    render(<Page />);
    expect(state('below')).toBeNull();
    cleanup();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }));
    vi.stubGlobal('IntersectionObserver', undefined);
    render(<Page />);
    expect(state('below')).toBeNull();
  });

  it('reveals blocks jumped over (unbounded top margin) and blocks that receive focus', () => {
    render(<Page />);
    const observer = FakeObserver.instances.at(-1) as FakeObserver;
    expect(observer.options.rootMargin).toBe('100000px 0px -6% 0px');
    const button = document.querySelector<HTMLButtonElement>('#later button') as HTMLButtonElement;
    act(() => {
      button.focus();
    });
    expect(state('later')).toBe('in');
    expect(observer.targets.has(document.getElementById('later') as HTMLElement)).toBe(false);
    expect(state('below')).toBe('armed');
  });

  it('arms nothing when coming back to a page already shown in this tab', () => {
    render(<Page />);
    expect(state('below')).toBe('armed');
    cleanup();
    render(<Page />);
    expect(state('below')).toBeNull();
    expect(state('later')).toBeNull();
  });
});
