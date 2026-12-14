// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { JobRepoView } from '@hiremind/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JOB, ORG } from '@/test/challenge-fixtures';
import { SHA } from '@/test/github-fixtures';
import { mockFetch, renderWithIntl } from '@/test/render';
import { ReadmeExample, VacancyRepo } from './vacancy-repo';

const PATH = `/orgs/${ORG}/jobs/${JOB}/challenge/repository`;

const synced: JobRepoView = {
  status: 'SYNCED',
  fullName: 'acme/vacancy-backend-1234abcd',
  errorCode: null,
  lastSyncedAt: '2026-12-10T10:00:00.000Z',
  lastSyncedSha: SHA,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('VacancyRepo', () => {
  it('links the repository from the validated owner/name and shows status and last sync', () => {
    mockFetch([]);
    renderWithIntl(<VacancyRepo orgId={ORG} jobId={JOB} repo={synced} />);
    const link = screen.getByRole<HTMLAnchorElement>('link', {
      name: 'acme/vacancy-backend-1234abcd',
    });
    expect(link.href).toBe('https://github.com/acme/vacancy-backend-1234abcd');
    expect(link.rel).toContain('noopener');
    expect(screen.getByText('Ready')).toBeTruthy();
    expect(screen.getByText(/Last sync/)).toBeTruthy();
  });

  it('never builds a link from an invalid stored name', () => {
    mockFetch([]);
    renderWithIntl(
      <VacancyRepo
        orgId={ORG}
        jobId={JOB}
        repo={{ ...synced, fullName: 'https://evil.example/x' }}
      />,
    );
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows a controlled error and retries without blocking anything else', async () => {
    const fetch = mockFetch([{ method: 'POST', path: `${PATH}/retry`, status: 200, body: synced }]);
    renderWithIntl(
      <VacancyRepo
        orgId={ORG}
        jobId={JOB}
        repo={{
          ...synced,
          status: 'FAILED',
          errorCode: 'github_denied',
          lastSyncedAt: null,
          lastSyncedSha: null,
        }}
      />,
    );
    expect(screen.getByText(/isn’t allowed to create or write/)).toBeTruthy();
    expect(screen.getByText(/doesn’t block publishing/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Ready')).toBeTruthy();
    expect(fetch.mock.calls.some(([url]) => url === `/api/v1${PATH}/retry`)).toBe(true);
  });

  it('renders the README and files as plain text, never as HTML', async () => {
    mockFetch([
      {
        method: 'GET',
        path: `${PATH}/files`,
        status: 200,
        body: {
          files: [
            { path: 'CHALLENGE.md', size: 20 },
            { path: 'src/server.js', size: 9 },
          ],
          truncated: false,
          readme: '# Title <img src=x onerror=alert(1)>',
        },
      },
      {
        method: 'GET',
        path: `${PATH}/file?path=src%2Fserver.js`,
        status: 200,
        body: { path: 'src/server.js', content: 'console.log(1)', truncated: false },
      },
    ]);
    const { container } = renderWithIntl(<VacancyRepo orgId={ORG} jobId={JOB} repo={synced} />);
    fireEvent.click(screen.getByText('View the repository contents'));
    // El README se pinta con formato (título), pero el marcado peligroso sigue siendo texto.
    expect(await screen.findByText('Title <img src=x onerror=alert(1)>')).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    const fileButton = screen.getByRole('button', { name: 'src/server.js' });
    fireEvent.click(fileButton);
    // El editor colorea por tokens: se comprueba el texto completo del visor.
    await waitFor(() => {
      expect(container.textContent).toContain('console.log(1)');
    });
    expect(fileButton.getAttribute('aria-current')).toBe('true');
  });
});

describe('ReadmeExample', () => {
  it('labels the README sample as an example with the real structure', () => {
    renderWithIntl(<ReadmeExample />);
    expect(screen.getByText('EXAMPLE')).toBeTruthy();
    expect(screen.getByText(/How to run it/)).toBeTruthy();
    expect(screen.getByText(/How to deliver/)).toBeTruthy();
    expect(screen.getByText(/User stories/)).toBeTruthy();
  });
});
