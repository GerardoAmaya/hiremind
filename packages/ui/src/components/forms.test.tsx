import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './button';
import { Notice } from './notice';
import { SegmentedControl } from './segmented-control';
import { TextField } from './text-field';

describe('TextField', () => {
  it('ties the label, hint and error to the input', () => {
    render(<TextField id="email" label="Email" hint="Work email" error="Invalid email" />);
    const input = screen.getByLabelText('Email');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe('email-error email-hint');
    expect(document.getElementById('email-error')?.textContent).toContain('Invalid email');
  });

  it('is not marked invalid without an error', () => {
    render(<TextField id="name" label="Name" />);
    const input = screen.getByLabelText('Name');
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(input.hasAttribute('aria-describedby')).toBe(false);
  });
});

describe('SegmentedControl', () => {
  it('renders a named radio group and reports changes', () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        name="role"
        legend="Role"
        value="RECRUITER"
        onChange={onChange}
        options={[
          { value: 'OWNER', label: 'Owner' },
          { value: 'RECRUITER', label: 'Recruiter' },
        ]}
      />,
    );
    expect(screen.getByRole('group', { name: 'Role' })).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Recruiter/ }).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /Owner/ }));
    expect(onChange).toHaveBeenCalledWith('OWNER');
  });

  it('reflows into two columns on mobile without a border on the last row', () => {
    render(
      <SegmentedControl
        name="level"
        legend="Level"
        hideLegend
        orientation="grid"
        value="ALL"
        onChange={vi.fn()}
        options={[
          { value: 'ALL', label: 'All' },
          { value: 'JUNIOR', label: 'Junior' },
          { value: 'MID', label: 'Mid' },
          { value: 'SENIOR', label: 'Senior' },
        ]}
      />,
    );
    const group = screen.getByRole('group', { name: 'Level' });
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(4);
    const cells = radios.map((radio) => radio.closest('label')?.className ?? '');
    const row = group.querySelector('div');
    expect(row?.className).toContain('grid-cols-2');
    expect(row?.className).toContain('sm:flex');
    // Primera fila: bordes inferiores; columna izquierda: borde derecho; última fila sin borde inferior.
    expect(cells[0]).toMatch(/(^| )border-r( |$)/);
    expect(cells[0]).toMatch(/(^| )border-b( |$)/);
    expect(cells[1]).not.toMatch(/(^| )border-r( |$)/);
    expect(cells[2]).not.toMatch(/(^| )border-b( |$)/);
    expect(cells[3]).not.toMatch(/(^| )border-b( |$)/);
  });

  it('stacks on mobile and goes to a row from sm with the responsive orientation', () => {
    render(
      <SegmentedControl
        name="mode"
        legend="Mode"
        orientation="responsive"
        value="A"
        onChange={vi.fn()}
        options={[
          { value: 'A', label: 'With a practical exercise (5)' },
          { value: 'B', label: 'With a technical interview (4)' },
        ]}
      />,
    );
    const group = screen.getByRole('group', { name: 'Mode' });
    const row = group.querySelector('div');
    expect(row?.className).toContain('flex-col');
    expect(row?.className).toContain('sm:flex-row');
    const first = within(group).getAllByRole('radio')[0]?.closest('label')?.className ?? '';
    expect(first).toMatch(/(^| )border-b( |$)/);
    expect(first).toContain('sm:border-r');
    // Etiquetas largas (otro idioma, conteos de dos cifras) envuelven en vez de salirse.
    const text = within(group)
      .getAllByRole('radio')[1]
      ?.closest('label')
      ?.querySelector('span.font-mono');
    expect(text?.className).toContain('whitespace-normal');
    expect(text?.className).not.toContain('whitespace-nowrap');
  });
});

describe('Button', () => {
  it('disables itself and exposes aria-busy while loading', () => {
    render(<Button loading>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
  });

  it('shows a spinner while loading and none otherwise', () => {
    const { container, rerender } = render(<Button>Save</Button>);
    expect(container.querySelector('[data-testid="button-spinner"]')).toBeNull();
    rerender(<Button loading>Save</Button>);
    expect(container.querySelector('[data-testid="button-spinner"]')).not.toBeNull();
  });
});

describe('Notice', () => {
  it('announces failures as alerts with a textual prefix', () => {
    render(<Notice tone="fail">Wrong password</Notice>);
    expect(screen.getByRole('alert').textContent).toBe('ERRWrong password');
  });
});
