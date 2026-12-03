import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CommandPalette,
  filterCommands,
  useCommandPaletteHotkey,
  type Command,
} from './command-palette';

afterEach(cleanup);

function makeCommands(onSelect: (id: string) => void): Command[] {
  return [
    {
      id: 'jobs',
      label: 'Vacantes',
      group: 'Ir a',
      keywords: ['jobs'],
      onSelect: () => {
        onSelect('jobs');
      },
    },
    {
      id: 'candidates',
      label: 'Candidatos',
      group: 'Ir a',
      onSelect: () => {
        onSelect('candidates');
      },
    },
    {
      id: 'new-job',
      label: 'Nueva vacante',
      group: 'Acciones',
      keywords: ['create job'],
      onSelect: () => {
        onSelect('new-job');
      },
    },
  ];
}

function Harness({ commands }: { commands: Command[] }) {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => {
    setOpen((value) => !value);
  }, []);
  useCommandPaletteHotkey(toggle);
  return (
    <>
      <button type="button">outside</button>
      <CommandPalette
        commands={commands}
        open={open}
        onOpenChange={setOpen}
        label="Command palette"
        placeholder="Search"
        emptyText="No results"
      />
    </>
  );
}

const combobox = () => screen.getByRole('combobox', { name: 'Command palette' });
const activeLabel = () => {
  const id = combobox().getAttribute('aria-activedescendant');
  return id ? document.getElementById(id)?.textContent : null;
};

describe('filterCommands', () => {
  const commands = makeCommands(() => undefined);

  it('matches ignoring case and accents, across label, group and keywords', () => {
    expect(filterCommands(commands, 'VACÁNTE').map((c) => c.id)).toEqual(['jobs', 'new-job']);
    expect(filterCommands(commands, 'create').map((c) => c.id)).toEqual(['new-job']);
    expect(filterCommands(commands, 'acciones').map((c) => c.id)).toEqual(['new-job']);
  });

  it('ranks labels that start with the query first', () => {
    expect(filterCommands(commands, 'nueva').map((c) => c.id)).toEqual(['new-job']);
    expect(filterCommands(commands, 'vacante').map((c) => c.id)).toEqual(['jobs', 'new-job']);
  });

  it('returns everything for an empty query', () => {
    expect(filterCommands(commands, '  ')).toHaveLength(3);
  });
});

describe('CommandPalette', () => {
  it('opens with Ctrl+K and Cmd+K, focusing the combobox', () => {
    render(<Harness commands={makeCommands(() => undefined)} />);
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Command palette' }).getAttribute('aria-modal')).toBe(
      'true',
    );
    expect(document.activeElement).toBe(combobox());

    fireEvent.keyDown(window, { key: 'K', metaKey: true });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('moves the active option with arrows (wrapping), Home and End', () => {
    render(<Harness commands={makeCommands(() => undefined)} />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });

    expect(activeLabel()).toContain('Vacantes');
    fireEvent.keyDown(combobox(), { key: 'ArrowDown' });
    expect(activeLabel()).toContain('Candidatos');
    fireEvent.keyDown(combobox(), { key: 'End' });
    expect(activeLabel()).toContain('Nueva vacante');
    fireEvent.keyDown(combobox(), { key: 'ArrowDown' });
    expect(activeLabel()).toContain('Vacantes');
    fireEvent.keyDown(combobox(), { key: 'ArrowUp' });
    expect(activeLabel()).toContain('Nueva vacante');
    fireEvent.keyDown(combobox(), { key: 'Home' });
    expect(activeLabel()).toContain('Vacantes');

    const selected = screen
      .getAllByRole('option')
      .filter((o) => o.getAttribute('aria-selected') === 'true');
    expect(selected).toHaveLength(1);
  });

  it('filters as you type and runs the active command with Enter, then closes', () => {
    const onSelect = vi.fn();
    render(<Harness commands={makeCommands(onSelect)} />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });

    fireEvent.change(combobox(), { target: { value: 'cand' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(combobox(), { key: 'Enter' });

    expect(onSelect).toHaveBeenCalledWith('candidates');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows an empty status and ignores Enter when nothing matches', () => {
    const onSelect = vi.fn();
    render(<Harness commands={makeCommands(onSelect)} />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    fireEvent.change(combobox(), { target: { value: 'zzz' } });

    expect(screen.getByRole('status').textContent).toBe('No results');
    expect(combobox().hasAttribute('aria-activedescendant')).toBe(false);
    fireEvent.keyDown(combobox(), { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('closes with Escape and returns focus to the element that opened it', () => {
    render(<Harness commands={makeCommands(() => undefined)} />);
    const outside = screen.getByRole('button', { name: 'outside' });
    outside.focus();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(combobox());

    fireEvent.keyDown(combobox(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('traps Tab inside the dialog', () => {
    render(<Harness commands={makeCommands(() => undefined)} />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = combobox();
    act(() => {
      fireEvent.keyDown(input, { key: 'Tab' });
    });
    expect(document.activeElement).toBe(input);
    act(() => {
      fireEvent.keyDown(input, { key: 'Tab', shiftKey: true });
    });
    expect(document.activeElement).toBe(input);
  });

  it('runs a command on click', () => {
    const onSelect = vi.fn();
    render(<Harness commands={makeCommands(onSelect)} />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    fireEvent.click(screen.getByRole('option', { name: /Nueva vacante/ }));
    expect(onSelect).toHaveBeenCalledWith('new-job');
  });
});
