// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { SessionResponse } from '@hiremind/shared';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/features/shell/session-context';
import {
  bankView,
  DEFENSE_PATH,
  HOSTILE,
  INTERVIEW,
  ORG,
  roundDetail,
} from '@/test/defense-fixtures';
import { UUID } from '@/test/challenge-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { DefenseSection } from './defense-section';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

const session: SessionResponse = {
  user: { id: UUID(1), email: 'r@acme.test', name: 'Rita', locale: 'en' },
  organization: { id: ORG, name: 'Acme', slug: 'acme' },
  role: 'RECRUITER',
};

function renderSection() {
  renderWithIntl(
    <SessionProvider value={session}>
      <DefenseSection interviewId={INTERVIEW} candidateName="Ada" />
    </SessionProvider>,
  );
}

// jsdom no implementa scrollIntoView (el reproductor lleva a la vista el segmento citado).
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DefenseSection · bank', () => {
  it('lists the 3 chosen questions in call order with anchors, key points and follow-ups', async () => {
    mockFetch([
      { method: 'GET', path: `${DEFENSE_PATH}/bank`, status: 200, body: bankView() },
      { method: 'GET', path: DEFENSE_PATH, status: 404 },
    ]);
    renderSection();
    const chosen = await screen.findByRole('list', { name: 'Questions for the call' });
    const cards = within(chosen).getAllByRole('article');
    expect(cards).toHaveLength(3);
    expect(cards[0]?.textContent).toContain('Why does createUser go straight');
    expect(within(cards[0] as HTMLElement).getByText('Decision')).toBeTruthy();
    expect(within(cards[1] as HTMLElement).getByText('Scenario')).toBeTruthy();
    expect(within(cards[2] as HTMLElement).getByText("What's missing")).toBeTruthy();
    expect(within(cards[0] as HTMLElement).getByText('src/users/service.ts:3-6')).toBeTruthy();
    expect(within(cards[0] as HTMLElement).getByText('Mentions input validation')).toBeTruthy();
    expect(
      within(cards[0] as HTMLElement).getByText('What happens with a duplicated email?'),
    ).toBeTruthy();
    // Descartadas con su motivo.
    expect(screen.getByText('Discarded (1)')).toBeTruthy();
    expect(screen.getByText('File not found')).toBeTruthy();
    expect(screen.getByText(/not started the defense|hasn't started the defense/)).toBeTruthy();
  });

  it('renders hostile AI text as inert text', async () => {
    mockFetch([
      { method: 'GET', path: `${DEFENSE_PATH}/bank`, status: 200, body: bankView() },
      { method: 'GET', path: DEFENSE_PATH, status: 200, body: roundDetail() },
    ]);
    renderSection();
    await screen.findByRole('list', { name: 'Questions for the call' });
    expect(document.body.textContent).toContain(HOSTILE);
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('section script')).toBeNull();
  });

  it('regenerates the bank only after confirmation', async () => {
    const fetch = mockFetch([
      { method: 'GET', path: `${DEFENSE_PATH}/bank`, status: 200, body: bankView() },
      { method: 'GET', path: DEFENSE_PATH, status: 404 },
      {
        method: 'POST',
        path: `${DEFENSE_PATH}/bank/regenerate`,
        status: 202,
        body: bankView({ status: 'GENERATING', attempt: 2, questions: [], canRegenerate: false }),
      },
    ]);
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: 'Regenerate bank' }));
    expect(screen.getByRole('dialog', { name: 'Regenerate the question bank?' })).toBeTruthy();
    expect(callsTo(fetch, 'POST', `${DEFENSE_PATH}/bank/regenerate`)).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, regenerate' }));
    expect(await screen.findByText('Generating')).toBeTruthy();
    expect(callsTo(fetch, 'POST', `${DEFENSE_PATH}/bank/regenerate`)).toBe(1);
    expect(screen.queryByRole('button', { name: 'Regenerate bank' })).toBeNull();
  });

  it('hides regenerate when not allowed and explains an unavailable bank', async () => {
    mockFetch([
      {
        method: 'GET',
        path: `${DEFENSE_PATH}/bank`,
        status: 200,
        body: bankView({
          status: 'UNAVAILABLE',
          failureReason: 'not_enough_questions',
          canRegenerate: false,
        }),
      },
      { method: 'GET', path: DEFENSE_PATH, status: 404 },
    ]);
    renderSection();
    expect(await screen.findByText(/fewer than 3 questions had a verifiable anchor/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Regenerate bank' })).toBeNull();
  });
});

