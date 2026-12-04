// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from '@hiremind/ui';
import { renderWithIntl } from '@/test/render';
import { hasSeenTour, tourKey } from '@/lib/tour/storage';
import type { TourDef } from '@/lib/tour/tours';
import { TourButton } from './tour-button';
import { tourCommands } from './tour-commands';
import { TourProvider, useTours } from './tour-provider';

const push = vi.fn();
const router = { push, replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/app/jobs' }));

const USER = '11111111-1111-4111-8111-111111111111';

// Se usan ids y textos reales del catálogo (tours.jobs) para que las claves existan.
function jobsTour(version = 1, target = '[data-tour="jobs-table"]'): TourDef {
  return {
    id: 'jobs',
    version,
    match: (p) => p === '/app/jobs',
    trigger: { kind: 'route' },
    steps: [
      { id: 'list', target },
      { id: 'create', target: '[data-tour="page-actions"]' },
    ],
  };
}

function Palette() {
  const tt = useTranslations('tours');
  const tours = useTours();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        open palette
      </button>
      <CommandPalette
        commands={tourCommands(tt, tours, () => undefined)}
        open={open}
        onOpenChange={setOpen}
        label="Palette"
        placeholder="Type"
        emptyText="None"
      />
    </>
  );
}

function renderPage(tours: TourDef[], extra?: React.ReactNode) {
  return renderWithIntl(
    <TourProvider userId={USER} tours={tours}>
      <div data-tour="jobs-table">Jobs table</div>
      <div data-tour="page-actions">
        <button type="button">New job</button>
      </div>
      <TourButton />
      <Palette />
      {extra}
    </TourProvider>,
  );
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([
    {},
  ] as unknown as DOMRectList);
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('TourProvider', () => {
  it('auto-starts on the first visit and is not shown again after finishing', () => {
    const view = renderPage([jobsTour()]);
    expect(screen.queryByRole('dialog')).toBeNull();
    advance(2000);
    expect(screen.getByRole('dialog', { name: 'Your jobs' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.localStorage.getItem(tourKey(USER, 'jobs', 1))).toBe('done');

    view.unmount();
    renderPage([jobsTour()]);
    advance(5000);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('remembers a skip and shows it again after a version bump', () => {
    const view = renderPage([jobsTour(1)]);
    advance(2000);
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(hasSeenTour(USER, 'jobs', 1)).toBe(true);
    view.unmount();

    renderPage([jobsTour(2)]);
    advance(2000);
    expect(screen.getByRole('dialog', { name: 'Your jobs' })).toBeTruthy();
  });

  it('replays from the section button and from the command palette', () => {
    window.localStorage.setItem(tourKey(USER, 'jobs', 1), 'done');
    renderPage([jobsTour()]);
    advance(3000);
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Take the tour: Jobs' }));
    expect(screen.getByRole('dialog', { name: 'Your jobs' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'open palette' }));
    fireEvent.click(screen.getByRole('option', { name: /Take this section's tour/ }));
    expect(screen.getByRole('dialog', { name: 'Your jobs' })).toBeTruthy();
  });

  it('does not auto-start while another modal dialog is open', () => {
    renderPage(
      [jobsTour()],
      <div role="dialog" aria-modal="true" aria-label="Busy">
        busy
      </div>,
    );
    advance(5000);
    expect(screen.queryByRole('dialog', { name: 'Your jobs' })).toBeNull();
  });

  it('skips a step whose target is not on screen', () => {
    renderPage([jobsTour(1, '[data-tour="missing"]')]);
    // Sin el primer objetivo igual arranca (el segundo existe) y salta directo al segundo paso.
    advance(2000);
    advance(1500);
    expect(screen.getByRole('dialog', { name: 'New job' })).toBeTruthy();
    expect(screen.getByText('Step 2 of 2')).toBeTruthy();
  });
});
