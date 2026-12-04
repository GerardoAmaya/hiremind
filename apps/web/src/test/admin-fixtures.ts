import type {
  PlatformOrgDetail,
  PlatformOrgList,
  PlatformOrgListItem,
  PlatformUserDetail,
  PlatformUserList,
  PlatformUserListItem,
  SessionResponse,
} from '@hiremind/shared';

/** UUID determinista para fixtures del panel. */
export const AID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export function adminSession(isPlatformAdmin: boolean): SessionResponse {
  return {
    user: { id: AID(1), email: 'ops@hiremind.test', name: 'Ops', locale: 'en', isPlatformAdmin },
    organization: { id: AID(2), name: 'HireMind', slug: 'hiremind' },
    role: 'OWNER',
  };
}

const usage = {
  calls: 12,
  failedCalls: 1,
  inputTokens: 12000,
  outputTokens: 3400,
  costUsd: 0.42,
  latencyP50Ms: 820,
  latencyP95Ms: 2100,
};

export function orgItem(n: number, patch: Partial<PlatformOrgListItem> = {}): PlatformOrgListItem {
  return {
    id: AID(100 + n),
    name: `Company ${n}`,
    slug: `company-${n}`,
    status: 'ACTIVE',
    suspendedAt: null,
    isDemo: false,
    demoExpiresAt: null,
    createdAt: '2026-11-01T10:00:00.000Z',
    members: 3,
    jobs: 2,
    interviews: 9,
    interviewsToday: 1,
    aiThisMonth: usage,
    budget: { capUsd: 2, spentUsd: 0.42, ratio: 0.21, state: 'OK' },
    quotas: {
      configured: { interviewsPerDay: null, monthlyAiBudgetUsd: null },
      effective: { interviewsPerDay: 25, monthlyAiBudgetUsd: 2 },
    },
    ...patch,
  };
}

export function orgList(
  total: number,
  page = 1,
  items = [orgItem(1), orgItem(2)],
): PlatformOrgList {
  return { items, page, pageSize: 20, total };
}

export function orgDetail(patch: Partial<PlatformOrgListItem> = {}): PlatformOrgDetail {
  return {
    organization: orgItem(1, patch),
    aiByModel: [{ ...usage, provider: 'anthropic', model: 'claude-haiku' }],
    aiByTask: [{ task: 'code_review', calls: 4, costUsd: 0.3 }],
    voiceThisMonth: { sessions: 2, minutes: 21.5, latencyP50Ms: 640, latencyP95Ms: 990 },
    interviewsByStatus: { INVITED: 2 },
    platformAudit: [],
    recentActivity: [],
    pendingInvitations: [],
  };
}

export function userItem(
  n: number,
  patch: Partial<PlatformUserListItem> = {},
): PlatformUserListItem {
  return {
    id: AID(500 + n),
    name: `Person ${n}`,
    email: `person-${n}@example.test`,
    createdAt: '2026-10-01T10:00:00.000Z',
    lastActiveAt: '2026-12-03T08:00:00.000Z',
    activeSessions: 1,
    authMethods: { password: true, providers: [] },
    memberships: [
      {
        organization: { id: AID(100 + n), name: `Company ${n}`, isDemo: false, status: 'ACTIVE' },
        role: 'OWNER',
        createdAt: '2026-10-01T10:00:00.000Z',
      },
    ],
    isPlatformAdmin: false,
    status: 'ACTIVE',
    suspendedAt: null,
    ...patch,
  };
}

export function userList(
  total: number,
  page = 1,
  items = [userItem(1), userItem(2)],
): PlatformUserList {
  return {
    items,
    page,
    pageSize: 20,
    total,
    counts: { total: 42, active: 40, suspended: 2, platformAdmins: 1 },
  };
}

export function userDetail(
  patch: Partial<PlatformUserListItem> = {},
  suspendedReason: string | null = null,
): PlatformUserDetail {
  return { user: { ...userItem(1, patch), suspendedReason }, platformAudit: [] };
}
