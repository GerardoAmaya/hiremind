import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  oauthProviderSchema,
  PLATFORM_RECENT_ACTIVITY_MAX,
  PLATFORM_USER_MEMBERSHIPS_MAX,
  roleSchema,
  type OAuthProvider,
  type PlatformUserDetail,
  type PlatformUserList,
  type PlatformUserListItem,
  type PlatformUserListQuery,
  type PlatformUserMembership,
} from '@hiremind/shared';
import { conflict, notFound } from '../common/api-error.js';
import { Prisma, type PrismaClient } from '../generated/prisma/client.js';
import { likePattern, PlatformAdminService } from './platform-admin.service.js';
import { PlatformDbService } from './platform-db.service.js';

/*
 * F8 · Personas: cuentas con acceso a la plataforma. Mismo modelo que el resto del panel: rol
 * `hiremind_platform` con privilegios por columna (nunca passwordHash, tokens ni el `sub` de
 * Google), $queryRaw de plantilla (parametrizado) y orden desde una lista blanca de fragmentos.
 * Sin suplantación: suspender solo corta el acceso y revoca sesiones.
 */

type Db = Pick<PrismaClient, '$queryRaw' | '$executeRaw'>;

interface UserRow {
  id: string;
  name: string;
  email: string;
  createdAt: Date;
  isPlatformAdmin: boolean;
  suspendedAt: Date | null;
  suspendedReason: string | null;
  hasPassword: boolean;
  lastActiveAt: Date | null;
  activeSessions: number;
}

interface MembershipRow {
  userId: string;
  role: string;
  createdAt: Date;
  orgId: string;
  orgName: string;
  isDemo: boolean;
  orgSuspendedAt: Date | null;
}

const ORDER_BY: Record<PlatformUserListQuery['sort'], Record<'asc' | 'desc', Prisma.Sql>> = {
  createdAt: {
    asc: Prisma.sql`ORDER BY u."createdAt" ASC, u."id" ASC`,
    desc: Prisma.sql`ORDER BY u."createdAt" DESC, u."id" DESC`,
  },
  name: {
    asc: Prisma.sql`ORDER BY lower(u."name") ASC, u."id" ASC`,
    desc: Prisma.sql`ORDER BY lower(u."name") DESC, u."id" DESC`,
  },
  lastActiveAt: {
    asc: Prisma.sql`ORDER BY rt.last ASC NULLS FIRST, u."id" ASC`,
    desc: Prisma.sql`ORDER BY rt.last DESC NULLS LAST, u."id" DESC`,
  },
};

/**
 * Por defecto no se listan las cuentas que SOLO pertenecen a empresas demo efímeras (las crea el
 * demo público y se borran con la empresa). Una cuenta sin membresías sí aparece.
 */
const NOT_DEMO_ONLY = Prisma.sql`(
  EXISTS (SELECT 1 FROM "Membership" m JOIN "Organization" o ON o."id" = m."organizationId"
    WHERE m."userId" = u."id" AND NOT o."isDemo")
  OR NOT EXISTS (SELECT 1 FROM "Membership" m WHERE m."userId" = u."id"))`;

function whereOf(conditions: Prisma.Sql[]): Prisma.Sql {
  return conditions.length === 0
    ? Prisma.empty
    : Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
}

@Injectable()
export class PlatformUsersService {
  constructor(
    private readonly platform: PlatformDbService,
    private readonly admin: PlatformAdminService,
  ) {}

  private get db(): PrismaClient {
    return this.platform.client;
  }

  private userRows(
    db: Db,
    where: Prisma.Sql,
    order: Prisma.Sql,
    limit: number,
    offset: number,
  ): Promise<UserRow[]> {
    return db.$queryRaw<UserRow[]>`
      SELECT u."id"::text AS "id", u."name", u."email", u."createdAt", u."isPlatformAdmin",
        u."suspendedAt", u."suspendedReason", u."hasPassword",
        rt.last AS "lastActiveAt", rt.active AS "activeSessions"
      FROM "User" u
      LEFT JOIN LATERAL (
        SELECT max(r."createdAt") AS last,
          (count(*) FILTER (WHERE r."revokedAt" IS NULL AND r."expiresAt" > now()))::int AS active
        FROM "RefreshToken" r WHERE r."userId" = u."id"
      ) rt ON true
      ${where}
      ${order}
      LIMIT ${limit}::int OFFSET ${offset}::int`;
  }

