import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  computeBudgetStatus,
  type ApiEnv,
  type BudgetStatus,
  type PlatformAuditAction,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import { demoFeatureDisabled, interviewQuotaExceeded } from '../common/api-error.js';
import { API_ENV } from '../config.js';
import { DbService, type Tx } from '../db/db.service.js';
import { EmailService } from '../email/email.service.js';
import { aiBudgetAlertEmail } from '../email/templates.js';
import type { Prisma } from '../generated/prisma/client.js';
import { OrgAiBudgetError, OrgSuspendedAiError } from './org-policy.errors.js';

/** Columnas de la empresa que deciden cuotas, suspensión y modo demo. */
export interface OrgPolicyRow {
  suspendedAt: Date | null;
  interviewsPerDayLimit: number | null;
  aiMonthlyBudgetUsd: Prisma.Decimal | null;
  isDemo: boolean;
  demoExpiresAt: Date | null;
}

export const ORG_POLICY_SELECT = {
  suspendedAt: true,
  interviewsPerDayLimit: true,
  aiMonthlyBudgetUsd: true,
  isDemo: true,
  demoExpiresAt: true,
} as const;

export interface EffectiveQuotas {
  interviewsPerDay: number;
  monthlyAiBudgetUsd: number;
}

/** Cuotas que se aplican: las de la empresa o, si no tiene, las de la plataforma (env). */
export function effectiveQuotas(
  org: Pick<OrgPolicyRow, 'interviewsPerDayLimit' | 'aiMonthlyBudgetUsd'>,
  env: Pick<ApiEnv, 'ORG_INTERVIEWS_PER_DAY' | 'ORG_AI_MONTHLY_BUDGET_USD'>,
): EffectiveQuotas {
  return {
    interviewsPerDay: org.interviewsPerDayLimit ?? env.ORG_INTERVIEWS_PER_DAY,
    monthlyAiBudgetUsd:
      org.aiMonthlyBudgetUsd === null
        ? env.ORG_AI_MONTHLY_BUDGET_USD
        : Number(org.aiMonthlyBudgetUsd),
  };
}

export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function startOfUtcMonth(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Mes UTC como YYYY-MM (llave del aviso único por mes). */
export function utcMonthKey(now: Date): string {
  return now.toISOString().slice(0, 7);
}

/**
 * Qué avisar según el estado del tope y lo que ya se avisó este mes. Puro (lo prueban los tests):
 * a lo sumo un aviso de 80 % y uno de 100 % por empresa y mes.
 */
export function budgetAlertsDue(
  status: BudgetStatus,
  month: string,
  already: { warnedMonth: string | null; exceededMonth: string | null },
): { warning: boolean; exceeded: boolean } {
  return {
    warning: status.state !== 'OK' && already.warnedMonth !== month,
    exceeded: status.state === 'EXCEEDED' && already.exceededMonth !== month,
  };
}

/**
 * ¿Pueden los candidatos usar los links de esta empresa? No si está suspendida o es una demo
 * vencida. El candidato ve el mismo estado neutro que con un link vencido (nunca el motivo).
 */
export function orgOpenForCandidates(
  org: Pick<OrgPolicyRow, 'suspendedAt' | 'isDemo' | 'demoExpiresAt'> | null,
  now = new Date(),
): boolean {
  if (org === null || org.suspendedAt !== null) return false;
  if (org.isDemo && (org.demoExpiresAt?.getTime() ?? 0) <= now.getTime()) return false;
  return true;
}

/**
 * Dominios reservados (RFC 2606): en una demo los candidatos solo pueden tener estos correos, así
 * nadie invita a una persona real desde el demo público.
 */
export const DEMO_SAFE_EMAIL_DOMAINS: readonly string[] = [
  'example.com',
  'example.org',
  'example.net',
];

export function isDemoSafeEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split('@').pop() ?? '';
  return DEMO_SAFE_EMAIL_DOMAINS.includes(domain);
}

const DEMO_CACHE_MAX = 10_000;

/**
 * Políticas por empresa de F8: suspensión, modo demo, cuota de entrevistas por día y tope mensual
 * de IA (AiCall). Todas las lecturas van con la empresa en contexto (RLS).
 */
@Injectable()
export class OrgPolicyService {
  private readonly logger = new Logger('OrgPolicy');
  /** isDemo no cambia nunca en una empresa: se cachea (acotado). */
  private readonly demoCache = new Map<string, boolean>();

