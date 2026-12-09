// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import type { TechnicalQuestionContext } from '@hiremind/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shortRowsFromTexts, type ShortQuestionRow } from '@/lib/hiring/behavioral-questions';
import { mockFetch, renderWithIntl } from '@/test/render';
import { BehavioralQuestionEditor } from './behavioral-question-editor';

afterEach(() => {
  latest = [];
  cleanup();
  vi.unstubAllGlobals();
});

const ORG = '00000000-0000-4000-8000-0000000000aa';
const GENERATE = `/orgs/${ORG}/jobs/behavioral-technical-questions/generate`;
const REGENERATE = `/orgs/${ORG}/jobs/behavioral-technical-questions/regenerate`;
const context: TechnicalQuestionContext = {
  title: 'Backend engineer',
  description: 'Own the booking APIs used by thousands of travellers every day.',
  level: 'MID',
  stack: ['Node.js'],
  category: 'ENGINEERING',
  language: 'en',
};
const q = (n: number) => `When would you avoid pattern number ${String(n)}?`;

let latest: ShortQuestionRow[] = [];
function Harness({
  initial = [],
  error = false,
  locked = false,
}: {
  initial?: ShortQuestionRow[];
  error?: boolean;
  locked?: boolean;
}) {
  const [rows, setRows] = useState<ShortQuestionRow[]>(initial);
  return (
    <BehavioralQuestionEditor
      orgId={ORG}
      context={context}
      rows={rows}
      onChange={(next) => {
        latest = next;
        setRows(next);
      }}
      error={error}
      locked={locked}
    />
  );
}

const texts = () => latest.map((r) => r.text);

describe('BehavioralQuestionEditor', () => {
  it('explains that leaving it empty lets the interviewer pick from the CV', () => {
    mockFetch([]);
    renderWithIntl(<Harness />);
    expect(screen.getByText(/picks the questions from the candidate's CV/)).toBeTruthy();
    expect(screen.getByText('0 of 3 questions')).toBeTruthy();
  });

  it('drafts questions with the AI from the job context', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        path: GENERATE,
        status: 200,
        body: { questions: [q(1), q(2)], promptRef: 'behavioral-technical-questions@1' },
      },
    ]);
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate with AI' }));
    await screen.findByRole('textbox', { name: 'Question 2' });
    expect(texts()).toEqual([q(1), q(2)]);
    expect(screen.getByText('2 of 3 questions')).toBeTruthy();
    const [, init] = fetch.mock.calls[0] ?? [];
    expect(JSON.parse(String(init?.body))).toEqual({ job: context, count: 2 });
  });

  it('regenerates one question sending the current list and the index', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        path: REGENERATE,
        status: 200,
        body: { question: q(9), promptRef: 'behavioral-technical-questions@1' },
      },
    ]);
    renderWithIntl(<Harness initial={shortRowsFromTexts([q(1), q(2)])} />);
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate question 2 with AI' }));
    await screen.findByDisplayValue(q(9));
    expect(texts()).toEqual([q(1), q(9)]);
    const [, init] = fetch.mock.calls[0] ?? [];
    expect(JSON.parse(String(init?.body))).toEqual({
      job: context,
      questions: [q(1), q(2)],
      index: 1,
    });
  });

  it('edits, reorders, removes and adds, with a cap of 3', () => {
    mockFetch([]);
    renderWithIntl(<Harness initial={shortRowsFromTexts([q(1), q(2)])} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Question 1' }), {
      target: { value: 'Rewritten first question?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Move question 1 down' }));
    expect(texts()).toEqual([q(2), 'Rewritten first question?']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove question 1' }));
    expect(texts()).toEqual(['Rewritten first question?']);
    fireEvent.click(screen.getByRole('button', { name: '+ Add question' }));
    fireEvent.click(screen.getByRole('button', { name: '+ Add question' }));
    expect(latest).toHaveLength(3);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: /Maximum 3 questions/ }).disabled,
    ).toBe(true);
  });

  it('shows inline validation for short rows and is read-only when locked', () => {
    mockFetch([]);
    const { unmount } = renderWithIntl(<Harness initial={shortRowsFromTexts(['short'])} error />);
    expect(screen.getByText('Write at least 10 characters.')).toBeTruthy();
    unmount();
    renderWithIntl(<Harness initial={shortRowsFromTexts([q(1)])} locked />);
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Question 1' }).readOnly).toBe(
      true,
    );
    expect(screen.queryByRole('button', { name: 'Generate with AI' })).toBeNull();
  });
});
