// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_VISIBLE_TOASTS, ToastProvider, useToasts, type ToastInput } from './toast';

let api: ReturnType<typeof useToasts>;
function Probe() {
  api = useToasts();
  return null;
}
function setup() {
  render(
    <ToastProvider dismissLabel="Dismiss">
      <Probe />
    </ToastProvider>,
  );
}
const push = (input: ToastInput) => {
  act(() => {
    api.push(input);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ToastProvider', () => {
  it('keeps the live region mounted and stacks at most four toasts', () => {
    setup();
    expect(screen.getByRole('status')).toBeTruthy();
    for (let i = 1; i <= 6; i += 1) push({ tone: 'info', title: `Aviso ${i}` });
    expect(screen.getAllByRole('button', { name: 'Dismiss' })).toHaveLength(MAX_VISIBLE_TOASTS);
    expect(screen.queryByText('Aviso 1')).toBeNull();
    expect(screen.getByText('Aviso 6')).toBeTruthy();
  });

  it('auto-dismisses after the duration and pauses while hovered', () => {
    setup();
    push({ tone: 'pass', title: 'Hecho', durationMs: 1000 });
    const card = screen.getByText('Hecho').closest('div[class*="pointer-events-auto"]');
    if (!card) throw new Error('card not found');
    act(() => {
      vi.advanceTimersByTime(600);
    });
    fireEvent.mouseEnter(card);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText('Hecho')).toBeTruthy();
    fireEvent.mouseLeave(card);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.queryByText('Hecho')).toBeNull();
  });

  it('does not auto-dismiss an error with an action and runs the action once', () => {
    setup();
    const retry = vi.fn();
    push({ tone: 'fail', title: 'Falló', action: { label: 'Reintentar', onClick: retry } });
    expect(screen.queryByTestId('toast-progress')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Falló')).toBeNull();
  });

  it('dismisses with the close button and shows the tone tag', () => {
    setup();
    push({ tone: 'warn', title: 'Ojo' });
    expect(screen.getByText('WARN')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Ojo')).toBeNull();
  });
});
