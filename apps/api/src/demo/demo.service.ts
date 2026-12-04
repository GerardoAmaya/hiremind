import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  DEMO_LIVE_ROUND_SECONDS,
  DEMO_LIVE_ROUNDS_PER_VISITOR,
  DEMO_TTL_SECONDS,
  DEMO_UPLOAD_MAX_BYTES,
  type ApiEnv,
  type DemoLiveRoundLink,
  type DemoSessionInfo,
  type DemoStartRequest,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import type { IssuedSession } from '../auth/session.service.js';
import { SessionService } from '../auth/session.service.js';
import { generateOpaqueToken, hashToken } from '../auth/token.service.js';
import {
  captchaFailed,
  demoCapacityReached,
  demoLiveRoundUsed,
  demoQuotaExceeded,
  notFound,
} from '../common/api-error.js';
import { API_ENV } from '../config.js';
import { DbService } from '../db/db.service.js';
import { startOfUtcDay } from '../platform/org-policy.service.js';
import { ReportProcessor } from '../report/report.processor.js';
import { DEMO_ORG_NAME, DEMO_ORG_SLUG_PREFIX } from './demo-blueprint.data.js';
import {
  applyDemoBlueprint,
  demoMetaSchema,
  newDemoMeta,
  type DemoMeta,
} from './demo-blueprint.js';
import { TurnstileVerifier } from './turnstile.js';

/** Interviews por día de una empresa demo (la cuota normal es para empresas reales). */
export const DEMO_INTERVIEWS_PER_DAY = 10;
/** Llave fija del candado de transacción que serializa los inicios de demo (conteo exacto). */
const DEMO_START_LOCK = 8_412_001;

const VISITOR_NAME = { es: 'Visitante de la demo', en: 'Demo visitor' } as const;

export interface DemoStarted {
  issued: IssuedSession;
  demo: DemoSessionInfo;
  liveRoundLink: DemoLiveRoundLink;
}

/**
 * Demo pública (F8): cada visitante recibe una copia efímera de "TechTeam Solutions" (empresa
 * ficticia, personas sintéticas), entra como OWNER con una sesión que vence con la empresa (2 h)
 * y el barrido la borra al vencer. Dentro de una demo la IA es siempre fixture, no salen correos,
 * no hay GitHub ni invitaciones externas, las subidas van acotadas y hay UNA ronda en vivo de 3 min.
 */
@Injectable()
export class DemoService {
  private readonly logger = new Logger('Demo');

