import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { ApiEnv } from '@hiremind/shared';
import { API_ENV } from '../config.js';
import type { ITXClientDenyList } from '@prisma/client/runtime/client';
import { PrismaClient } from '../generated/prisma/client.js';
import { SerializedTxPrismaPg } from './serialized-adapter.js';
import { getTenantStore, tenantStorage } from './tenant-context.js';
import { TenantContextError, tenantIsolation } from './tenant-extension.js';

/** Variables de sesión que leen las políticas RLS (ver la migración identity_rls). */
export interface DbContext {
  orgId?: string | undefined;
  userId?: string | undefined;
  lookupHash?: string | undefined;
  lookupEmail?: string | undefined;
  /** `sub` de un id_token ya verificado (F2.5): búsqueda exacta de su OAuthIdentity. */
  lookupSubject?: string | undefined;
  /** Id exacto de una fila (F3: sesión de voz que cierra el gateway), antes de saber su empresa. */
  lookupId?: string | undefined;
  /** owner/name exacto (minúsculas) de un repo de candidato (F4: webhook de GitHub ya verificado). */
  lookupRepo?: string | undefined;
  /** Id exacto de una instalación de la GitHub App (F4.6: webhook verificado y callback). */
  lookupInstallation?: string | undefined;
  // ---------- Cuentas de candidato (reino propio, variables propias) ----------
  /** Cuenta de candidato autenticada (JWT de candidato verificado). */
  candidateAccountId?: string | undefined;
  /** SHA-256 de un link mágico o refresh token de candidato. */
  candidateLookupHash?: string | undefined;
  /** Correo de candidato ya verificado (o el del pedido de link mágico). */
  candidateLookupEmail?: string | undefined;
  /** `sub` de Google ya verificado (entrada del candidato). */
  candidateLookupSubject?: string | undefined;
}

