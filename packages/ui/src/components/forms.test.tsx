import { fireEvent, render, screen } from '@testing-library/react';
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
});

describe('Button', () => {
  it('disables itself and exposes aria-busy while loading', () => {
    render(<Button loading>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
  });
});

describe('Notice', () => {
  it('announces failures as alerts with a textual prefix', () => {
    render(<Notice tone="fail">Wrong password</Notice>);
    expect(screen.getByRole('alert').textContent).toBe('ERRWrong password');
  });
});
