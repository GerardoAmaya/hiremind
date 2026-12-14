import type {
  GithubConnection,
  GithubConnectionResponse,
  GithubRepoListItem,
  GithubTemplate,
  GithubTemplateListResponse,
  RepoValidationIssue,
  RepoValidationResult,
} from '@hiremind/shared';
import { UUID } from './challenge-fixtures';

export const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';

export function validationOk(): RepoValidationResult {
  return {
    ok: true,
    commitSha: SHA,
    config: {
      version: 1,
      runtime: 'node22',
      install: 'npm ci',
      start: 'npm start',
      port: 3000,
      health: '/health',
    },
    files: 120,
    bytes: 340_000,
    checkedAt: '2026-12-03T10:00:00.000Z',
  };
}

export function validationFail(
  issues: RepoValidationIssue[] = [{ code: 'missing_config' }],
): RepoValidationResult {
  return { ok: false, commitSha: SHA, issues, checkedAt: '2026-12-03T10:00:00.000Z' };
}

export function connection(overrides: Partial<GithubConnection> = {}): GithubConnection {
  return {
    id: UUID(900),
    accountLogin: 'acme',
    accountType: 'Organization',
    status: 'ACTIVE',
    candidateRepoHome: 'HIREMIND',
    repo: { id: 11, fullName: 'acme/orders-api', defaultBranch: 'main' },
    lastValidation: validationOk(),
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-03T10:00:00.000Z',
    ...overrides,
  };
}

export function connectionResponse(
  overrides: Partial<GithubConnection> = {},
): GithubConnectionResponse {
  return { enabled: true, connection: connection(overrides) };
}

export function template(overrides: Partial<GithubTemplate> = {}): GithubTemplate {
  return {
    id: UUID(901),
    repo: { id: 11, fullName: 'acme/orders-api', defaultBranch: 'main' },
    lastValidation: validationOk(),
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-03T10:00:00.000Z',
    ...overrides,
  };
}

export function templateList(
  validation: RepoValidationResult | null = validationOk(),
  items?: GithubTemplate[],
): GithubTemplateListResponse {
  return { items: items ?? [template({ lastValidation: validation })], max: 10 };
}

export const REPOS: GithubRepoListItem[] = [
  { id: 11, fullName: 'acme/orders-api', private: true, defaultBranch: 'main', selected: true },
  { id: 12, fullName: 'acme/billing', private: false, defaultBranch: 'develop', selected: false },
  { id: 13, fullName: 'acme/catalog-svc', private: true, defaultBranch: 'main', selected: false },
];