export interface DbContextHandle {
  /** Actualiza el contexto RLS dentro de la transacción en curso (solo con datos ya verificados). */
  set(patch: DbContext): Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_HASH = /^[0-9a-f]{64}$/;
const SUBJECT = /^[A-Za-z0-9._-]{1,255}$/;
const REPO_FULL_NAME = /^[a-z0-9-]{1,39}\/[a-z0-9._-]{1,100}$/;
const INSTALLATION_ID = /^[1-9]\d{0,15}$/;
// Mismo patrón que orgSlugParamSchema del contrato (careers.ts).
const CAREERS_SLUG = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
/** Llave del advisory lock que serializa las reservas de importación con IA de candidatos. */
const CANDIDATE_IMPORT_LOCK = 'hiremind:candidate-import-reservation';

export function createPrismaClient(url: string) {
  // Transacciones con sus consultas en fila (ver serialized-adapter.ts).
  const adapter = new SerializedTxPrismaPg({ connectionString: url });
  return new PrismaClient({ adapter }).$extends(tenantIsolation(getTenantStore));
}
export type AppPrismaClient = ReturnType<typeof createPrismaClient>;
/** Cliente dentro de una transacción interactiva (con la extensión de aislamiento aplicada). */
export type Tx = Omit<AppPrismaClient, ITXClientDenyList>;

// set_config(..., true): el valor vive solo en la transacción y se descarta al terminar.
async function applyContext(tx: Tx, ctx: DbContext): Promise<void> {
  if (ctx.orgId !== undefined && !UUID.test(ctx.orgId))
    throw new Error('Invalid org id in context');
  if (ctx.userId !== undefined && !UUID.test(ctx.userId))
    throw new Error('Invalid user id in context');
  if (ctx.lookupHash !== undefined && !HEX_HASH.test(ctx.lookupHash)) {
    throw new Error('Invalid lookup hash in context');
  }
  if (ctx.lookupSubject !== undefined && !SUBJECT.test(ctx.lookupSubject)) {
    throw new Error('Invalid lookup subject in context');
  }
  if (ctx.lookupId !== undefined && !UUID.test(ctx.lookupId)) {
    throw new Error('Invalid lookup id in context');
  }
  if (ctx.lookupRepo !== undefined && !REPO_FULL_NAME.test(ctx.lookupRepo)) {
    throw new Error('Invalid lookup repo in context');
  }
  if (ctx.lookupInstallation !== undefined && !INSTALLATION_ID.test(ctx.lookupInstallation)) {
    throw new Error('Invalid lookup installation in context');
  }
  if (ctx.candidateAccountId !== undefined && !UUID.test(ctx.candidateAccountId)) {
    throw new Error('Invalid candidate account id in context');
  }
  if (ctx.candidateLookupHash !== undefined && !HEX_HASH.test(ctx.candidateLookupHash)) {
    throw new Error('Invalid candidate lookup hash in context');
  }
  if (ctx.candidateLookupSubject !== undefined && !SUBJECT.test(ctx.candidateLookupSubject)) {
    throw new Error('Invalid candidate lookup subject in context');
  }
  if (ctx.candidateLookupEmail !== undefined && ctx.candidateLookupEmail.length > 254) {
    throw new Error('Invalid candidate lookup email in context');
  }
  await tx.$executeRaw`SELECT
    set_config('app.current_org', ${ctx.orgId ?? ''}, true),
    set_config('app.current_user', ${ctx.userId ?? ''}, true),
    set_config('app.lookup_hash', ${ctx.lookupHash ?? ''}, true),
    set_config('app.lookup_email', ${ctx.lookupEmail ?? ''}, true),
    set_config('app.lookup_subject', ${ctx.lookupSubject ?? ''}, true),
    set_config('app.lookup_id', ${ctx.lookupId ?? ''}, true),
    set_config('app.lookup_repo', ${ctx.lookupRepo ?? ''}, true),
    set_config('app.lookup_installation', ${ctx.lookupInstallation ?? ''}, true),
    set_config('app.current_candidate_account', ${ctx.candidateAccountId ?? ''}, true),
    set_config('app.candidate_lookup_hash', ${ctx.candidateLookupHash ?? ''}, true),
    set_config('app.candidate_lookup_email', ${ctx.candidateLookupEmail ?? ''}, true),
    set_config('app.candidate_lookup_subject', ${ctx.candidateLookupSubject ?? ''}, true)`;
}

@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy {
  readonly client: AppPrismaClient;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.client = createPrismaClient(env.DATABASE_URL);
  }

