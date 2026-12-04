// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import type { TechnicalQuestionContext } from '@hiremind/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rowsFromQuestions, type QuestionRow } from '@/lib/hiring/technical-questions';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { TechnicalQuestionEditor } from './technical-question-editor';

afterEach(() => {
  latest = [];
  cleanup();
  vi.unstubAllGlobals();
});

const ORG = '00000000-0000-4000-8000-0000000000aa';
const GENERATE = `/orgs/${ORG}/jobs/technical-questions/generate`;
const REGENERATE = `/orgs/${ORG}/jobs/technical-questions/regenerate`;
const context: TechnicalQuestionContext = {
  title: 'Backend engineer',
  description: 'Own the booking APIs used by thousands of travellers every day.',
  level: 'MID',
  stack: ['Node.js'],
  category: 'ENGINEERING',
  language: 'en',
};
const question = (n: number) => ({
  text: `How would you design part number ${String(n)} of the system?`,
  expectedPoints: n % 2 === 0 ? 'Trade-offs and metrics.' : null,
});

let latest: QuestionRow[] = [];
function Harness({
  initial = [],
  error = false,
  locked = false,
}: {
  initial?: QuestionRow[];
  error?: boolean;
  locked?: boolean;
}) {
  const [rows, setRows] = useState<QuestionRow[]>(initial);
  return (
    <TechnicalQuestionEditor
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

describe('TechnicalQuestionEditor', () => {
  it('generates the requested number of questions with the AI', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        path: GENERATE,
        status: 200,
        body: {
          questions: [1, 2, 3, 4, 5, 6, 7].map(question),
          promptRef: 'technical-questions@1',
        },
      },
    ]);
    renderWithIntl(<Harness />);
    expect(screen.getByText('No questions yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: '7' }));
    fireEvent.click(screen.getByRole('button', { name: 'Generate with AI' }));

    await screen.findByRole('textbox', { name: 'Question 7' });
    expect(latest).toHaveLength(7);
    expect(latest[1]?.expectedPoints).toBe('Trade-offs and metrics.');
    expect(screen.getByText('7 of 5 to 8 questions')).toBeTruthy();
    const [, init] = fetch.mock.calls[0] ?? [];
    expect(JSON.parse(String(init?.body))).toEqual({ job: context, count: 7 });
  });

  it('edits, reorders, removes and adds questions with the keyboard-friendly controls', () => {
    mockFetch([]);
    renderWithIntl(<Harness initial={rowsFromQuestions([1, 2, 3].map(question))} />);

    fireEvent.change(screen.getByRole('textbox', { name: 'Question 1' }), {
      target: { value: 'Rewritten first question?' },
    });
    expect(texts()[0]).toBe('Rewritten first question?');

    fireEvent.click(screen.getByRole('button', { name: 'Move question 1 down' }));
    expect(texts()[1]).toBe('Rewritten first question?');

    fireEvent.click(screen.getByRole('button', { name: 'Remove question 2' }));
    expect(latest).toHaveLength(2);
    expect(texts()).not.toContain('Rewritten first question?');

    fireEvent.click(screen.getByRole('button', { name: '+ Add question' }));
    expect(latest).toHaveLength(3);
    expect(latest[2]?.text).toBe('');
  });

  it('caps the list at 8 questions', () => {
    mockFetch([]);
    renderWithIntl(<Harness initial={rowsFromQuestions([1, 2, 3, 4, 5, 6, 7, 8].map(question))} />);
    const add = screen.getByRole('button', { name: /Up to 8 questions/ });
    expect((add as HTMLButtonElement).disabled).toBe(true);
  });

  it('regenerates a single question without touching the others', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        path: REGENERATE,
        status: 200,
        body: {
          question: { text: 'A brand new question about caching?', expectedPoints: 'TTL' },
          promptRef: 'technical-questions@1',
        },
      },
    ]);
    renderWithIntl(<Harness initial={rowsFromQuestions([1, 2, 3, 4, 5].map(question))} />);
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate question 3 with AI' }));
    await waitFor(() => {
      expect(texts()[2]).toBe('A brand new question about caching?');
    });
    expect(texts()[0]).toBe(question(1).text);
    expect(latest[2]?.expectedPoints).toBe('TTL');
    const [, init] = fetch.mock.calls[0] ?? [];
    const body = JSON.parse(String(init?.body)) as { index: number; questions: unknown[] };
    expect(body.index).toBe(2);
    expect(body.questions).toHaveLength(5);
  });

  it('explains the AI quota instead of a generic error', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        path: GENERATE,
        status: 429,
        body: { error: 'quota_exceeded', message: 'quota' },
      },
    ]);
    renderWithIntl(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate with AI' }));
    expect(await screen.findByText(/reached the AI usage limit/)).toBeTruthy();
    expect(callsTo(fetch, 'POST', GENERATE)).toBe(1);
    expect(latest).toHaveLength(0);
  });

  it('marks invalid rows when the step does not validate', () => {
    mockFetch([]);
    renderWithIntl(
      <Harness
        error
        initial={[...rowsFromQuestions([1, 2, 3, 4].map(question)), ...rowsFromQuestions([])]}
      />,
    );
    expect(screen.getByText('The technical interview needs 5 to 8 questions.')).toBeTruthy();
  });

  it('is read-only once a candidate started the technical interview', () => {
    mockFetch([]);
    renderWithIntl(<Harness locked initial={rowsFromQuestions([1, 2, 3, 4, 5].map(question))} />);
    expect(screen.getByText(/questions are locked/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Generate with AI' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove question/ })).toBeNull();
    const list = screen.getByRole('list', { name: 'Technical interview questions' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
  });
});
