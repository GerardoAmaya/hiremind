import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { PlatformCreateOrg, PlatformInvite, PlatformOrgDetail } from '@hiremind/shared';
import { slugify } from '../auth/auth.service.js';
import { generateOpaqueToken, hashToken } from '../auth/token.service.js';
import { conflict, demoFeatureDisabled, notFound } from '../common/api-error.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { INVITATION_TTL_SECONDS, InvitationsService } from '../invitations/invitations.service.js';
import { PlatformAdminService } from './platform-admin.service.js';
import { PlatformDbService } from './platform-db.service.js';

/*
 * F8 · Alta de empresas e invitaciones desde el panel. Mismo modelo que la invitación de equipo
 * (token opaco de un solo uso guardado como SHA-256, vence en 7 días, correo con el link) pero
 * escrito con el rol `hiremind_platform` (privilegios por columna y RLS explícita). Nunca crea
 * usuarios, contraseñas ni sesiones, ni suplanta a nadie: la persona acepta la invitación ella
 * misma (con contraseña o con Google) por el flujo de siempre.
 */

type Db = Pick<PrismaClient, '$queryRaw' | '$executeRaw'>;

interface Issued {
  invitationId: string;
  token: string;
  expiresAt: Date;
}

@Injectable()
export class PlatformInvitationsService {
  constructor(
    private readonly platform: PlatformDbService,
    private readonly admin: PlatformAdminService,
    private readonly invitations: InvitationsService,
  ) {}

  private get db(): PrismaClient {
    return this.platform.client;
  }

  /**
   * Crea la invitación pendiente (reemplaza otra pendiente para el mismo correo en esa empresa,
   * como en la empresa). 409 si ya es miembro.
   */
  private async issue(
    tx: Db,
    orgId: string,
    actorId: string,
    input: Pick<PlatformInvite, 'email' | 'role'>,
  ): Promise<Issued> {
    const [member] = await tx.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM "Membership" m JOIN "User" u ON u."id" = m."userId"
      WHERE m."organizationId" = ${orgId}::uuid AND u."email" = ${input.email}`;
    if ((member?.n ?? 0) > 0) throw conflict('This person is already a member');
    await tx.$executeRaw`
      DELETE FROM "Invitation"
      WHERE "organizationId" = ${orgId}::uuid AND "email" = ${input.email} AND "acceptedAt" IS NULL`;
    const token = generateOpaqueToken();
    const invitationId = randomUUID();
    const expiresAt = new Date(Date.now() + INVITATION_TTL_SECONDS * 1000);
    await tx.$executeRaw`
      INSERT INTO "Invitation" ("id", "organizationId", "email", "role", "tokenHash", "invitedById", "expiresAt")
      VALUES (${invitationId}::uuid, ${orgId}::uuid, ${input.email}, ${input.role}::"Role",
        ${hashToken(token)}, ${actorId}::uuid, ${expiresAt})`;
    return { invitationId, token, expiresAt };
  }

  /** Bitácora: detalle en la plataforma y entrada mínima `platform.*` en la empresa. */
  private async record(
    tx: Db,
    input: {
      orgId: string;
      actorId: string;
      action: 'platform.org.created' | 'platform.invitation.created';
      targetType: 'Organization' | 'Invitation';
      targetId: string;
      after: Record<string, string | number | boolean | null>;
    },
  ): Promise<void> {
    const after = JSON.stringify(input.after);
    await tx.$executeRaw`
      INSERT INTO "PlatformAuditLog" ("id", "organizationId", "actorId", "action", "after")
      VALUES (${randomUUID()}::uuid, ${input.orgId}::uuid, ${input.actorId}::uuid, ${input.action},
        ${after}::jsonb)`;
    await tx.$executeRaw`
      INSERT INTO "AuditLog" ("id", "organizationId", "actorId", "action", "targetType", "targetId", "after")
      VALUES (${randomUUID()}::uuid, ${input.orgId}::uuid, ${input.actorId}::uuid, ${input.action},
        ${input.targetType}, ${input.targetId}, ${after}::jsonb)`;
  }

  /** Empresa nueva (sin miembros) + invitación OWNER para la persona indicada. */
  async createOrg(actorId: string, body: PlatformCreateOrg): Promise<PlatformOrgDetail> {
    const orgId = randomUUID();
    const slug = slugify(body.organizationName);
    const issued = await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO "Organization" ("id", "name", "slug", "updatedAt")
        VALUES (${orgId}::uuid, ${body.organizationName}, ${slug}, now())`;
      const invitation = await this.issue(tx, orgId, actorId, {
        email: body.owner.email,
        role: 'OWNER',
      });
      await this.record(tx, {
        orgId,
        actorId,
        action: 'platform.org.created',
        targetType: 'Organization',
        targetId: orgId,
        after: { name: body.organizationName, slug },
      });
      await this.record(tx, {
        orgId,
        actorId,
        action: 'platform.invitation.created',
        targetType: 'Invitation',
        targetId: invitation.invitationId,
        after: { email: body.owner.email, role: 'OWNER' },
      });
      return invitation;
    });
    // Después de confirmar (como en la empresa): un fallo del SMTP no deshace el alta.
    await this.invitations.sendEmail({
      to: body.owner.email,
      language: body.owner.locale,
      organizationName: body.organizationName,
      role: 'OWNER',
      token: issued.token,
      expiresAt: issued.expiresAt,
      recipientName: body.owner.name,
    });
    return this.admin.orgDetail(orgId);
  }

  /** Invita a una persona a una empresa existente (OWNER o RECRUITER). */
  async invite(orgId: string, actorId: string, body: PlatformInvite): Promise<PlatformOrgDetail> {
    const { issued, organizationName } = await this.db.$transaction(async (tx) => {
      const [org] = await tx.$queryRaw<
        { name: string; isDemo: boolean; suspendedAt: Date | null }[]
      >`
        SELECT "name", "isDemo", "suspendedAt" FROM "Organization" WHERE "id" = ${orgId}::uuid`;
      if (org === undefined) throw notFound();
      // Una demo es efímera y de un visitante anónimo: no se invita a nadie real.
      if (org.isDemo) throw demoFeatureDisabled();
      if (org.suspendedAt !== null) throw conflict('Organization is suspended');
      const invitation = await this.issue(tx, orgId, actorId, body);
      await this.record(tx, {
        orgId,
        actorId,
        action: 'platform.invitation.created',
        targetType: 'Invitation',
        targetId: invitation.invitationId,
        after: { email: body.email, role: body.role },
      });
      return { issued: invitation, organizationName: org.name };
    });
    await this.invitations.sendEmail({
      to: body.email,
      language: body.locale,
      organizationName,
      role: body.role,
      token: issued.token,
      expiresAt: issued.expiresAt,
      recipientName: body.name,
    });
    return this.admin.orgDetail(orgId);
  }
}
