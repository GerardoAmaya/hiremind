import { computeBudgetStatus } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../common/api-error.js';
import { tenantStorage } from '../db/tenant-context.js';
import {
  budgetAlertsDue,
  effectiveQuotas,
  isDemoSafeEmail,
  orgOpenForCandidates,
  startOfUtcDay,
  startOfUtcMonth,
  utcMonthKey,
} from './org-policy.service.js';
import { PlatformAdminGuard } from './platform-admin.guard.js';
import type { PlatformDbService } from './platform-db.service.js';

const env = { ORG_INTERVIEWS_PER_DAY: 25, ORG_AI_MONTHLY_BUDGET_USD: 2 };

describe('quota math', () => {
  it('uses the org quota or falls back to the platform default', () => {
    expect(effectiveQuotas({ interviewsPerDayLimit: null, aiMonthlyBudgetUsd: null }, env)).toEqual(
      {
        interviewsPerDay: 25,
        monthlyAiBudgetUsd: 2,
      },
    );
    expect(
      effectiveQuotas(
        // Prisma.Decimal se convierte con Number(); un objeto con toString basta para la prueba.
        { interviewsPerDayLimit: 0, aiMonthlyBudgetUsd: { toString: () => '7.5' } as never },
        env,
      ),
    ).toEqual({ interviewsPerDay: 0, monthlyAiBudgetUsd: 7.5 });
  });

  it('alerts at most once per level and month', () => {
    const month = '2026-12';
    const warning = computeBudgetStatus(1.7, 2);
    const exceeded = computeBudgetStatus(2, 2);
    const none = { warnedMonth: null, exceededMonth: null };
    expect(budgetAlertsDue(computeBudgetStatus(1.5, 2), month, none)).toEqual({
      warning: false,
      exceeded: false,
    });
    expect(budgetAlertsDue(warning, month, none)).toEqual({ warning: true, exceeded: false });
    expect(budgetAlertsDue(warning, month, { warnedMonth: month, exceededMonth: null })).toEqual({
      warning: false,
      exceeded: false,
    });
    // Saltar directo al 100 % avisa los dos niveles una sola vez.
    expect(budgetAlertsDue(exceeded, month, none)).toEqual({ warning: true, exceeded: true });
    expect(budgetAlertsDue(exceeded, month, { warnedMonth: month, exceededMonth: month })).toEqual({
      warning: false,
      exceeded: false,
    });
    // Mes nuevo: vuelve a avisar.
    expect(
      budgetAlertsDue(warning, '2027-01', { warnedMonth: month, exceededMonth: month }).warning,
    ).toBe(true);
  });

  it('computes UTC day and month boundaries', () => {
    const now = new Date('2026-12-31T23:59:59.999-05:00');
    expect(startOfUtcDay(now).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(startOfUtcMonth(now).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(utcMonthKey(new Date('2026-12-04T10:00:00Z'))).toBe('2026-12');
  });

  it('closes candidate links of suspended orgs and expired demos only', () => {
    const now = new Date('2026-12-04T10:00:00Z');
    const base = { suspendedAt: null, isDemo: false, demoExpiresAt: null };
    expect(orgOpenForCandidates(base, now)).toBe(true);
    expect(orgOpenForCandidates({ ...base, suspendedAt: now }, now)).toBe(false);
    expect(
      orgOpenForCandidates(
        { ...base, isDemo: true, demoExpiresAt: new Date(now.getTime() + 1000) },
        now,
      ),
    ).toBe(true);
    expect(orgOpenForCandidates({ ...base, isDemo: true, demoExpiresAt: now }, now)).toBe(false);
    expect(orgOpenForCandidates(null, now)).toBe(false);
  });

  it('only accepts reserved example domains for demo candidates', () => {
    expect(isDemoSafeEmail('a@example.com')).toBe(true);
    expect(isDemoSafeEmail('A@Example.ORG')).toBe(true);
    expect(isDemoSafeEmail('a@gmail.com')).toBe(false);
    expect(isDemoSafeEmail('a@example.com.evil.io')).toBe(false);
  });
});

describe('PlatformAdminGuard', () => {
  function guardWith(enabled: boolean, flag: boolean | null) {
    const lookups: string[] = [];
    const platform = {
      enabled,
      client: {
        user: {
          findUnique: ({ where }: { where: { id: string } }) => {
            lookups.push(where.id);
            return Promise.resolve(flag === null ? null : { isPlatformAdmin: flag });
          },
        },
      },
    } as unknown as PlatformDbService;
    return { guard: new PlatformAdminGuard(platform), lookups };
  }

  const asUser = <T>(userId: string | undefined, fn: () => Promise<T>) =>
    tenantStorage.run({ orgId: '00000000-0000-7000-8000-000000000001', userId }, fn);

  async function status(promise: Promise<boolean>): Promise<number | 'ok'> {
    try {
      await promise;
      return 'ok';
    } catch (error) {
      if (error instanceof ApiError) return error.getStatus();
      throw error;
    }
  }

  it('lets a platform admin through after re-reading the flag from the DB', async () => {
    const { guard, lookups } = guardWith(true, true);
    expect(await asUser('u-1', () => status(guard.canActivate()))).toBe('ok');
    expect(lookups).toEqual(['u-1']);
  });

  it('answers 404 to non-admins, unknown users, no session and a disabled panel', async () => {
    expect(await asUser('u-2', () => status(guardWith(true, false).guard.canActivate()))).toBe(404);
    expect(await asUser('u-3', () => status(guardWith(true, null).guard.canActivate()))).toBe(404);
    expect(await asUser(undefined, () => status(guardWith(true, true).guard.canActivate()))).toBe(
      404,
    );
    const disabled = guardWith(false, true);
    expect(await asUser('u-1', () => status(disabled.guard.canActivate()))).toBe(404);
    expect(disabled.lookups).toEqual([]);
  });
});