  constructor(
    private readonly db: DbService,
    private readonly email: EmailService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** ¿Es una empresa demo efímera? (sin IA real, correo, GitHub ni invitaciones externas). */
  async isDemo(orgId: string): Promise<boolean> {
    const cached = this.demoCache.get(orgId);
    if (cached !== undefined) return cached;
    const org = await this.db.asOrg(orgId, (tx) =>
      tx.organization.findUnique({ where: { id: orgId }, select: { isDemo: true } }),
    );
    const isDemo = org?.isDemo ?? false;
    if (org !== null) {
      if (this.demoCache.size >= DEMO_CACHE_MAX) this.demoCache.clear();
      this.demoCache.set(orgId, isDemo);
    }
    return isDemo;
  }

  /** Olvida una empresa del caché (el barrido la borró). */
  forget(orgId: string): void {
    this.demoCache.delete(orgId);
  }

  /** 403 demo_feature_disabled si la empresa es demo. */
  async assertNotDemo(orgId: string): Promise<void> {
    if (await this.isDemo(orgId)) throw demoFeatureDisabled();
  }

  /** Lee las columnas de política de la empresa dentro de una transacción ya en contexto. */
  async policyRow(tx: Tx, orgId: string): Promise<OrgPolicyRow | null> {
    return tx.organization.findUnique({ where: { id: orgId }, select: ORG_POLICY_SELECT });
  }

  /**
   * Cuota de entrevistas nuevas por día UTC. Va dentro de la transacción que crea la entrevista,
   * así que cuenta lo ya confirmado; con la cuota agotada responde 429 y deja UNA alerta por día.
   */
  async assertInterviewQuota(tx: Tx, orgId: string, now = new Date()): Promise<void> {
    const org = await this.policyRow(tx, orgId);
    if (org === null) return;
    const { interviewsPerDay } = effectiveQuotas(org, this.env);
    const since = startOfUtcDay(now);
    const used = await tx.interview.count({ where: { createdAt: { gte: since } } });
    if (used < interviewsPerDay) return;
    throw interviewQuotaExceeded();
  }

  /** Alerta (una por día) de cuota de entrevistas agotada, en su propia transacción. */
  async recordInterviewQuotaHit(orgId: string, now = new Date()): Promise<void> {
    try {
      await this.db.asOrg(orgId, async (tx) => {
        const since = startOfUtcDay(now);
        const already = await tx.auditLog.count({
          where: { action: 'org.interview_quota.exceeded', createdAt: { gte: since } },
        });
        if (already > 0) return;
        const org = await this.policyRow(tx, orgId);
        const limit = org === null ? null : effectiveQuotas(org, this.env).interviewsPerDay;
        await audit(tx, {
          organizationId: orgId,
          actorId: null,
          action: 'org.interview_quota.exceeded',
          targetType: 'Organization',
          targetId: orgId,
          after: { interviewsPerDay: limit },
        });
        await this.platformAlert(tx, orgId, 'org.interview_quota.exceeded', {
          interviewsPerDay: limit,
        });
      });
    } catch {
      this.logger.warn('Failed to record interview quota alert');
    }
  }

  /** Gasto de IA de la empresa en el mes UTC en curso (AiCall.costUsd). */
  async monthToDateCostUsd(tx: Tx, now = new Date()): Promise<number> {
    const result = await tx.aiCall.aggregate({
      _sum: { costUsd: true },
      where: { createdAt: { gte: startOfUtcMonth(now) } },
    });
    return Number(result._sum.costUsd ?? 0);
  }

  /** Estado del tope mensual de la empresa (para el panel y para cortar). */
  async budgetStatus(orgId: string, now = new Date()): Promise<BudgetStatus> {
    return this.db.asOrg(orgId, async (tx) => {
      const org = await this.policyRow(tx, orgId);
      const cap =
        org === null
          ? this.env.ORG_AI_MONTHLY_BUDGET_USD
          : effectiveQuotas(org, this.env).monthlyAiBudgetUsd;
      return computeBudgetStatus(await this.monthToDateCostUsd(tx, now), cap);
    });
  }

  /**
   * Antes de cada tarea de IA de una empresa: suspendida -> no corre; al 80 % del tope, alerta una
   * vez por mes (AuditLog + bitácora de la plataforma + correo a los OWNER); al 100 %, alerta una
   * vez y corta con OrgAiBudgetError (429 ai_budget_exceeded en HTTP).
   * Las empresas demo nunca gastan (su IA va en modo fixture), así que no se les aplica el tope.
   */
  async assertAiAvailable(orgId: string, now = new Date()): Promise<void> {
    const month = utcMonthKey(now);
    const decision = await this.db.asOrg(orgId, async (tx) => {
      const org = await tx.organization.findUnique({
        where: { id: orgId },
        select: {
          ...ORG_POLICY_SELECT,
          name: true,
          aiBudgetWarnedMonth: true,
          aiBudgetExceededMonth: true,
        },
      });
      if (org === null || org.isDemo) return { kind: 'ok' as const, alert: null };
      if (org.suspendedAt !== null) return { kind: 'suspended' as const, alert: null };
      const cap = effectiveQuotas(org, this.env).monthlyAiBudgetUsd;
      const status = computeBudgetStatus(await this.monthToDateCostUsd(tx, now), cap);
      const due = budgetAlertsDue(status, month, {
        warnedMonth: org.aiBudgetWarnedMonth,
        exceededMonth: org.aiBudgetExceededMonth,
      });
      const alerts: ('warning' | 'exceeded')[] = [];
      // Reclamo atómico del aviso del mes: dos peticiones a la vez no avisan dos veces.
      if (due.warning) {
        const claimed = await tx.organization.updateMany({
          where: {
            id: orgId,
            OR: [{ aiBudgetWarnedMonth: null }, { aiBudgetWarnedMonth: { not: month } }],
          },
          data: { aiBudgetWarnedMonth: month },
        });
        if (claimed.count === 1) alerts.push('warning');
      }
      if (due.exceeded) {
        const claimed = await tx.organization.updateMany({
          where: {
            id: orgId,
            OR: [{ aiBudgetExceededMonth: null }, { aiBudgetExceededMonth: { not: month } }],
          },
          data: { aiBudgetExceededMonth: month },
        });
        if (claimed.count === 1) alerts.push('exceeded');
      }
      for (const alert of alerts) {
        const action: PlatformAuditAction =
          alert === 'warning' ? 'org.ai_budget.warning' : 'org.ai_budget.exceeded';
        const details = {
          percent: Math.floor(status.ratio * 100),
          capUsd: status.capUsd,
          spentUsd: status.spentUsd,
          month,
        };
        await audit(tx, {
          organizationId: orgId,
          actorId: null,
          action,
          targetType: 'Organization',
          targetId: orgId,
          after: details,
        });
        await this.platformAlert(tx, orgId, action, details);
      }
      const owners =
        alerts.length === 0
          ? []
          : await tx.membership.findMany({
              where: { role: 'OWNER' },
              select: { user: { select: { email: true, locale: true } } },
            });
      return {
        kind: status.state === 'EXCEEDED' ? ('exceeded' as const) : ('ok' as const),
        alert:
          alerts.length === 0
            ? null
            : {
                level: alerts.includes('exceeded') ? ('exceeded' as const) : ('warning' as const),
                status,
                orgName: org.name,
                owners: owners.map((o) => o.user),
              },
      };
    });

    if (decision.kind === 'suspended') throw new OrgSuspendedAiError();
    const alert = decision.alert;
    if (alert !== null) {
      // Fuera de la transacción: un SMTP lento no retiene la conexión. Falla en silencio (log fijo).
      for (const owner of alert.owners) {
        try {
          await this.email.send(
            aiBudgetAlertEmail({
              to: owner.email,
              language: owner.locale,
              organizationName: alert.orgName,
              level: alert.level,
              percent: Math.floor(alert.status.ratio * 100),
              capUsd: alert.status.capUsd,
              settingsUrl: `${this.env.WEB_BASE_URL}/app`,
            }),
          );
        } catch {
          this.logger.warn('Failed to send AI budget alert email');
        }
      }
    }
    if (decision.kind === 'exceeded') throw new OrgAiBudgetError();
  }

  /** Alerta del sistema en la bitácora de la plataforma (la app solo puede insertar estas). */
  private async platformAlert(
    tx: Tx,
    orgId: string,
    action: PlatformAuditAction,
    after: Prisma.InputJsonValue,
  ): Promise<void> {
    // createMany: sin RETURNING (la app no tiene SELECT sobre la bitácora de la plataforma).
    await tx.platformAuditLog.createMany({
      data: [{ organizationId: orgId, actorId: null, action, after }],
    });
  }
}
