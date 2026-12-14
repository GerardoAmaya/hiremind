import { describe, expect, it } from 'vitest';
import { assertRepoName } from '../github/github.gateway.js';
import { isInternalRepoName } from '../org-repo/github-connection.service.js';
import { vacancyRepoName } from './job-repo-name.js';

const JOB_ID = '0192f3c4-7a1b-7c3d-8e5f-0123456789ab';

describe('vacancyRepoName', () => {
  it('is deterministic, safe and carries the id suffix', () => {
    const name = vacancyRepoName('Ingeniero/a Backend Sénior', JOB_ID);
    expect(name).toBe('vacancy-ingeniero-a-backend-senior-456789ab');
    expect(vacancyRepoName('Ingeniero/a Backend Sénior', JOB_ID)).toBe(name);
    expect(() => {
      assertRepoName(name);
    }).not.toThrow();
  });

  it('never collides for the same title with different jobs and survives hostile titles', () => {
    const other = '0192f3c4-7a1b-7c3d-8e5f-0123456789ac';
    expect(vacancyRepoName('Dev', JOB_ID)).not.toBe(vacancyRepoName('Dev', other));
    for (const title of ['', '../../etc/passwd', 'x'.repeat(500), '日本語', '  --  ']) {
      const name = vacancyRepoName(title, JOB_ID);
      expect(name).toMatch(/^vacancy-([a-z0-9-]+-)?[0-9a-f]{8}$/);
      expect(name.length).toBeLessThanOrEqual(100);
    }
  });
});

describe('isInternalRepoName', () => {
  it('flags the internal repositories of HireMind’s challenge organization', () => {
    for (const name of [
      'template-api',
      'template-qa',
      'ch-backend-1234567890',
      'vacancy-dev-1234abcd',
      'runner',
    ]) {
      expect(isInternalRepoName(name)).toBe(true);
    }
    expect(isInternalRepoName('hm-runner', 'hiremind-challenges/hm-runner')).toBe(true);
    expect(isInternalRepoName('orders-api')).toBe(false);
    expect(isInternalRepoName('chat-service')).toBe(false);
  });
});
