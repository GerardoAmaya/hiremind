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
  it('groups categories in families and enables every category (F4.5b)', () => {
    renderWithIntl(<Harness />);
    for (const family of ['Technology', 'Product', 'Finance & control', 'People']) {
      expect(screen.getByRole('group', { name: family })).toBeTruthy();
    }
    for (const name of [/Engineering/, /QA/, /Product owner/, /Accounting/, /Audit/, /HR/]) {
      expect(screen.getByRole<HTMLInputElement>('radio', { name }).disabled).toBe(false);
    }
    expect(screen.queryByText('Coming soon')).toBeNull();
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

    // F4.5b: finanzas y RR. HH. con su única plantilla elegida sola.
    for (const [name, template] of [
      [/Accounting/, 'ACCOUNTING'],
      [/Audit/, 'AUDIT'],
      [/HR/, 'HR'],
    ] as const) {
      fireEvent.click(screen.getByRole('radio', { name }));
      expect(screen.getByTestId('templates').textContent).toBe(template);
      expect(screen.getByTestId('template').textContent).toBe(template);
    }
  });
});