  /** Membresías y proveedores de las cuentas de la página (dos consultas, no N). */
  private async enrich(db: Db, rows: UserRow[]): Promise<PlatformUserListItem[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const memberships = await db.$queryRaw<MembershipRow[]>`
      SELECT m."userId"::text AS "userId", m."role"::text AS "role", m."createdAt",
        o."id"::text AS "orgId", o."name" AS "orgName", o."isDemo", o."suspendedAt" AS "orgSuspendedAt"
      FROM "Membership" m JOIN "Organization" o ON o."id" = m."organizationId"
      WHERE m."userId" = ANY(${ids}::uuid[])
      ORDER BY m."createdAt" ASC, m."id" ASC`;
    const identities = await db.$queryRaw<{ userId: string; provider: string }[]>`
      SELECT i."userId"::text AS "userId", i."provider"::text AS "provider"
      FROM "OAuthIdentity" i WHERE i."userId" = ANY(${ids}::uuid[])
      ORDER BY i."provider"`;

    const byUser = new Map<string, PlatformUserMembership[]>();
    for (const m of memberships) {
      const role = roleSchema.safeParse(m.role);
      if (!role.success) continue;
      const list = byUser.get(m.userId) ?? [];
      if (list.length >= PLATFORM_USER_MEMBERSHIPS_MAX) continue;
      list.push({
        organization: {
          id: m.orgId,
          name: m.orgName,
          isDemo: m.isDemo,
          status: m.orgSuspendedAt === null ? 'ACTIVE' : 'SUSPENDED',
        },
        role: role.data,
        createdAt: m.createdAt.toISOString(),
      });
      byUser.set(m.userId, list);
    }
    const providers = new Map<string, OAuthProvider[]>();
    for (const i of identities) {
      const provider = oauthProviderSchema.safeParse(i.provider);
      if (!provider.success) continue;
      providers.set(i.userId, [...(providers.get(i.userId) ?? []), provider.data]);
    }

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      createdAt: r.createdAt.toISOString(),
      lastActiveAt: r.lastActiveAt?.toISOString() ?? null,
      activeSessions: r.activeSessions,
      authMethods: { password: r.hasPassword, providers: providers.get(r.id) ?? [] },
      memberships: byUser.get(r.id) ?? [],
      isPlatformAdmin: r.isPlatformAdmin,
      status: r.suspendedAt === null ? 'ACTIVE' : 'SUSPENDED',
      suspendedAt: r.suspendedAt?.toISOString() ?? null,
    }));
  }

  async listUsers(query: PlatformUserListQuery): Promise<PlatformUserList> {
    const scope: Prisma.Sql[] = query.includeDemo === true ? [] : [NOT_DEMO_ONLY];
    const conditions = [...scope];
    if (query.status === 'ACTIVE') conditions.push(Prisma.sql`u."suspendedAt" IS NULL`);
    if (query.status === 'SUSPENDED') conditions.push(Prisma.sql`u."suspendedAt" IS NOT NULL`);
    if (query.platformAdmin !== undefined) {
      conditions.push(Prisma.sql`u."isPlatformAdmin" = ${query.platformAdmin}`);
    }
    if (query.q !== undefined && query.q.length > 0) {
      const pattern = likePattern(query.q);
      conditions.push(Prisma.sql`(u."name" ILIKE ${pattern} OR u."email" ILIKE ${pattern})`);
    }
    const where = whereOf(conditions);
    const [totalRow] = await this.db.$queryRaw<{ total: number }[]>`
      SELECT count(*)::int AS total FROM "User" u ${where}`;
    const [counts] = await this.db.$queryRaw<
      { total: number; active: number; suspended: number; admins: number }[]
    >`
      SELECT count(*)::int AS total,
        (count(*) FILTER (WHERE u."suspendedAt" IS NULL))::int AS active,
        (count(*) FILTER (WHERE u."suspendedAt" IS NOT NULL))::int AS suspended,
        (count(*) FILTER (WHERE u."isPlatformAdmin"))::int AS admins
      FROM "User" u ${whereOf(scope)}`;
    const rows = await this.userRows(
      this.db,
      where,
      ORDER_BY[query.sort][query.order],
      query.pageSize,
      (query.page - 1) * query.pageSize,
    );
    return {
      items: await this.enrich(this.db, rows),
      page: query.page,
      pageSize: query.pageSize,
      total: totalRow?.total ?? 0,
      counts: {
        total: counts?.total ?? 0,
        active: counts?.active ?? 0,
        suspended: counts?.suspended ?? 0,
        platformAdmins: counts?.admins ?? 0,
      },
    };
  }

  async userDetail(userId: string): Promise<PlatformUserDetail> {
    const db = this.db;
    const [row] = await this.userRows(
      db,
      Prisma.sql`WHERE u."id" = ${userId}::uuid`,
      Prisma.empty,
      1,
      0,
    );
    if (row === undefined) throw notFound();
    const [item] = await this.enrich(db, [row]);
    if (item === undefined) throw notFound();
    const audit = await this.admin.auditEntries(db, {
      userId,
      page: 1,
      pageSize: PLATFORM_RECENT_ACTIVITY_MAX,
    });
    return { user: { ...item, suspendedReason: row.suspendedReason }, platformAudit: audit.items };
  }

  // -------------------------------------------------------------------------------------------
  // Suspender / reactivar (motivo obligatorio, auditado en la plataforma y en cada empresa)
  // -------------------------------------------------------------------------------------------

  /**
   * Bloquea la fila de la cuenta. Antes valida las reglas: ni la propia cuenta ni otro admin de la
   * plataforma (la bandera solo se da por CLI). La política RLS de UPDATE repite esta regla.
   */
  private async lockTarget(tx: Db, userId: string, actorId: string) {
    if (userId === actorId) throw conflict('Admins cannot suspend their own account');
    const [target] = await tx.$queryRaw<{ isPlatformAdmin: boolean }[]>`
      SELECT "isPlatformAdmin" FROM "User" WHERE "id" = ${userId}::uuid`;
    if (target === undefined) throw notFound();
    if (target.isPlatformAdmin) throw conflict('Platform admins cannot be suspended');
    const [locked] = await tx.$queryRaw<{ suspendedAt: Date | null }[]>`
      SELECT "suspendedAt" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
    if (locked === undefined) throw notFound();
    return locked;
  }

  /**
   * Detalle completo (motivo, antes, después) en PlatformAuditLog y una entrada mínima
   * `platform.user.*` en el AuditLog de cada empresa de la cuenta (transparencia hacia la empresa).
   */
  private async record(
    tx: Db,
    input: {
      userId: string;
      actorId: string;
      action: 'platform.user.suspended' | 'platform.user.reactivated';
      reason: string;
      before: Record<string, string | number | boolean | null>;
      after: Record<string, string | number | boolean | null>;
    },
  ): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO "PlatformAuditLog" ("id", "organizationId", "actorId", "targetUserId", "action", "reason", "before", "after")
      VALUES (${randomUUID()}::uuid, NULL, ${input.actorId}::uuid, ${input.userId}::uuid, ${input.action},
        ${input.reason}, ${JSON.stringify(input.before)}::jsonb, ${JSON.stringify(input.after)}::jsonb)`;
    await tx.$executeRaw`
      INSERT INTO "AuditLog" ("id", "organizationId", "actorId", "action", "targetType", "targetId", "after")
      SELECT gen_random_uuid(), m."organizationId", ${input.actorId}::uuid, ${input.action}, 'User',
        ${input.userId}, ${JSON.stringify({ status: input.after.status ?? null })}::jsonb
      FROM "Membership" m WHERE m."userId" = ${input.userId}::uuid`;
  }

  async suspend(userId: string, actorId: string, reason: string): Promise<PlatformUserDetail> {
    await this.db.$transaction(async (tx) => {
      const target = await this.lockTarget(tx, userId, actorId);
      if (target.suspendedAt !== null) throw conflict('Account is already suspended');
      await tx.$executeRaw`
        UPDATE "User" SET "suspendedAt" = now(), "suspendedReason" = ${reason}, "updatedAt" = now()
        WHERE "id" = ${userId}::uuid`;
      // Cierra todas sus sesiones al instante: ningún refresh token vuelve a rotar.
      const revoked = await tx.$executeRaw`
        UPDATE "RefreshToken" SET "revokedAt" = now()
        WHERE "userId" = ${userId}::uuid AND "revokedAt" IS NULL`;
      await this.record(tx, {
        userId,
        actorId,
        action: 'platform.user.suspended',
        reason,
        // Sesiones abiertas (refresh tokens sin revocar) antes y después: el antes/después lo muestra.
        before: { status: 'ACTIVE', openSessions: revoked },
        after: { status: 'SUSPENDED', openSessions: 0 },
      });
    });
    return this.userDetail(userId);
  }

  async reactivate(userId: string, actorId: string, reason: string): Promise<PlatformUserDetail> {
    await this.db.$transaction(async (tx) => {
      const target = await this.lockTarget(tx, userId, actorId);
      if (target.suspendedAt === null) throw conflict('Account is not suspended');
      await tx.$executeRaw`
        UPDATE "User" SET "suspendedAt" = NULL, "suspendedReason" = NULL, "updatedAt" = now()
        WHERE "id" = ${userId}::uuid`;
      await this.record(tx, {
        userId,
        actorId,
        action: 'platform.user.reactivated',
        reason,
        before: { status: 'SUSPENDED' },
        after: { status: 'ACTIVE' },
      });
    });
    return this.userDetail(userId);
  }
}
