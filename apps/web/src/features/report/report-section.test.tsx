// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { SessionResponse } from '@hiremind/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DefenseSection } from '@/features/defense/defense-section';
import { GradeSection } from '@/features/grading/grade-section';
import { SessionProvider } from '@/features/shell/session-context';
import { roundDetail } from '@/test/defense-fixtures';
import { codeGrade, GRADE_PATH } from '@/test/grading-fixtures';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import {
  adjustment,
  HOSTILE,
  INTERVIEW,
  ORG,
  REPORT_PATH,
  REVIEW_COMMENT_ID,
  reportView,
  UUID,
} from '@/test/report-fixtures';
import { EvidenceNavProvider } from './evidence-nav';
import { ReportSection } from './report-section';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

const session: SessionResponse = {
  user: { id: UUID(1), email: 'r@acme.test', name: 'Rita', locale: 'en' },
  organization: { id: ORG, name: 'Acme', slug: 'acme' },
  role: 'RECRUITER',
};
const DEFENSE_PATH = `/orgs/${ORG}/interviews/${INTERVIEW}/defense`;

function renderReport() {
  renderWithIntl(
    <SessionProvider value={session}>
      <ReportSection orgId={ORG} interviewId={INTERVIEW} />
    </SessionProvider>,
  );
}

/** Informe + calificación + defensa bajo el mismo bus de evidencia, como en el detalle. */
function renderDetail() {
  renderWithIntl(
    <SessionProvider value={session}>
      <EvidenceNavProvider>
        <ReportSection orgId={ORG} interviewId={INTERVIEW} />
        <GradeSection orgId={ORG} interviewId={INTERVIEW} />
        <DefenseSection interviewId={INTERVIEW} candidateName="Ada" />
      </EvidenceNavProvider>
    </SessionProvider>,
  );
}

