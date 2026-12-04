// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithIntl } from '@/test/render';
import { emptyJobForm, selectCategory, templatesFor, type JobForm } from '@/lib/hiring/job-form';
import { CategoryPicker } from './category-picker';

/** Arnés: el picker más las plantillas permitidas, como en el asistente. */
function Harness() {
  const [form, setForm] = useState<JobForm>(() => emptyJobForm('en'));
  return (
    <>
      <CategoryPicker
        value={form.category}
        onChange={(category) => {
          setForm((current) => selectCategory(current, category));
        }}
      />
      <p data-testid="templates">{templatesFor(form.category).join(',')}</p>
      <p data-testid="template">{form.template}</p>
    </>
  );
}

afterEach(cleanup);

describe('CategoryPicker', () => {
  it('groups categories in families and keeps the second wave disabled as coming soon', () => {
    renderWithIntl(<Harness />);
    for (const family of ['Technology', 'Product', 'Finance & control', 'People']) {
      expect(screen.getByRole('group', { name: family })).toBeTruthy();
    }
    for (const name of [/Accounting/, /Audit/, /HR/]) {
      expect(screen.getByRole<HTMLInputElement>('radio', { name }).disabled).toBe(true);
    }
    expect(screen.getAllByText('Coming soon')).toHaveLength(3);
    expect(screen.getByText(/written people case plus a voice role-play/)).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Engineering/ }).checked).toBe(true);
  });

  it('filters templates by category and auto-selects the only one', () => {
    renderWithIntl(<Harness />);
    expect(screen.getByTestId('templates').textContent).toBe('API,FULLSTACK');

    fireEvent.click(screen.getByRole('radio', { name: /QA/ }));
    expect(screen.getByTestId('templates').textContent).toBe('QA');
    expect(screen.getByTestId('template').textContent).toBe('QA');

    fireEvent.click(screen.getByRole('radio', { name: /Product owner/ }));
    expect(screen.getByTestId('template').textContent).toBe('PRODUCT');

    // Una categoría deshabilitada no cambia nada aunque se intente elegir.
    fireEvent.click(screen.getByRole('radio', { name: /Audit/ }));
    expect(screen.getByTestId('template').textContent).toBe('PRODUCT');
  });
});
