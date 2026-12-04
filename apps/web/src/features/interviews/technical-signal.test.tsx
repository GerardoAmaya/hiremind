// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import type { BehavioralRoundDetail } from '@hiremind/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithIntl } from '@/test/render';
import { TechnicalSignalBlock } from './evaluation-panel';

type Evaluation = NonNullable<BehavioralRoundDetail['evaluation']>;

function evaluation(technical?: Evaluation['result']['technical']): Evaluation {
  return {
    result: {
      competencies: [],
      stories: [],
      strengths: [],
      concerns: [],
      summary: 'ok',
      recommendation: 'yes',
      ...(technical === undefined ? {} : { technical }),
    },
    model: 'm',
    promptRef: 'behavioral-eval@2',
    discardedEvidence: 0,
    createdAt: '2026-12-03T10:00:00.000Z',
  };
}

afterEach(cleanup);

describe('TechnicalSignalBlock', () => {
  it('renders nothing for old evaluations without a technical block', () => {
    const { container } = renderWithIntl(<TechnicalSignalBlock evaluation={evaluation()} />);
    expect(container.innerHTML).toBe('');
  });

  it('shows the signal, the summary and each question with its verbatim quote', () => {
    renderWithIntl(
      <TechnicalSignalBlock
        evaluation={evaluation({
          asked: 2,
          signal: 'ADEQUATE',
          summary: 'Reasons about trade-offs with examples.',
          items: [
            {
              question: 'When would you not use Redis?',
              evidenceQuote: 'not as the source of truth',
              assessment: 'Separates cache from persistence.',
            },
          ],
        })}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Technical signal' })).toBeTruthy();
    expect(screen.getByText('Adequate')).toBeTruthy();
    expect(screen.getByText('2 questions asked')).toBeTruthy();
    expect(screen.getByText(/Not part of the behavioral score/)).toBeTruthy();
    expect(screen.getByText('When would you not use Redis?')).toBeTruthy();
    expect(screen.getByText(/“not as the source of truth”/)).toBeTruthy();
    expect(screen.getByText('Separates cache from persistence.')).toBeTruthy();
  });

  it('explains when no answer kept verifiable evidence', () => {
    renderWithIntl(
      <TechnicalSignalBlock
        evaluation={evaluation({ asked: 1, signal: 'NOT_ASSESSED', summary: 's', items: [] })}
      />,
    );
    expect(screen.getByText('Not assessed')).toBeTruthy();
    expect(screen.getByText('No answer with verifiable evidence.')).toBeTruthy();
  });
});
