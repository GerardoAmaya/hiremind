// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import type { ChallengeTemplateKey, RoundWeights } from '@hiremind/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_WEIGHTS, type RoundKey } from '@/lib/hiring/weights';
import { renderWithIntl } from '@/test/render';
import { WeightsEditor } from './weights-editor';

afterEach(() => {
  cleanup();
});

function Harness({ template }: { template?: ChallengeTemplateKey }) {
  const [weights, setWeights] = useState<RoundWeights>(DEFAULT_WEIGHTS);
  const [last, setLast] = useState<RoundKey>('behavioral');
  return (
    <WeightsEditor
      weights={weights}
      onChange={setWeights}
      lastEdited={last}
      onEdit={setLast}
      template={template}
    />
  );
}

const sum = () => document.querySelector('[data-state]:not([role="img"])');

describe('WeightsEditor', () => {
  it('shows a live sum that reports missing, extra and balanced', () => {
    renderWithIntl(<Harness />);
    expect(sum()?.getAttribute('data-state')).toBe('ok');
    expect(screen.getByRole('status').textContent).toContain('adds up to 100');

    fireEvent.change(screen.getByRole('spinbutton', { name: /Behavioral$/ }), {
      target: { value: '10' },
    });
    expect(sum()?.getAttribute('data-state')).toBe('under');
    expect(screen.getByRole('status').textContent).toContain('90');
    expect(screen.getByRole('status').textContent).toContain('10 missing');

    fireEvent.change(screen.getByRole('spinbutton', { name: /Behavioral$/ }), {
      target: { value: '40' },
    });
    expect(sum()?.getAttribute('data-state')).toBe('over');
    expect(screen.getByRole('status').textContent).toContain('20 too many');

    fireEvent.click(screen.getByRole('button', { name: 'Balance to 100' }));
    expect(sum()?.getAttribute('data-state')).toBe('ok');
  });

  it('labels the tests and review weights for the challenge template', () => {
    renderWithIntl(<Harness template="PRODUCT" />);
    expect(screen.getByRole('spinbutton', { name: /Key points$/ })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: /Rubric$/ })).toBeTruthy();
    expect(screen.getByText('Deliverable graded by AI against the rubric.')).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: /Behavioral$/ })).toBeTruthy();
  });

  it('keeps the code labels for API challenges', () => {
    renderWithIntl(<Harness template="API" />);
    expect(screen.getByRole('spinbutton', { name: /Hidden tests$/ })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: /Code review$/ })).toBeTruthy();
  });
});
