import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChoiceTiles } from './choice-tiles';
import { ReorderControls } from './reorder-controls';
import { RestrictedPanel } from './restricted-panel';
import { SaveIndicator } from './save-indicator';
import { SeverityChip } from './severity-chip';
import { ToggleChips } from './toggle-chips';

afterEach(cleanup);

describe('ChoiceTiles', () => {
  it('uses native radios and keeps disabled options visible but not selectable', () => {
    const onChange = vi.fn();
    render(
      <ChoiceTiles
        name="cat"
        legend="Category"
        value="a"
        onChange={onChange}
        options={[
          { value: 'a', label: 'Alpha', description: 'first' },
          { value: 'b', label: 'Beta', description: 'second' },
          { value: 'c', label: 'Gamma', description: 'later', disabled: true, badge: 'Soon' },
        ]}
      />,
    );
    const alpha = screen.getByRole<HTMLInputElement>('radio', { name: /Alpha/ });
    const gamma = screen.getByRole<HTMLInputElement>('radio', { name: /Gamma/ });
    expect(alpha.checked).toBe(true);
    expect(gamma.disabled).toBe(true);
    expect(screen.getByText('Soon')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Beta/ }));
    expect(onChange).toHaveBeenCalledWith('b');
  });
});

describe('role challenge primitives', () => {
  it('labels severity with text and marks restricted sections with a badge', () => {
    render(
      <RestrictedPanel id="r" title="Seeded bugs" badge="Recruiter only">
        <SeverityChip level={3} label="High" />
      </RestrictedPanel>,
    );
    expect(screen.getByRole('region', { name: 'Seeded bugs' })).toBeTruthy();
    expect(screen.getByText('Recruiter only')).toBeTruthy();
    expect(screen.getByText('High')).toBeTruthy();
  });

  it('announces the save state as a status', () => {
    render(<SaveIndicator state="saved" label="Saved 10:00:00" />);
    expect(screen.getByRole('status').textContent).toContain('Saved 10:00:00');
  });

  it('toggles chips keeping the option order', () => {
    const onChange = vi.fn();
    render(
      <ToggleChips
        label="Backlog"
        values={['B-3']}
        onChange={onChange}
        options={[
          { value: 'B-1', label: 'B-1' },
          { value: 'B-3', label: 'B-3' },
        ]}
      />,
    );
    const b1 = screen.getByRole('button', { name: 'B-1' });
    expect(b1.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(b1);
    expect(onChange).toHaveBeenCalledWith(['B-1', 'B-3']);
  });

  it('moves with buttons and Alt+arrows, disabling the edges', () => {
    const onMove = vi.fn();
    render(
      <ReorderControls
        index={0}
        count={3}
        onMove={onMove}
        upLabel="Up"
        downLabel="Down"
        handleLabel="Drag"
      />,
    );
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Up' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Down' }));
    fireEvent.keyDown(screen.getByRole('img', { name: 'Drag' }), {
      key: 'ArrowDown',
      altKey: true,
    });
    expect(onMove).toHaveBeenCalledTimes(2);
    expect(onMove).toHaveBeenLastCalledWith(1);
  });
});