beforeAll(() => {
  // jsdom no implementa scrollIntoView.
  Element.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ReportSection · rendering', () => {
  it('shows the weighted score, verdict band, per-part ledger and narrative', async () => {
    mockFetch([{ method: 'GET', path: REPORT_PATH, status: 200, body: reportView() }]);
    renderReport();
    expect(await screen.findByText('Final score 72.4 out of 100')).toBeTruthy();
    expect(screen.getByText('Hire', { selector: 'p' })).toBeTruthy();
    expect(screen.getByText('AI verdict')).toBeTruthy();
    expect(
      screen.getByRole('img', {
        name: /Verdict bands\. Score 72\.4; verdicts the AI could choose: Hire/,
      }),
    ).toBeTruthy();
    const ledger = screen.getByRole('table', { name: 'Score per part with job weights' });
    const review = within(ledger).getByRole('row', { name: /Review/ });
    expect(review.textContent).toContain('25%');
    expect(review.textContent).toContain('66.7');
    expect(review.textContent).toContain('+16.7');
    expect(screen.getByText('Ada delivered two of three stories with clean tests.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Strengths/ })).toBeTruthy();
    expect(screen.getByText('1 evidence link discarded', { exact: false })).toBeTruthy();
  });

  it('renders hostile AI text as inert text', async () => {
    mockFetch([{ method: 'GET', path: REPORT_PATH, status: 200, body: reportView() }]);
    renderReport();
    await screen.findByText('Final score 72.4 out of 100');
    expect(document.body.textContent).toContain(HOSTILE);
    expect(document.querySelector('section img')).toBeNull();
    expect(document.querySelector('section script')).toBeNull();
    expect((window as unknown as { __pwned?: unknown }).__pwned).toBeUndefined();
  });

  it('shows the needs-human-review state with its reasons and the renormalization flag', async () => {
    mockFetch([
      {
        method: 'GET',
        path: REPORT_PATH,
        status: 200,
        body: reportView({
          verdict: null,
          aiVerdict: null,
          needsHumanReview: true,
          reviewReasons: ['insufficient_evidence', 'missing_parts', 'partial_grade'],
          renormalized: true,
          missingParts: ['defense'],
        }),
      },
    ]);
    renderReport();
    expect(await screen.findByText('No verdict yet')).toBeTruthy();
    expect(screen.getByText('▲ Needs human review')).toBeTruthy();
    expect(
      screen.getByText('Too few verified evidence links for an automatic verdict.'),
    ).toBeTruthy();
    expect(screen.getByText('Partial grade')).toBeTruthy();
    expect(screen.getByText('Renormalized')).toBeTruthy();
    expect(screen.getByText(/No score for Defense: its weight was spread/)).toBeTruthy();
  });

  it('explains when there is no report yet', async () => {
    mockFetch([{ method: 'GET', path: REPORT_PATH, status: 404 }]);
    renderReport();
    expect(await screen.findByText('No report yet')).toBeTruthy();
  });
});

describe('ReportSection · evidence navigation', () => {
  function routes() {
    return mockFetch([
      { method: 'GET', path: REPORT_PATH, status: 200, body: reportView() },
      { method: 'GET', path: GRADE_PATH(ORG), status: 200, body: codeGrade() },
      { method: 'GET', path: `${DEFENSE_PATH}/bank`, status: 404 },
      { method: 'GET', path: DEFENSE_PATH, status: 200, body: roundDetail() },
    ]);
  }

  it('opens the tests tab and focuses the exact criterion', async () => {
    routes();
    renderDetail();
    await screen.findByRole('tab', { name: /^Tests/ });
    // Lleva primero a la pestaña de review para comprobar que el chip cambia de pestaña.
    fireEvent.click(screen.getByRole('tab', { name: /Code review/ }));
    fireEvent.click(await screen.findByRole('button', { name: /HU-2 · AC-1 · Get one order/ }));
    await waitFor(() => {
      expect(document.activeElement?.id).toBe('ev-test-HU-2-AC-1');
    });
    expect(screen.getByRole('tab', { name: /^Tests/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('opens the review tab and focuses the cited comment', async () => {
    routes();
    renderDetail();
    await screen.findByRole('tab', { name: /^Tests/ });
    fireEvent.click(await screen.findByRole('button', { name: /BOLA: no ownership check/ }));
    await waitFor(() => {
      expect(document.activeElement?.id).toContain(REVIEW_COMMENT_ID);
    });
    expect(screen.getByRole('tab', { name: /Code review/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('seeks the defense recording to the quote and focuses its transcript segment', async () => {
    routes();
    renderDetail();
    await screen.findByText(/Why straight to the repo/);
    fireEvent.click(
      await screen.findByRole('button', {
        name: /I skipped validation.*Go to this evidence in the defense/,
      }),
    );
    await waitFor(() => {
      expect(document.activeElement?.textContent).toContain('I skipped validation');
    });
    expect(document.activeElement?.closest('ol')?.getAttribute('aria-label')).toBe('Transcript');
    // El reproductor saltó al segundo citado (01:05 de 12:00).
    expect(
      screen.getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === '01:05 / 12:00'),
    ).toBeTruthy();
  });
});

describe('ReportSection · adjustments', () => {
  it('requires a reason, then saves with the report version and shows the history', async () => {
    const fetch = mockFetch([
      { method: 'GET', path: REPORT_PATH, status: 200, body: reportView() },
      {
        method: 'POST',
        path: `${REPORT_PATH}/adjustments`,
        status: 200,
        body: reportView({
          version: 4,
          adjustments: 1,
          parts: reportView().parts.map((p) =>
            p.key === 'review' ? { ...p, score: 75, adjusted: true } : p,
          ),
          score: 74.5,
        }),
      },
      {
        method: 'GET',
        path: `${REPORT_PATH}/adjustments`,
        status: 200,
        body: { items: [adjustment()] },
      },
    ]);
    renderReport();
    fireEvent.click(await screen.findByRole('button', { name: 'Adjust the Review score' }));
    const dialog = await screen.findByRole('dialog', { name: 'Adjust Review' });
    fireEvent.change(within(dialog).getByLabelText('New score (0–100)'), {
      target: { value: '75' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save adjustment' }));
    expect(
      await within(dialog).findByText('Write a reason of at least 10 characters.'),
    ).toBeTruthy();
    expect(callsTo(fetch, 'POST', `${REPORT_PATH}/adjustments`)).toBe(0);

    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), {
      target: { value: 'The review missed that the repository already filters by tenant.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save adjustment' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      version: 3,
      target: 'review',
      score: 75,
      reason: 'The review missed that the repository already filters by tenant.',
    });
    const history = await screen.findByRole('list', { name: 'Adjustments, most recent first' });
    expect(history.textContent).toContain('Rita Recruiter');
    expect(history.textContent).toContain('66.7');
    expect(history.textContent).toContain('75');
    expect(history.textContent).toContain('filters by tenant');
  });

  it('reloads and explains on 409, keeping the dialog open with the new version', async () => {
    const fetch = mockFetch([
      { method: 'GET', path: REPORT_PATH, status: 200, body: reportView() },
      { method: 'GET', path: REPORT_PATH, status: 200, body: reportView({ version: 5 }) },
      {
        method: 'POST',
        path: `${REPORT_PATH}/adjustments`,
        status: 409,
        body: { error: 'conflict', message: 'stale version' },
      },
    ]);
    renderReport();
    fireEvent.click(await screen.findByRole('button', { name: 'Adjust verdict' }));
    const dialog = await screen.findByRole('dialog', { name: 'Adjust the verdict' });
    fireEvent.click(within(dialog).getByRole('radio', { name: 'No hire' }));
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), {
      target: { value: 'Security gap is a blocker for this role.' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save adjustment' }));
    expect(await within(dialog).findByText(/We loaded the latest version \(v5\)/)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(callsTo(fetch, 'GET', REPORT_PATH)).toBe(2);
    const body = JSON.parse(
      String(fetch.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.body),
    ) as Record<string, unknown>;
    expect(body).toMatchObject({ version: 3, target: 'verdict', verdict: 'NO_HIRE' });
  });

  it('confirms before regenerating and explains the rate limit', async () => {
    const fetch = mockFetch([
      { method: 'GET', path: REPORT_PATH, status: 200, body: reportView() },
      {
        method: 'POST',
        path: `${REPORT_PATH}/regenerate`,
        status: 429,
        body: { error: 'rate_limited', message: 'slow down' },
      },
    ]);
    renderReport();
    fireEvent.click(await screen.findByRole('button', { name: 'Regenerate narrative' }));
    expect(callsTo(fetch, 'POST', `${REPORT_PATH}/regenerate`)).toBe(0);
    const dialog = await screen.findByRole('dialog', { name: 'Regenerate the narrative?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Regenerate' }));
    expect(await screen.findByText(/Too many regenerations for your company/)).toBeTruthy();
  });
});

describe('PdfButton', () => {
  function stubPdf(response: () => Response) {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        calls.push(input);
        if (input === `/api/v1${REPORT_PATH}`) {
          return new Response(JSON.stringify(reportView()), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (input === `/api/v1${REPORT_PATH}/pdf`) return response();
        throw new Error(`Unexpected ${input}`);
      }),
    );
    return calls;
  }

  it('downloads the server PDF through a temporary blob link', async () => {
    const calls = stubPdf(
      () =>
        new Response('%PDF-1.7', {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        }),
    );
    const createObjectURL = vi.fn(() => 'blob:report');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    renderReport();
    fireEvent.click(await screen.findByRole('button', { name: 'Compact PDF' }));
    await waitFor(() => {
      expect(document.getElementById('report-pdf-status')?.textContent).toBe('PDF downloaded');
    });
    expect(calls).toContain(`/api/v1${REPORT_PATH}/pdf`);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
  });

  it('explains when the PDF is not available yet', async () => {
    stubPdf(
      () =>
        new Response(JSON.stringify({ error: 'conflict', message: 'not ready' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    renderReport();
    fireEvent.click(await screen.findByRole('button', { name: 'Compact PDF' }));
    expect(await screen.findByText('The PDF is available once the report is ready.')).toBeTruthy();
  });
});