describe('DefenseSection · evaluation', () => {
  it('shows key points covered or missed, the 4 dimensions and seekable quotes', async () => {
    mockFetch([
      { method: 'GET', path: `${DEFENSE_PATH}/bank`, status: 200, body: bankView() },
      { method: 'GET', path: DEFENSE_PATH, status: 200, body: roundDetail() },
    ]);
    renderSection();
    const list = await screen.findByRole('list', { name: 'Evaluation by question' });
    const [first, second] = within(list).getAllByRole('article') as [HTMLElement, HTMLElement];

    expect(within(first).getByText('Understanding')).toBeTruthy();
    expect(within(first).getByText('Communication')).toBeTruthy();
    expect(within(first).getByText('Coherence')).toBeTruthy();
    expect(within(first).getByText('Coverage')).toBeTruthy();
    expect(within(first).getByText('4 / 5')).toBeTruthy();
    expect(within(first).getByText('50%')).toBeTruthy();
    expect(within(first).getByText('✓ Covered')).toBeTruthy();
    expect(within(first).getByText('✗ Missed')).toBeTruthy();
    expect(within(first).getByText('Mentions input validation')).toBeTruthy();
    expect(within(first).getByText('Explains the trade-off')).toBeTruthy();
    expect(within(second).getByText('Not asked')).toBeTruthy();
    expect(within(second).getByText('Honest "I don\'t know"')).toBeTruthy();
    expect(screen.getByText('62')).toBeTruthy();

    // La cita lleva la grabación (o la transcripción, sin audio) a su minuto.
    const chip = within(first).getAllByRole('button', { name: /I skipped validation/ })[0];
    expect(chip?.textContent).toContain('01:05');
    fireEvent.click(chip as HTMLElement);
    await waitFor(() => {
      expect(document.body.textContent).toContain('01:05 / 12:00');
    });
  });
});

describe('DefenseSection · highlight timeline', () => {
  it('lists highlights in call order and shows the pointed code range', async () => {
    mockFetch([
      { method: 'GET', path: `${DEFENSE_PATH}/bank`, status: 200, body: bankView() },
      { method: 'GET', path: DEFENSE_PATH, status: 200, body: roundDetail() },
    ]);
    renderSection();
    const timeline = await screen.findByRole('list', {
      name: 'What the interviewer pointed at (3)',
    });
    const entries = within(timeline).getAllByRole('button', { pressed: undefined });
    const pressable = entries.filter((b) => b.hasAttribute('aria-pressed'));
    expect(pressable.map((b) => b.textContent)).toEqual([
      expect.stringContaining('00:30'),
      expect.stringContaining('03:20'),
      expect.stringContaining('05:00'),
    ]);

    // Por defecto, el primero: service.ts con la línea 5 señalada.
    let pointed = [...document.querySelectorAll('[data-pointed]')].map((n) =>
      n.getAttribute('data-line'),
    );
    expect(pointed).toEqual(['5']);
    expect(screen.getByText(/src\/users\/service\.ts · lines 5 pointed/)).toBeTruthy();

    fireEvent.click(pressable[1] as HTMLElement);
    pointed = [...document.querySelectorAll('[data-pointed]')].map((n) =>
      n.getAttribute('data-line'),
    );
    expect(pointed).toEqual(['3']);
    expect(screen.getByText(/src\/users\/repo\.ts · lines 3 pointed/)).toBeTruthy();

    fireEvent.click(pressable[2] as HTMLElement);
    expect(screen.getByText(/outside the verified anchors/)).toBeTruthy();
  });
});