  constructor(
    private readonly db: DbService,
    private readonly sessions: SessionService,
    private readonly reports: ReportProcessor,
    private readonly turnstile: TurnstileVerifier,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** HMAC de la IP (nunca se guarda en claro): solo sirve para contar inicios por día. */
  ipHash(ip: string): string {
    return createHmac('sha256', this.env.JWT_SECRET).update(`demo-start:${ip}`).digest('hex');
  }

  async start(input: DemoStartRequest, ip: string, now = new Date()): Promise<DemoStarted> {
    if (!this.env.DEMO_ENABLED) throw notFound();
    if (this.env.TURNSTILE_SECRET_KEY !== undefined) {
      const ok =
        input.turnstileToken !== undefined &&
        (await this.turnstile.verify(this.env.TURNSTILE_SECRET_KEY, input.turnstileToken, ip));
      if (!ok) throw captchaFailed();
    }
    await this.claimStart(this.ipHash(ip), now);

    const locale = input.locale;
    const meta = newDemoMeta(locale);
    const expiresAt = new Date(now.getTime() + DEMO_TTL_SECONDS * 1000);
    const liveToken = generateOpaqueToken();
    const orgId = randomUUID();
    const userId = randomUUID();
    const suffix = randomBytes(5).toString('hex');

    const issued = await this.db.authFlow(async (tx, ctx) => {
      await ctx.set({ orgId, userId });
      await tx.organization.create({
        data: {
          id: orgId,
          name: DEMO_ORG_NAME,
          slug: `${DEMO_ORG_SLUG_PREFIX}-${suffix}`,
          isDemo: true,
          demoExpiresAt: expiresAt,
          demoMeta: meta,
          interviewsPerDayLimit: DEMO_INTERVIEWS_PER_DAY,
          retentionDays: 7,
        },
        select: { id: true },
      });
      await tx.user.create({
        data: {
          id: userId,
          // Dominio reservado (.invalid): nunca recibe correo ni choca con una cuenta real.
          email: `demo-${suffix}@demo.hiremind.invalid`,
          name: VISITOR_NAME[locale],
          locale,
          passwordHash: null,
        },
        select: { id: true },
      });
      await tx.membership.create({
        data: { organizationId: orgId, userId, role: 'OWNER' },
        select: { id: true },
      });
      await applyDemoBlueprint(tx, {
        organizationId: orgId,
        ownerId: userId,
        meta,
        now,
        expiresAt,
        liveLinkHash: hashToken(liveToken),
      });
      await audit(tx, {
        organizationId: orgId,
        actorId: userId,
        action: 'demo.started',
        targetType: 'Organization',
        targetId: orgId,
        after: { locale, expiresAt: expiresAt.toISOString() },
      });
      return this.sessions.issue(tx, { userId, orgId });
    });

    // El informe de ejemplo se arma como el de una entrevista real (ReportAi fixture en demos).
    try {
      await this.reports.build({
        organizationId: orgId,
        reportId: meta.sampleReportId,
        attempt: 1,
      });
    } catch (error) {
      this.logger.warn(
        `Demo sample report failed (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
    }

    return {
      issued,
      demo: this.describe(orgId, meta, expiresAt, 0),
      liveRoundLink: { candidatePath: `/i/${liveToken}`, expiresAt: expiresAt.toISOString() },
    };
  }

  /**
   * Cupo diario: por IP (HMAC) y global. Serializado con un candado de transacción para que dos
   * inicios simultáneos no se salten el tope. Persistido en DemoStart: vale entre instancias.
   */
  private async claimStart(ipHash: string, now: Date): Promise<void> {
    const since = startOfUtcDay(now);
    const outcome = await this.db.withoutOrg(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DEMO_START_LOCK}::bigint)`;
      const total = await tx.demoStart.count({ where: { createdAt: { gte: since } } });
      if (total >= this.env.DEMO_MAX_PER_DAY) return 'capacity' as const;
      const byIp = await tx.demoStart.count({ where: { ipHash, createdAt: { gte: since } } });
      if (byIp >= this.env.DEMO_MAX_PER_IP_PER_DAY) return 'ip' as const;
      await tx.demoStart.createMany({ data: [{ ipHash, createdAt: now }] });
      return 'ok' as const;
    });
    if (outcome === 'capacity') throw demoCapacityReached();
    if (outcome === 'ip') throw demoQuotaExceeded();
  }

  private describe(
    orgId: string,
    meta: DemoMeta,
    expiresAt: Date,
    liveRoundsUsed: number,
  ): DemoSessionInfo {
    return {
      organizationId: orgId,
      expiresAt: expiresAt.toISOString(),
      locale: meta.locale,
      sampleInterviewId: meta.sampleInterviewId,
      sampleJobId: meta.sampleJobId,
      liveRound: {
        limitSeconds: DEMO_LIVE_ROUND_SECONDS,
        remaining: Math.max(0, DEMO_LIVE_ROUNDS_PER_VISITOR - liveRoundsUsed),
        interviewId: meta.liveInterviewId,
      },
      flags: {
        aiMode: 'fixture',
        emailsDisabled: true,
        githubDisabled: true,
        externalInvitesDisabled: true,
        uploadMaxBytes: DEMO_UPLOAD_MAX_BYTES,
      },
    };
  }

  private async loadDemo(orgId: string) {
    const org = await this.db.tenant((tx) =>
      tx.organization.findUnique({
        where: { id: orgId },
        select: { isDemo: true, demoExpiresAt: true, demoMeta: true, demoLiveRoundsUsed: true },
      }),
    );
    const meta = demoMetaSchema.safeParse(org?.demoMeta);
    // Una empresa real no tiene "sesión de demo": 404 (no se revela nada más).
    if (org?.isDemo !== true || org.demoExpiresAt === null || !meta.success) throw notFound();
    return { expiresAt: org.demoExpiresAt, meta: meta.data, used: org.demoLiveRoundsUsed };
  }

  async session(orgId: string): Promise<DemoSessionInfo> {
    const demo = await this.loadDemo(orgId);
    return this.describe(orgId, demo.meta, demo.expiresAt, demo.used);
  }

  /**
   * Link nuevo de la ronda en vivo (el anterior deja de servir): el token en claro nunca se
   * guarda, así que "volver a verlo" es rotarlo. Solo mientras la ronda no se haya usado.
   */
  async rotateLiveRoundLink(orgId: string): Promise<DemoLiveRoundLink> {
    const demo = await this.loadDemo(orgId);
    if (demo.used >= DEMO_LIVE_ROUNDS_PER_VISITOR) throw demoLiveRoundUsed();
    const token = generateOpaqueToken();
    const moved = await this.db.tenant((tx) =>
      tx.interview.updateMany({
        where: { id: demo.meta.liveInterviewId, status: { in: ['INVITED', 'CONSENTED'] } },
        data: { magicLinkHash: hashToken(token), linkExpiresAt: demo.expiresAt },
      }),
    );
    if (moved.count !== 1) throw demoLiveRoundUsed();
    return { candidatePath: `/i/${token}`, expiresAt: demo.expiresAt.toISOString() };
  }
}