  /** Falla al arrancar si la app se conecta con un rol que se salta RLS. */
  async onModuleInit(): Promise<void> {
    const [role] = await this.client.$queryRaw<
      { rolsuper: boolean; rolbypassrls: boolean; owns_tables: boolean }[]
    >`SELECT r.rolsuper, r.rolbypassrls,
        EXISTS (SELECT 1 FROM pg_tables t WHERE t.schemaname = 'public' AND t.tableowner = current_user) AS owns_tables
      FROM pg_roles r WHERE r.rolname = current_user`;
    if (!role || role.rolsuper || role.rolbypassrls || role.owns_tables) {
      throw new Error(
        'DATABASE_URL must use the non-privileged application role (hiremind_app), not an owner or superuser',
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.$disconnect();
  }

  /** Transacción con el contexto del request autenticado (empresa y usuario verificados). */
  async tenant<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const store = getTenantStore();
    if (store?.orgId === undefined || store.userId === undefined) {
      throw new TenantContextError('*', 'transaction');
    }
    const ctx: DbContext = { orgId: store.orgId, userId: store.userId };
    return this.client.$transaction(async (tx) => {
      await applyContext(tx, ctx);
      return fn(tx);
    });
  }

  /**
   * Transacción con solo la empresa en contexto (sin usuario): trabajos en segundo plano y la
   * sesión del candidato. El orgId debe venir de un dato ya verificado (fila propia, JWT firmado).
   */
  async asOrg<T>(orgId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!UUID.test(orgId)) throw new TenantContextError('*', 'transaction');
    return tenantStorage.run({ orgId }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, { orgId });
        return fn(tx);
      }),
    );
  }

  /** Registro de llamadas de IA sin empresa (tareas globales). RLS solo deja insertar filas sin empresa. */
  async withoutOrg<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return tenantStorage.run({ crossTenant: true }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, {});
        return fn(tx);
      }),
    );
  }

  /**
   * Gasto global de IA desde `since` (tope mensual de la app). Única consulta que suma AiCall de
   * todas las empresas: activa la bandera `app.ai_budget_scan` solo en esta transacción y devuelve
   * un agregado, nunca filas.
   */
  async aiCostSince(since: Date): Promise<number> {
    return tenantStorage.run({ crossTenant: true }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, {});
        await tx.$executeRaw`SELECT set_config('app.ai_budget_scan', 'on', true)`;
        const result = await tx.aiCall.aggregate({
          _sum: { costUsd: true },
          where: { createdAt: { gte: since } },
        });
        return Number(result._sum.costUsd ?? 0);
      }),
    );
  }

  /**
   * Empresas con sesiones de voz colgadas (barrido de F3). Única consulta que cruza empresas en
   * VoiceSession: activa `app.voice_sweep_scan` solo en esta transacción, ve solo sesiones en vuelo
   * y devuelve ids de empresa, nunca filas. El cierre va después, empresa por empresa (asOrg).
   */
  async staleVoiceSessionOrgs(
    issuedBefore: Date,
    activeBefore: Date,
    limit: number,
  ): Promise<string[]> {
    return tenantStorage.run({ crossTenant: true }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, {});
        await tx.$executeRaw`SELECT set_config('app.voice_sweep_scan', 'on', true)`;
        const rows = await tx.$queryRaw<{ organizationId: string }[]>`
          SELECT DISTINCT "organizationId"::text AS "organizationId" FROM "VoiceSession"
          WHERE ("status" = 'ISSUED' AND "issuedAt" < ${issuedBefore})
             OR ("status" = 'ACTIVE' AND "redeemedAt" < ${activeBefore})
          ORDER BY 1 LIMIT ${limit}::int`;
        return rows.map((r) => r.organizationId).filter((id) => UUID.test(id));
      }),
    );
  }

  /**
   * Empresas con datos vencidos por retención (job diario de F7). Única consulta que cruza
   * empresas en Organization, Interview y Candidate: activa `app.retention_scan` solo en esta
   * transacción, ve solo entrevistas sin purgar y candidatos con CV, y devuelve ids de empresa,
   * nunca filas. La purga va después, empresa por empresa (asOrg).
   */
  async retentionDueOrgs(now: Date, graceDays: number, limit: number): Promise<string[]> {
    return tenantStorage.run({ crossTenant: true }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, {});
        await tx.$executeRaw`SELECT set_config('app.retention_scan', 'on', true)`;
        const rows = await tx.$queryRaw<{ organizationId: string }[]>`
          SELECT DISTINCT due."organizationId"::text AS "organizationId" FROM (
            SELECT i."organizationId" FROM "Interview" i
            JOIN "Organization" o ON o."id" = i."organizationId"
            WHERE i."dataPurgedAt" IS NULL AND (
              i."dataDeletionRequestedAt" IS NOT NULL
              OR (i."status" IN ('COMPLETED', 'EXPIRED', 'CANCELLED')
                  AND i."updatedAt" < ${now}::timestamptz - make_interval(days => o."retentionDays"))
              OR i."updatedAt" < ${now}::timestamptz - make_interval(days => o."retentionDays" + ${graceDays}::int)
            )
            UNION
            SELECT c."organizationId" FROM "Candidate" c
            JOIN "Organization" o ON o."id" = c."organizationId"
            WHERE c."cvKey" IS NOT NULL
              AND c."createdAt" < ${now}::timestamptz - make_interval(days => o."retentionDays" + ${graceDays}::int)
              AND NOT EXISTS (
                SELECT 1 FROM "Interview" i2 WHERE i2."candidateId" = c."id" AND i2."dataPurgedAt" IS NULL
              )
          ) due
          ORDER BY 1 LIMIT ${limit}::int`;
        return rows.map((r) => r.organizationId).filter((id) => UUID.test(id));
      }),
    );
  }

  /**
   * Empresas demo vencidas (barrido de F8). Única consulta que cruza empresas en Organization para
   * la demo: activa `app.demo_sweep_scan` solo en esta transacción (la política solo deja ver
   * empresas demo con demoExpiresAt ya pasado) y devuelve ids, nunca filas. El borrado va después,
   * empresa por empresa (asOrg).
   */
  async expiredDemoOrgs(limit: number): Promise<string[]> {
    return tenantStorage.run({ crossTenant: true }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, {});
        await tx.$executeRaw`SELECT set_config('app.demo_sweep_scan', 'on', true)`;
        const rows = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id"::text AS "id" FROM "Organization"
          WHERE "isDemo" AND "demoExpiresAt" < now()
          ORDER BY "demoExpiresAt" LIMIT ${limit}::int`;
        return rows.map((r) => r.id).filter((id) => UUID.test(id));
      }),
    );
  }

  /**
   * Careers: empresa pública por su slug, antes de conocer su id. Fija `app.lookup_slug` solo en
   * esta transacción: la política deja ver ESA fila y solo si está activa y no es demo. Devuelve
   * id, nombre y slug, nunca más columnas. El resto de la página va con asOrg(id).
   */
  async careersOrgBySlug(slug: string): Promise<{ id: string; name: string; slug: string } | null> {
    if (!CAREERS_SLUG.test(slug)) return null;
    return tenantStorage.run({ crossTenant: true }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, {});
        await tx.$executeRaw`SELECT set_config('app.lookup_slug', ${slug}, true)`;
        const org = await tx.organization.findFirst({
          where: { slug, suspendedAt: null, isDemo: false },
          select: { id: true, name: true, slug: true },
        });
        return org !== null && UUID.test(org.id) ? org : null;
      }),
    );
  }

  /**
   * Sitemap de careers: una hoja de vacantes públicas entre empresas. Activa
   * `app.careers_sitemap_scan` solo en esta transacción; las políticas dejan ver únicamente
   * empresas activas no demo y vacantes publicadas Y abiertas (y el WHERE lo repite). Devuelve
   * slug, id y fechas, nunca más columnas. `firstOfOrg` marca la primera vacante de cada empresa
   * (ahí va la página de la empresa, una sola vez en todo el sitemap). La fecha de la empresa es la
   * más reciente entre sus vacantes y su marca (CareersProfile.updatedAt, lo único que se lee).
   */
  async careersSitemap(
    page: number,
    pageSize: number,
  ): Promise<{
    total: number;
    rows: {
      slug: string;
      jobId: string;
      jobUpdatedAt: Date;
      orgLastModified: Date;
      firstOfOrg: boolean;
    }[];
  }> {
    const offset = page * pageSize;
    return tenantStorage.run({ crossTenant: true }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, {});
        await tx.$executeRaw`SELECT set_config('app.careers_sitemap_scan', 'on', true)`;
        const [count] = await tx.$queryRaw<{ total: number }[]>`
          SELECT count(*)::int AS "total" FROM "Job" j
          JOIN "Organization" o ON o."id" = j."organizationId"
          WHERE j."published" AND j."status" = 'OPEN' AND o."suspendedAt" IS NULL AND NOT o."isDemo"`;
        const rows = await tx.$queryRaw<
          {
            slug: string;
            jobId: string;
            jobUpdatedAt: Date;
            orgLastModified: Date;
            firstOfOrg: boolean;
          }[]
        >`
          SELECT o."slug" AS "slug", j."id"::text AS "jobId", j."updatedAt" AS "jobUpdatedAt",
            GREATEST(max(j."updatedAt") OVER (PARTITION BY o."id"), cp."updatedAt")
              AS "orgLastModified",
            (row_number() OVER (PARTITION BY o."id" ORDER BY j."id") = 1) AS "firstOfOrg"
          FROM "Job" j
          JOIN "Organization" o ON o."id" = j."organizationId"
          LEFT JOIN "CareersProfile" cp ON cp."organizationId" = o."id"
          WHERE j."published" AND j."status" = 'OPEN' AND o."suspendedAt" IS NULL AND NOT o."isDemo"
          ORDER BY o."slug", j."id"
          LIMIT ${pageSize}::int OFFSET ${offset}::int`;
        return {
          total: count?.total ?? 0,
          rows: rows.filter((r) => CAREERS_SLUG.test(r.slug) && UUID.test(r.jobId)),
        };
      }),
    );
  }

  /**
   * Empresas con trabajo del barrido de careers: aplicaciones sin confirmar vencidas o perfiles en
   * cola por cuota. Activa `app.careers_sweep_scan` solo en esta transacción y devuelve ids de
   * empresa, nunca filas. El trabajo va después, empresa por empresa (asOrg).
   */
  async careersSweepOrgs(now: Date, limit: number): Promise<string[]> {
    return tenantStorage.run({ crossTenant: true }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, {});
        await tx.$executeRaw`SELECT set_config('app.careers_sweep_scan', 'on', true)`;
        const rows = await tx.$queryRaw<{ organizationId: string }[]>`
          SELECT DISTINCT "organizationId"::text AS "organizationId" FROM "Application"
          WHERE ("status" = 'PENDING_CONFIRMATION' AND "confirmExpiresAt" < ${now})
             OR "profileDeferred"
          ORDER BY 1 LIMIT ${limit}::int`;
        return rows.map((r) => r.organizationId).filter((id) => UUID.test(id));
      }),
    );
  }

  /**
   * Retención de las métricas de careers: borra, entre empresas, los contadores con día anterior a
   * `cutoff` (YYYY-MM-DD). Activa `app.careers_metrics_purge_scan` solo en esta transacción; la
   * política deja ver y borrar únicamente filas más viejas que la retención. Devuelve un conteo.
   */
  async purgeCareersMetrics(cutoff: string): Promise<number> {
    return tenantStorage.run({ crossTenant: true }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, {});
        await tx.$executeRaw`SELECT set_config('app.careers_metrics_purge_scan', 'on', true)`;
        return tx.$executeRaw`DELETE FROM "CareersMetric" WHERE "day" < ${cutoff}::date`;
      }),
    );
  }

  // ---------- Cuentas de candidato ----------

  /**
   * Transacción de la cuenta de candidato autenticada: RLS solo deja ver sus filas (cuenta,
   * refresh tokens y aplicaciones hechas con ella). Sin empresa en contexto: ninguna tabla de una
   * empresa es visible salvo esas aplicaciones, en solo lectura. El id sale del JWT verificado.
   */
  async candidateAccount<T>(accountId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!UUID.test(accountId)) throw new TenantContextError('*', 'transaction');
    return tenantStorage.run({ crossTenant: true, candidateAccountId: accountId }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, { candidateAccountId: accountId });
        return fn(tx);
      }),
    );
  }

  /**
   * Flujos de entrada del candidato que empiezan sin contexto (link mágico, Google, refresh). Como
   * authFlow, pero con las llaves de búsqueda propias del reino de candidatos.
   */
  async candidateAuthFlow<T>(fn: (tx: Tx, ctx: DbContextHandle) => Promise<T>): Promise<T> {
    return this.authFlow(fn);
  }

  /**
   * Aplicaciones como invitado que se pueden vincular a una cuenta: las del correo VERIFICADO
   * (normalizado), ya confirmadas por correo y sin cuenta, en cualquier empresa. Única consulta que
   * cruza empresas para esto: fija `app.candidate_link_email` solo en esta transacción (la política
   * application_candidate_link_scan solo deja ver esas filas, en solo lectura) y devuelve ids, nunca
   * más columnas. El vínculo va después, empresa por empresa (asOrg).
   */
  async guestApplicationsForEmail(
    verifiedEmail: string,
    limit = 200,
  ): Promise<{ id: string; organizationId: string }[]> {
    const email = verifiedEmail.trim().toLowerCase();
    if (email.length < 3 || email.length > 254 || !email.includes('@')) return [];
    return tenantStorage.run({ crossTenant: true }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, {});
        await tx.$executeRaw`SELECT set_config('app.candidate_link_email', ${email}, true)`;
        const rows = await tx.$queryRaw<{ id: string; organizationId: string }[]>`
          SELECT "id"::text AS "id", "organizationId"::text AS "organizationId" FROM "Application"
          WHERE lower(btrim("email")) = ${email}
            AND "candidateAccountId" IS NULL
            AND "confirmedAt" IS NOT NULL
            AND "status" <> 'PENDING_CONFIRMATION'
          ORDER BY "createdAt" LIMIT ${limit}::int`;
        return rows.filter((r) => UUID.test(r.id) && UUID.test(r.organizationId));
      }),
    );
  }

  /**
   * Reserva atómica de un "Importar desde CV" ANTES de llamar a la IA. Bajo un advisory lock de
   * transacción (todas las réplicas comparten la base), cuenta las reservas del día en total y de
   * la persona (hash del correo verificado) y, si hay cupo, inserta la suya. Dos solicitudes a la
   * vez se serializan: no pueden pasar juntas el mismo tope. Segunda defensa: las filas de AiCall
   * del día (intentos, incluidos los fallidos) tampoco pueden pasar el tope global.
   * Activa `app.candidate_import_scan` y `app.ai_budget_scan` solo en esta transacción.
   */
  async reserveCandidateImport(input: {
    emailHash: string;
    since: Date;
    task: string;
    perDay: number;
    perPerson: number;
  }): Promise<boolean> {
    return tenantStorage.run({ crossTenant: true }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, {});
        await tx.$executeRaw`SELECT set_config('app.candidate_import_scan', 'on', true)`;
        await tx.$executeRaw`SELECT set_config('app.ai_budget_scan', 'on', true)`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${CANDIDATE_IMPORT_LOCK}))`;
        const since = { gte: input.since };
        const total = await tx.candidateImportReservation.count({ where: { createdAt: since } });
        if (total >= input.perDay) return false;
        const mine = await tx.candidateImportReservation.count({
          where: { emailHash: input.emailHash, createdAt: since },
        });
        if (mine >= input.perPerson) return false;
        const attempts = await tx.aiCall.count({
          where: { organizationId: null, task: input.task, createdAt: since },
        });
        if (attempts >= input.perDay) return false;
        await tx.candidateImportReservation.create({ data: { emailHash: input.emailHash } });
        return true;
      }),
    );
  }

  /**
   * Barrido del reino de candidatos: borra links mágicos y refresh tokens vencidos. Activa
   * `app.candidate_sweep_scan` solo en esta transacción (la política solo deja ver vencidos).
   */
  async sweepCandidateAuth(): Promise<{ links: number; tokens: number }> {
    return tenantStorage.run({ crossTenant: true }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, {});
        await tx.$executeRaw`SELECT set_config('app.candidate_sweep_scan', 'on', true)`;
        const now = new Date();
        const links = await tx.candidateMagicLink.deleteMany({ where: { expiresAt: { lt: now } } });
        const tokens = await tx.candidateRefreshToken.deleteMany({
          where: { expiresAt: { lt: now } },
        });
        // Reservas de importación de hace más de dos días (la política no deja ver las recientes).
        await tx.candidateImportReservation.deleteMany({
          where: { createdAt: { lt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000) } },
        });
        return { links: links.count, tokens: tokens.count };
      }),
    );
  }

  /**
   * Transacción para flujos de autenticación que empiezan sin contexto (registro, login, refresh,
   * invitaciones). El filtro de la extensión no aplica; RLS sí, y solo ve lo que permita el
   * contexto que el flujo va fijando con `ctx.set` a medida que verifica cada dato.
   */
  async authFlow<T>(fn: (tx: Tx, ctx: DbContextHandle) => Promise<T>): Promise<T> {
    const ctx: DbContext = {};
    return tenantStorage.run({ crossTenant: true }, () =>
      this.client.$transaction(async (tx) => {
        await applyContext(tx, ctx);
        return fn(tx, {
          set: async (patch) => {
            Object.assign(ctx, patch);
            await applyContext(tx, ctx);
          },
        });
      }),
    );
  }
}
