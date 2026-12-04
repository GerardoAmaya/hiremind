import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Tour, type TourStep } from './tour';

const LABELS = {
  next: 'Next',
  back: 'Back',
  skip: 'Skip',
  done: 'Done',
  progress: (current: number, total: number) => `Step ${current} of ${total}`,
  keyboardHint: 'arrows to move',
};

const STEPS: TourStep[] = [
  { id: 'a', target: '[data-tour="a"]', title: 'First', body: 'Body A' },
  { id: 'missing', target: '[data-tour="nope"]', title: 'Missing', body: 'Never shown' },
  { id: 'b', target: '[data-tour="b"]', title: 'Second', body: 'Body B' },
];

function Harness({
  onFinish = () => undefined,
  onSkip = () => undefined,
}: {
  onFinish?: () => void;
  onSkip?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  return (
    <div>
      <button
        type="button"
        onClick={() => {
          setIndex(0);
          setOpen(true);
        }}
      >
        Start
      </button>
      <section data-tour="a">Section A</section>
      <section data-tour="b">Section B</section>
      <Tour
        open={open}
        steps={STEPS}
        index={index}
        onIndexChange={setIndex}
        onFinish={() => {
          setOpen(false);
          onFinish();
        }}
        onSkip={() => {
          setOpen(false);
          onSkip();
        }}
        labels={LABELS}
        targetTimeoutMs={200}
      />
    </div>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  // jsdom no calcula layout: todo elemento conectado "ocupa espacio".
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

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe('Tour', () => {
  it('walks the steps, skips a missing target and finishes', () => {
    const onFinish = vi.fn();
    render(<Harness onFinish={onFinish} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(screen.getByRole('dialog', { name: 'First' })).toBeTruthy();
    expect(screen.getByText('Step 1 of 3')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    // El paso sin objetivo se salta tras el tiempo de espera.
    advance(400);
    expect(screen.getByRole('dialog', { name: 'Second' })).toBeTruthy();
    expect(screen.queryByText('Never shown')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('supports arrow keys, Escape and returns focus to the opener', () => {
    const onSkip = vi.fn();
    render(<Harness onSkip={onSkip} />);
    const start = screen.getByRole('button', { name: 'Start' });
    start.focus();
    fireEvent.click(start);
    const dialog = screen.getByRole('dialog', { name: 'First' });
    // El foco entra a la tarjeta (botón principal).
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Next' }));

    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    advance(400);
    expect(screen.getByRole('dialog', { name: 'Second' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowLeft' });
    // Hacia atrás también salta el paso sin objetivo.
    advance(400);
    expect(screen.getByRole('dialog', { name: 'First' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(start);
  });

  it('keeps Tab inside the card and announces each step', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    const next = screen.getByRole('button', { name: 'Next' });
    const skip = screen.getByRole('button', { name: 'Skip' });
    next.focus();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab' });
    expect(document.activeElement).toBe(skip);
    expect(screen.getByText('Step 1 of 3: First')).toBeTruthy();
  });
});
