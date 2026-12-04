import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Combobox, filterOptions, type ComboboxOption } from './combobox';
import { CopyBlock } from './copy-block';
import { Toast } from './toast';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const OPTIONS: ComboboxOption<string>[] = [
  { value: '1', label: 'acme/api', detail: 'main' },
  { value: '2', label: 'acme/web', detail: 'develop', badge: 'Private' },
  { value: '3', label: 'acme/billing-service', detail: 'main' },
];

function Picker({ onSelect = vi.fn() }: { onSelect?: (v: string) => void }) {
  const [value, setValue] = useState<string | null>('2');
  return (
    <Combobox
      id="repo"
      label="Repository"
      placeholder="Search"
      emptyText="No repositories match."
      currentLabel="current"
      options={OPTIONS}
      value={value}
      onSelect={(v) => {
        setValue(v);
        onSelect(v);
      }}
    />
  );
}

describe('filterOptions', () => {
  it('matches every term against label and detail, ignoring accents and case', () => {
    expect(filterOptions(OPTIONS, 'ACME main').map((o) => o.value)).toEqual(['1', '3']);
    expect(filterOptions(OPTIONS, 'bílling').map((o) => o.value)).toEqual(['3']);
    expect(filterOptions(OPTIONS, '   ')).toHaveLength(3);
  });
});

describe('Combobox', () => {
  it('opens on ArrowDown at the current value and moves with the keyboard', () => {
    const onSelect = vi.fn();
    render(<Picker onSelect={onSelect} />);
    const input = screen.getByRole('combobox', { name: 'Repository' });
    expect(input.getAttribute('aria-expanded')).toBe('false');

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-expanded')).toBe('true');
    const active = () => document.getElementById(input.getAttribute('aria-activedescendant') ?? '');
    expect(active()?.textContent).toContain('acme/web');
    // La opción actual se marca con texto para lectores, no solo con el glifo.
    expect(active()?.textContent).toContain('(current)');

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(active()?.textContent).toContain('acme/billing-service');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(active()?.textContent).toContain('acme/api');
    fireEvent.keyDown(input, { key: 'End' });
    expect(active()?.textContent).toContain('acme/billing-service');
    fireEvent.keyDown(input, { key: 'Home' });
    expect(active()?.textContent).toContain('acme/api');

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('1');
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('filters while typing, shows the empty text and closes then clears with Escape', () => {
    render(<Picker />);
    const input = screen.getByRole<HTMLInputElement>('combobox', { name: 'Repository' });
    fireEvent.change(input, { target: { value: 'billing' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('No repositories match.')).toBeTruthy();

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.value).toBe('zzz');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('');
  });

  it('selects with the mouse and is inert while busy', () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <Combobox
        id="r"
        label="Repository"
        placeholder="Search"
        emptyText="none"
        currentLabel="current"
        options={OPTIONS}
        value={null}
        onSelect={onSelect}
      />,
    );
    const input = screen.getByRole('combobox');
    fireEvent.click(input);
    fireEvent.click(screen.getByRole('option', { name: /acme\/web/ }));
    expect(onSelect).toHaveBeenCalledWith('2');

    rerender(
      <Combobox
        id="r"
        label="Repository"
        placeholder="Search"
        emptyText="none"
        currentLabel="current"
        options={OPTIONS}
        value={null}
        busy
        onSelect={onSelect}
      />,
    );
    const busy = screen.getByRole<HTMLInputElement>('combobox');
    expect(busy.disabled).toBe(true);
    expect(busy.getAttribute('aria-busy')).toBe('true');
  });
});

describe('Toast', () => {
  it('announces in an always-mounted status region and auto-dismisses', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    const { rerender } = render(
      <Toast toast={null} dismissLabel="Dismiss" onDismiss={onDismiss} durationMs={1000} />,
    );
    const region = screen.getByRole('status');
    expect(region.textContent).toBe('');

    rerender(
      <Toast
        toast={{ id: 'a', tone: 'pass', title: 'GitHub connected' }}
        dismissLabel="Dismiss"
        onDismiss={onDismiss}
        durationMs={1000}
      />,
    );
    expect(screen.getByRole('status').textContent).toContain('GitHub connected');
    expect(screen.getByText('OK')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(1100);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('pauses while hovered and closes from its button', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(
      <Toast
        toast={{ id: 'b', tone: 'fail', title: 'Could not connect', body: 'Try again' }}
        dismissLabel="Dismiss"
        onDismiss={onDismiss}
        durationMs={1000}
      />,
    );
    fireEvent.mouseEnter(screen.getByText('Could not connect').closest('div') as HTMLElement);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('CopyBlock', () => {
  it('copies the code and announces the result', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(
      <CopyBlock
        title="hiremind.yml"
        label="Example hiremind.yml"
        code={'version: 1\nruntime: node22'}
        copyLabel="Copy"
        copiedLabel="Copied to the clipboard"
        failedLabel="Could not copy"
      />,
    );
    expect(screen.getByLabelText('Example hiremind.yml').textContent).toBe(
      'version: 1\nruntime: node22',
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith('version: 1\nruntime: node22');
    expect(screen.getByRole('status').textContent).toBe('Copied to the clipboard');
  });

  it('announces a failure when the clipboard is unavailable', async () => {
    vi.stubGlobal('navigator', {});
    render(
      <CopyBlock
        title="f"
        label="l"
        code="x"
        copyLabel="Copy"
        copiedLabel="Copied"
        failedLabel="Could not copy"
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      await Promise.resolve();
    });
    expect(screen.getByRole('status').textContent).toBe('Could not copy');
  });
});
