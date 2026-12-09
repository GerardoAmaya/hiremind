// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithIntl } from '@/test/render';
import { buildJobInput, emptyJobForm, validateJobStep, type JobForm } from '@/lib/hiring/job-form';
import { TechnicalQuestionsPicker } from './technical-questions-picker';

/** Arnés: el control conectado al formulario del asistente, como en el paso de rondas. */
function Harness() {
  const [form, setForm] = useState<JobForm>(() => emptyJobForm('en'));
  return (
    <>
      <TechnicalQuestionsPicker
        value={form.technicalQuestions}
        onChange={(technicalQuestions) => {
          setForm((current) => ({ ...current, technicalQuestions }));
        }}
      />
      <p data-testid="value">{form.technicalQuestions}</p>
    </>
  );
}

afterEach(cleanup);

describe('TechnicalQuestionsPicker', () => {
  it('offers 0 to 3 as a radio group, defaulting to 2 with its explanation', () => {
    renderWithIntl(<Harness />);
    const group = screen.getByRole('group', {
      name: 'Technical questions in the behavioral round',
    });
    expect(group).toBeTruthy();
    expect(screen.getAllByRole('radio').map((r) => (r as HTMLInputElement).value)).toEqual([
      '0',
      '1',
      '2',
      '3',
    ]);
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /2/ }).checked).toBe(true);
    expect(screen.getByText(/2 short judgement questions anchored to the CV/)).toBeTruthy();
  });

  it('updates the value and the one-line explanation', () => {
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole('radio', { name: /0/ }));
    expect(screen.getByTestId('value').textContent).toBe('0');
    expect(screen.getByText('Behavioral only: no technical questions.')).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: /1/ }));
    expect(screen.getByText(/1 short judgement question anchored/)).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: /3/ }));
    expect(screen.getByTestId('value').textContent).toBe('3');
  });
});

describe('job form technicalQuestions', () => {
  it('defaults to 2, is validated in the rounds step and travels in the POST body', () => {
    const form = {
      ...emptyJobForm('en'),
      title: 'QA engineer',
      description: 'Own the test strategy of our booking platform.',
      stackText: 'Playwright',
      behavioralPersonaId: '0b9d1f8e-3c4a-4f5b-9a6d-1e2f3a4b5c6d',
      defensePersonaId: '1c8e2a9f-4d5b-4a6c-8b7e-2f3a4b5c6d7e',
    };
    expect(form.technicalQuestions).toBe(2);
    expect(buildJobInput({ ...form, technicalQuestions: 0 }, 'OPEN').data?.technicalQuestions).toBe(
      0,
    );
    const bad = validateJobStep({ ...form, technicalQuestions: 4 }, 2);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors)).toEqual(['technicalQuestions']);
    expect(validateJobStep({ ...form, technicalQuestions: 3 }, 2).ok).toBe(true);
  });
});

describe('TechnicalQuestionsPicker with written questions', () => {
  it('replaces the control with a line that follows the list length', () => {
    renderWithIntl(<TechnicalQuestionsPicker value={2} writtenCount={2} onChange={() => {}} />);
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.getByText(/asks the 2 questions you wrote below/)).toBeTruthy();
  });
});

describe('job form behavioralTechnicalQuestions', () => {
  const base = {
    ...emptyJobForm('en'),
    title: 'QA engineer',
    description: 'Own the test strategy of our booking platform.',
    stackText: 'Playwright',
    behavioralPersonaId: '0b9d1f8e-3c4a-4f5b-9a6d-1e2f3a4b5c6d',
    defensePersonaId: '1c8e2a9f-4d5b-4a6c-8b7e-2f3a4b5c6d7e',
  };
  const rows = (texts: string[]) => texts.map((text, i) => ({ key: `k${String(i)}`, text }));

  it('with a list the count follows it and the list travels in the body', () => {
    const form = {
      ...base,
      technicalQuestions: 3,
      behavioralTechnicalQuestions: rows(['When would you not automate a test?']),
    };
    const data = buildJobInput(form, 'OPEN').data;
    expect(data?.technicalQuestions).toBe(1);
    expect(data?.behavioralTechnicalQuestions).toEqual(['When would you not automate a test?']);
  });

  it('without a list the field is omitted (older API compatibility)', () => {
    const data = buildJobInput(base, 'OPEN').data;
    expect(data).toBeDefined();
    expect(data && 'behavioralTechnicalQuestions' in data).toBe(false);
  });

  it('flags short rows in the rounds step', () => {
    const bad = validateJobStep({ ...base, behavioralTechnicalQuestions: rows(['too short']) }, 2);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors)).toEqual(['behavioralTechnicalQuestions']);
    expect(
      validateJobStep(
        { ...base, behavioralTechnicalQuestions: rows(['When would you not automate a test?']) },
        2,
      ).ok,
    ).toBe(true);
  });
});
