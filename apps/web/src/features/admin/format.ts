'use client';

import { useFormatter, useTranslations } from 'next-intl';
import type { BudgetState, OrgStatus } from '@hiremind/shared';
import type { StatusChipTone } from '@hiremind/ui';

/** Números del panel: dinero (USD), enteros, tokens compactos, latencias y porcentajes. */
export function useAdminFormat() {
  const format = useFormatter();
  const t = useTranslations('admin');
  return {
    usd: (value: number) =>
      format.number(value, {
        style: 'currency',
        currency: 'USD',
        // Montos chicos (centavos de IA) con más precisión para no mostrar todo como $0.00.
        maximumFractionDigits: value > 0 && value < 1 ? 4 : 2,
        minimumFractionDigits: 2,
      }),
    int: (value: number) => format.number(value, { maximumFractionDigits: 0 }),
    compact: (value: number) => format.number(value, { notation: 'compact' }),
    minutes: (value: number) => format.number(value, { maximumFractionDigits: 1 }),
    percent: (ratio: number) =>
      format.number(ratio, { style: 'percent', maximumFractionDigits: 0 }),
    ms: (value: number | null) =>
      value === null ? t('common.none') : `${format.number(value)} ms`,
  };
}

export const BUDGET_TONE: Record<BudgetState, StatusChipTone> = {
  OK: 'pass',
  WARNING: 'amber',
  EXCEEDED: 'fail',
};

export const BUDGET_METER_TONE: Record<BudgetState, 'pass' | 'amber' | 'fail'> = {
  OK: 'pass',
  WARNING: 'amber',
  EXCEEDED: 'fail',
};

/** Estado visible de una empresa: las demo se marcan aparte del ACTIVE/SUSPENDED. */
export function orgStatusView(org: { status: OrgStatus; isDemo: boolean }): {
  key: 'ACTIVE' | 'SUSPENDED' | 'DEMO';
  tone: StatusChipTone;
} {
  if (org.status === 'SUSPENDED') return { key: 'SUSPENDED', tone: 'fail' };
  if (org.isDemo) return { key: 'DEMO', tone: 'candidate' };
  return { key: 'ACTIVE', tone: 'pass' };
}
