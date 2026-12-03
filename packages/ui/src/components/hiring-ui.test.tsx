import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './confirm-dialog';
import { PipelineStrip } from './pipeline-strip';
import { Stepper } from './stepper';
import { distributeCells, WeightDistribution } from './weight-distribution';

afterEach(cleanup);

describe('distributeCells', () => {
  it('assigns one cell per point in order and pads the rest', () => {
    const { cells, overflow } = distributeCells([{ value: 20 }, { value: 30 }, { value: 10 }]);
    expect(cells).toHaveLength(100);
    expect(cells.filter((c) => c === 0)).toHaveLength(20);
    expect(cells.filter((c) => c === 1)).toHaveLength(30);
    expect(cells.filter((c) => c === null)).toHaveLength(40);
    expect(overflow).toBe(0);
  });

  it('reports overflow beyond 100', () => {
    expect(distributeCells([{ value: 70 }, { value: 45 }]).overflow).toBe(15);
  });
});

describe('WeightDistribution', () => {
  it('flags an over-allocation and exposes a text alternative', () => {
    render(
      <WeightDistribution
        label="Too much"
        parts={[
          { key: 'a', label: 'A', value: 80, tone: 'amber' },
          { key: 'b', label: 'B', value: 30, tone: 'candidate' },
        ]}
      />,
    );
    expect(screen.getByRole('img', { name: 'Too much' }).dataset.state).toBe('over');
  });
});

describe('Stepper', () => {
  it('marks the current step and lets you go back to completed ones only', () => {
    const onSelect = vi.fn();
    render(
      <Stepper
        label="Steps"
        current={1}
        onSelect={onSelect}
        steps={[
          { id: 'a', label: 'Data' },
          { id: 'b', label: 'Weights' },
          { id: 'c', label: 'Challenge' },
        ]}
      />,
    );
    expect(screen.getByText('Weights').closest('li')?.getAttribute('aria-current')).toBe('step');
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    const [back] = buttons;
    if (back) fireEvent.click(back);
    expect(onSelect).toHaveBeenCalledWith(0);
  });
});

describe('PipelineStrip', () => {
  it('toggles a lane filter with aria-pressed', () => {
    const onSelect = vi.fn();
    const lanes = [
      { id: 'invited', label: 'Invited', count: 2, tone: 'amber' as const },
      { id: 'done', label: 'Done', count: 1, tone: 'pass' as const },
    ];
    const { rerender } = render(
      <PipelineStrip
        label="Pipeline"
        lanes={lanes}
        selected={null}
        onSelect={onSelect}
        shareLabel={(lane, total) => `${lane.count} of ${total}`}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Invited/ }));
    expect(onSelect).toHaveBeenLastCalledWith('invited');

    rerender(
      <PipelineStrip
        label="Pipeline"
        lanes={lanes}
        selected="invited"
        onSelect={onSelect}
        shareLabel={(lane, total) => `${lane.count} of ${total}`}
      />,
    );
    const pressed = screen.getByRole('button', { name: /Invited/ });
    expect(pressed.getAttribute('aria-pressed')).toBe('true');
    expect(pressed.textContent).toContain('2 of 3');
    fireEvent.click(pressed);
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });
});

describe('ConfirmDialog', () => {
  it('focuses the safe action first and cancels with Escape', () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Cancel interview?"
        confirmLabel="Yes, cancel"
        cancelLabel="Go back"
        onCancel={onCancel}
        onConfirm={onConfirm}
      >
        The link stops working.
      </ConfirmDialog>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Cancel interview?' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Go back' }));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('cycles Tab between its own buttons', () => {
    render(
      <ConfirmDialog
        open
        title="Resend?"
        confirmLabel="Resend"
        cancelLabel="Back"
        onCancel={() => undefined}
        onConfirm={() => undefined}
      />,
    );
    const back = screen.getByRole('button', { name: 'Back' });
    const resend = screen.getByRole('button', { name: 'Resend' });
    resend.focus();
    fireEvent.keyDown(resend, { key: 'Tab' });
    expect(document.activeElement).toBe(back);
    fireEvent.keyDown(back, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(resend);
  });
});
