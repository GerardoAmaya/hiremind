// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  sharedReportViewSchema,
  type ReportShare,
  type SessionResponse,
  type SharedReportView,
} from '@hiremind/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/features/shell/session-context';
import { toReportDocument } from '@/lib/report/document';
import { callsTo, mockFetch, renderWithIntl } from '@/test/render';
import { HOSTILE, INTERVIEW, ORG, REPORT_PATH, reportView, UUID } from '@/test/report-fixtures';
import { PrintButton } from './print-button';
import { ReportDocument } from './report-document';
import { ReportSection } from './report-section';
import { ShareDialog } from './share-dialog';
import { SharedReportPage } from './shared-report-page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

const TOKEN = 'A'.repeat(40) + '_-9';
const SHARES_PATH = `${REPORT_PATH}/shares`;
const VIEW_PATH = '/public/report-shares/view';

const sharedView = (extra: Partial<SharedReportView> = {}): SharedReportView =>
  sharedReportViewSchema.parse({
    ...toReportDocument(reportView(), 'Acme Labs'),
    expiresAt: '2026-12-10T12:00:00.000Z',
    ...extra,
  });

const share = (extra: Partial<ReportShare> = {}): ReportShare => ({
  id: UUID(800),
  status: 'active',
  createdAt: '2026-12-03T12:00:00.000Z',
  expiresAt: '2026-12-10T12:00:00.000Z',
  revokedAt: null,
  lastViewedAt: null,
  viewCount: 0,
  includeDecision: false,
  ...extra,
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('toReportDocument', () => {
  it('keeps only what a read-only reader may see', () => {
    const doc = toReportDocument(reportView(), 'Acme');
    expect(Object.keys(doc).sort()).toEqual(
      [
        'candidate',
        'evaluationMode',
        'generatedAt',
        'job',
        'language',
        'missingParts',
        'narrative',
        'needsHumanReview',
        'organizationName',
        'parts',
        'renormalized',
        'score',
        'template',
        'verdict',
      ].sort(),
    );
    expect(doc.candidate).toEqual({ name: 'Ada Lovelace' });
    expect(JSON.stringify(doc)).not.toMatch(/claude-test|verdict@1|anthropic/);
  });
});

describe('ReportDocument', () => {
  it('renders header, score, verdict and every part the report carries', () => {
    renderWithIntl(<ReportDocument report={sharedView()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Ada Lovelace' })).toBeTruthy();
    expect(screen.getByText('Acme Labs')).toBeTruthy();
    expect(screen.getByText('Weighted score: 72.4 out of 100')).toBeTruthy();
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row');
    // Cabecera + 4 partes.
    expect(rows).toHaveLength(5);
    expect(within(table).getByRole('rowheader', { name: /Defense/ })).toBeTruthy();
    // El área desplazable de la tabla se alcanza con el teclado.
    expect(screen.getByRole('region', { name: 'Breakdown by stage' }).tabIndex).toBe(0);
  });

  it('iterates parts generically (only what is stored) and flags missing ones', () => {
    const base = sharedView();
    const parts = base.parts
      .slice(0, 2)
      .map((p, i) => (i === 1 ? { ...p, status: 'missing' as const, score: null } : p));
    renderWithIntl(
      <ReportDocument report={{ ...base, parts, renormalized: true, missingParts: ['tests'] }} />,
    );
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(3);
    expect(screen.getByText('Missing')).toBeTruthy();
    expect(screen.getByText(/Tests missing: the total was computed/)).toBeTruthy();
  });

  it('renders TECHNICAL_INTERVIEW reports: behavioral + technical parts and technical quotes', () => {
    const base = reportView();
    const behavioral = base.parts[0];
    if (!behavioral) throw new Error('fixture');
    const ti = reportView({
      evaluationMode: 'TECHNICAL_INTERVIEW',
      // Guardadas en otro orden: el documento las ordena según el modo.
      parts: [
        { ...behavioral, key: 'technical', weight: 60, effectiveWeight: 60, score: 88 },
        { ...behavioral, weight: 40, effectiveWeight: 40 },
      ],
      narrative: {
        justification: 'Strong technical interview.',
        strengths: [
          {
            title: 'Reasons about indexes',
            detail: 'Explained the trade-off clearly.',
            evidence: [
              {
                ref: { kind: 'technical_quote', segmentIndex: 2, quote: 'I would add an index' },
                label: 'Technical · 00:42',
                excerpt: 'I would add an index',
                startMs: 42_000,
              },
            ],
          },
        ],
        concerns: [],
      },
    });
    renderWithIntl(<ReportDocument report={toReportDocument(ti, 'Acme')} />);
    expect(screen.getByText('Technical interview', { selector: 'header span' })).toBeTruthy();
    const rows = within(screen.getByRole('table')).getAllByRole('rowheader');
    expect(rows.map((r) => r.textContent)).toEqual(['Behavioral', 'Technical interview']);
    expect(screen.getByText(/I would add an index/)).toBeTruthy();
  });

  it('keeps hostile AI text inert (plain text, no markup executed)', () => {
    const { container } = renderWithIntl(<ReportDocument report={sharedView()} />);
    expect(container.querySelector('img, script')).toBeNull();
    // El texto hostil se ve tal cual, como texto.
    expect(container.textContent).toContain(HOSTILE);
    expect(screen.getAllByText(new RegExp('Missing ownership check')).length).toBeGreaterThan(0);
    expect((window as unknown as { __pwned?: unknown }).__pwned).toBeUndefined();
    // Las citas no son botones fuera del detalle (no hay a dónde navegar).
    expect(container.querySelector('button')).toBeNull();
  });

  it('shows the human-review flag and the custom footnote', () => {
    renderWithIntl(
      <ReportDocument report={sharedView({ needsHumanReview: true })} footnote="Valid until X" />,
    );
    expect(screen.getByText(/Needs human review/)).toBeTruthy();
    expect(screen.getByText('Valid until X')).toBeTruthy();
  });
});

describe('PrintButton', () => {
  it('opens the browser print dialog', () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    renderWithIntl(<PrintButton />);
    fireEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    expect(print).toHaveBeenCalledOnce();
  });
});

describe('SharedReportPage', () => {
  it('posts the token in the body and renders the read-only report', async () => {
    const fetch = mockFetch([{ method: 'POST', path: VIEW_PATH, status: 200, body: sharedView() }]);
    renderWithIntl(<SharedReportPage token={TOKEN} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Ada Lovelace' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Download PDF/ })).toBeTruthy();
    expect(screen.getByText(/This link expires/)).toBeTruthy();
    const [, init] = fetch.mock.calls[0] ?? [];
    expect(JSON.parse(String(init?.body))).toEqual({ token: TOKEN });
    expect(document.body.textContent).not.toMatch(/@/);
  });

  it('shows the hiring decision label and date, never a reason', async () => {
    const body = {
      ...sharedView({ decision: 'HIRED', decidedAt: '2026-12-02T15:00:00.000Z' }),
      // Aunque la API se equivocara y lo mandara, la página no pinta nada fuera del contrato.
      decisionReason: 'motivo-interno-secreto',
    };
    mockFetch([{ method: 'POST', path: VIEW_PATH, status: 200, body }]);
    renderWithIntl(<SharedReportPage token={TOKEN} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Ada Lovelace' })).toBeTruthy();
    expect(screen.getByText('Hired')).toBeTruthy();
    expect(screen.getByText(/^on /)).toBeTruthy();
    expect(document.body.textContent).not.toContain('motivo-interno-secreto');
  });

  it('shows no decision line while the decision is pending or the link does not include it', async () => {
    mockFetch([{ method: 'POST', path: VIEW_PATH, status: 200, body: sharedView() }]);
    renderWithIntl(<SharedReportPage token={TOKEN} />, 'es');
    expect(await screen.findByRole('heading', { level: 1, name: 'Ada Lovelace' })).toBeTruthy();
    expect(screen.queryByText('Sin decisión')).toBeNull();
    expect(screen.queryByText('Decisión')).toBeNull();
    expect(screen.queryByText(/^el /)).toBeNull();
  });

  it.each([404, 400, 500])('shows the same generic page on %i', async (status) => {
    mockFetch([
      {
        method: 'POST',
        path: VIEW_PATH,
        status,
        body: { error: 'x', message: 'Link not available' },
      },
    ]);
    renderWithIntl(<SharedReportPage token={TOKEN} />);
    expect(await screen.findByRole('heading', { name: 'Link not available' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('tells apart only the rate limit (retrying later helps)', async () => {
    mockFetch([{ method: 'POST', path: VIEW_PATH, status: 429, body: { error: 'rate_limited' } }]);
    renderWithIntl(<SharedReportPage token={TOKEN} />);
    expect(await screen.findByRole('heading', { name: 'Too many visits in a row' })).toBeTruthy();
  });

  it('renders in Spanish too', async () => {
    mockFetch([{ method: 'POST', path: VIEW_PATH, status: 404, body: { error: 'not_found' } }]);
    renderWithIntl(<SharedReportPage token={TOKEN} />, 'es');
    expect(await screen.findByRole('heading', { name: 'Enlace no disponible' })).toBeTruthy();
  });
});

describe('ShareDialog', () => {
  const renderDialog = () => {
    const onClose = vi.fn();
    renderWithIntl(<ShareDialog open onClose={onClose} orgId={ORG} interviewId={INTERVIEW} />);
    return onClose;
  };

  it('creates a link with the chosen expiry and shows it once to copy', async () => {
    const fetch = mockFetch([
      { method: 'GET', path: SHARES_PATH, status: 200, body: { items: [] } },
      {
        method: 'POST',
        path: SHARES_PATH,
        status: 201,
        body: { ...share({ expiresAt: '2026-12-04T12:00:00.000Z' }), token: TOKEN },
      },
    ]);
    renderDialog();
    expect(await screen.findByText('No active links.')).toBeTruthy();
    // 7 días por defecto; se elige 1.
    expect((screen.getByRole('radio', { name: '7 days' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: '1 day' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    expect(await screen.findByText(`${window.location.origin}/r/${TOKEN}`)).toBeTruthy();
    expect(screen.getByText(/Shown only this once/)).toBeTruthy();
    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ expiresInDays: 1 });
    // La lista suma el nuevo enlace sin el token.
    expect(screen.getByText(/No views/)).toBeTruthy();
  });

  it('does not include the hiring decision unless the recruiter opts in', async () => {
    const fetch = mockFetch([
      { method: 'GET', path: SHARES_PATH, status: 200, body: { items: [] } },
      {
        method: 'POST',
        path: SHARES_PATH,
        status: 201,
        body: { ...share({ includeDecision: true }), token: TOKEN },
      },
    ]);
    renderDialog();
    await screen.findByText('No active links.');
    const box = screen.getByRole('checkbox', { name: /Show the hiring decision/ });
    expect((box as HTMLInputElement).checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    expect(await screen.findByText(`${window.location.origin}/r/${TOKEN}`)).toBeTruthy();
    const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      expiresInDays: 7,
      includeDecision: true,
    });
    expect(screen.getByText('With decision')).toBeTruthy();
  });

  it('revokes after an inline confirmation and reloads the list', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        path: SHARES_PATH,
        status: 200,
        body: { items: [share({ viewCount: 2, lastViewedAt: '2026-12-03T13:00:00.000Z' })] },
      },
      {
        method: 'GET',
        path: SHARES_PATH,
        status: 200,
        body: { items: [share({ status: 'revoked', revokedAt: '2026-12-03T14:00:00.000Z' })] },
      },
      { method: 'DELETE', path: `${SHARES_PATH}/${UUID(800)}`, status: 204 },
    ]);
    renderDialog();
    expect(await screen.findByText(/2 views/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    const group = screen.getByRole('group', { name: 'Confirm revocation' });
    fireEvent.click(within(group).getByRole('button', { name: 'Yes, revoke' }));
    expect(await screen.findByText('No active links.')).toBeTruthy();
    expect(callsTo(fetch, 'DELETE', `${SHARES_PATH}/${UUID(800)}`)).toBe(1);
    expect(screen.getByText('Previous links (1)')).toBeTruthy();
  });

  it('explains a conflict and a rate limit on create', async () => {
    mockFetch([
      { method: 'GET', path: SHARES_PATH, status: 200, body: { items: [] } },
      { method: 'POST', path: SHARES_PATH, status: 409, body: { error: 'conflict' } },
      { method: 'POST', path: SHARES_PATH, status: 429, body: { error: 'rate_limited' } },
    ]);
    renderDialog();
    await screen.findByText('No active links.');
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    expect(await screen.findByText(/can't be shared right now/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    expect(await screen.findByText(/too many links/)).toBeTruthy();
  });

  it('closes with Escape', async () => {
    mockFetch([{ method: 'GET', path: SHARES_PATH, status: 200, body: { items: [] } }]);
    const onClose = renderDialog();
    await screen.findByText('No active links.');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('ReportSection · share and print entry points', () => {
  const session: SessionResponse = {
    user: { id: UUID(1), email: 'r@acme.test', name: 'Rita', locale: 'en' },
    organization: { id: ORG, name: 'Acme', slug: 'acme' },
    role: 'RECRUITER',
  };

  it('offers Share and Download PDF once the report is ready', async () => {
    mockFetch([
      { method: 'GET', path: REPORT_PATH, status: 200, body: reportView() },
      { method: 'GET', path: SHARES_PATH, status: 200, body: { items: [] } },
    ]);
    renderWithIntl(
      <SessionProvider value={session}>
        <ReportSection orgId={ORG} interviewId={INTERVIEW} />
      </SessionProvider>,
    );
    const link = await screen.findByRole('link', { name: 'Download PDF' });
    expect(link.getAttribute('href')).toBe(`/app/interviews/${INTERVIEW}/report/print?auto=1`);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(await screen.findByRole('dialog', { name: 'Share the report' })).toBeTruthy();
  });

  it('hides them while the report is not ready', async () => {
    mockFetch([
      {
        method: 'GET',
        path: REPORT_PATH,
        status: 200,
        body: reportView({ status: 'FAILED', narrative: null }),
      },
    ]);
    renderWithIntl(
      <SessionProvider value={session}>
        <ReportSection orgId={ORG} interviewId={INTERVIEW} />
      </SessionProvider>,
    );
    await screen.findByRole('button', { name: 'Compact PDF' });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
    });
    expect(screen.queryByRole('link', { name: 'Download PDF' })).toBeNull();
  });
});
