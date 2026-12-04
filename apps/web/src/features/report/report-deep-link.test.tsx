// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react';
import type { SessionResponse } from '@hiremind/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/features/shell/session-context';
import type { EvidenceTarget } from '@/lib/report/report';
import { mockFetch, renderWithIntl } from '@/test/render';
import { INTERVIEW, ORG, REPORT_PATH, reportView, UUID } from '@/test/report-fixtures';
import { EvidenceNavProvider, useEvidenceRequest } from './evidence-nav';
import { ReportSection } from './report-section';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

const session: SessionResponse = {
  user: { id: UUID(1), email: 'r@acme.test', name: 'Rita', locale: 'en' },
  organization: { id: ORG, name: 'Acme', slug: 'acme' },
  role: 'RECRUITER',
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

/** Sección falsa que anota a qué evidencia de la calificación la mandó el informe. */
function GradeProbe({ onTarget }: { onTarget: (target: EvidenceTarget) => void }) {
  useEvidenceRequest('grade', true, (target) => {
    onTarget(target);
  });
  return null;
}

function renderWith(search: string) {
  window.history.replaceState(null, '', `/app/interviews/${INTERVIEW}${search}#report`);
  mockFetch([{ method: 'GET', path: REPORT_PATH, status: 200, body: reportView() }]);
  const onTarget = vi.fn();
  renderWithIntl(
    <SessionProvider value={session}>
      <EvidenceNavProvider>
        <ReportSection orgId={ORG} interviewId={INTERVIEW} />
        <GradeProbe onTarget={onTarget} />
      </EvidenceNavProvider>
    </SessionProvider>,
  );
  return onTarget;
}

describe('ReportSection deep link from the comparison (?ev=)', () => {
  it('jumps once to the evidence the comparison chip pointed at', async () => {
    const onTarget = renderWith('?ev=s.0.1');
    await screen.findByText('Explains trade-offs clearly');
    await waitFor(() => {
      expect(onTarget).toHaveBeenCalledTimes(1);
    });
    expect(onTarget.mock.calls[0]?.[0]).toMatchObject({
      section: 'grade',
      ref: { kind: 'test_criterion', storyKey: 'HU-1', criterionKey: 'AC-1' },
    });
  });

  it('ignores malformed or stale pointers', async () => {
    const onTarget = renderWith('?ev=s.9.0');
    await screen.findByText('Explains trade-offs clearly');
    cleanup();
    const other = renderWith('?ev=javascript:alert(1)');
    await screen.findByText('Explains trade-offs clearly');
    expect(onTarget).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
  });
});
