import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  AcceptInvitationRequest,
  ApiEnv,
  CreateInvitationRequest,
  InvitationPreview,
  InvitationResponse,
  Locale,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import { isUniqueViolation } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/guards.js';
import { PasswordService } from '../auth/password.service.js';
import { type IssuedSession, SessionService } from '../auth/session.service.js';
import { generateOpaqueToken, hashToken, opaqueTokenSchema } from '../auth/token.service.js';
import { conflict, invalidCredentials, notFound } from '../common/api-error.js';
import { API_ENV } from '../config.js';
import { DbService } from '../db/db.service.js';
import { EmailService } from '../email/email.service.js';
import { teamInvitationEmail } from '../email/templates.js';

export const INVITATION_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface CreatedInvitation {
  invitation: InvitationResponse;
  /** Token en claro: solo existe en memoria para entregarlo por correo (y en dev, en la respuesta). */
  token: string;
}

const invitationNotFound = () => notFound('Invitation not found or expired');

@Injectable()
export class InvitationsService {
  private readonly logger = new Logger('Invitations');

  constructor(
    private readonly db: DbService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly email: EmailService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** Solo OWNER (lo exige el guard). La empresa sale del contexto verificado, nunca del cliente. */
  async create(auth: AuthContext, input: CreateInvitationRequest): Promise<CreatedInvitation> {
    const token = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + INVITATION_TTL_SECONDS * 1000);

    const { invitation, organizationName, language } = await this.db.tenant(async (tx) => {
      const member = await tx.membership.findFirst({
        where: { user: { email: input.email } },
        select: { id: true },
      });
      if (member !== null) throw conflict('This person is already a member');

      // Una invitación vigente por email: la nueva reemplaza a la anterior.
      await tx.invitation.deleteMany({ where: { email: input.email, acceptedAt: null } });
      const created = await tx.invitation.create({
        data: {
          organizationId: auth.orgId,
          email: input.email,
          role: input.role,
          tokenHash: hashToken(token),
          invitedById: auth.userId,
          expiresAt,
        },
        select: { id: true, email: true, role: true, expiresAt: true },
      });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'invitation.created',
        targetType: 'Invitation',
        targetId: created.id,
        after: { email: created.email, role: created.role },
      });
      const organization = await tx.organization.findUniqueOrThrow({
        where: { id: auth.orgId },
        select: { name: true },
      });
      const inviter = await tx.user.findUnique({
        where: { id: auth.userId },
        select: { locale: true },
      });
      const locale: Locale = inviter?.locale ?? 'es';
      return { invitation: created, organizationName: organization.name, language: locale };
    });

    // Después de confirmar: si el SMTP falla, el OWNER puede volver a invitar (reemplaza la anterior).
    try {
      await this.email.send(
        teamInvitationEmail({
          to: invitation.email,
          language,
          organizationName,
          role: invitation.role,
          link: `${this.env.WEB_BASE_URL}/invite/${token}`,
          expiresAt,
        }),
      );
    } catch (error) {
      this.logger.error(
        `Invitation email failed (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
    }

    return {
      invitation: { ...invitation, expiresAt: invitation.expiresAt.toISOString() },
      token,
    };
  }

  /** Vista previa pública: solo con el token exacto, vigente y sin usar. */
  async preview(rawToken: string): Promise<InvitationPreview> {
    const parsed = opaqueTokenSchema.safeParse(rawToken);
    if (!parsed.success) throw invitationNotFound();
    const tokenHash = hashToken(parsed.data);

    return this.db.authFlow(async (tx, ctx) => {
      await ctx.set({ lookupHash: tokenHash });
      const invitation = await tx.invitation.findUnique({ where: { tokenHash } });
      if (
        invitation === null ||
        invitation.acceptedAt !== null ||
        invitation.expiresAt <= new Date()
      ) {
        throw invitationNotFound();
      }
      await ctx.set({ lookupHash: undefined, orgId: invitation.organizationId });
      const organization = await tx.organization.findUnique({
        where: { id: invitation.organizationId },
        select: { name: true },
      });
      if (organization === null) throw invitationNotFound();
      return {
        email: invitation.email,
        role: invitation.role,
        organizationName: organization.name,
      };
    });
  }

  /**
   * Acepta la invitación (un solo uso). Si el email ya tiene cuenta, la contraseña debe ser la
   * suya y se agrega la membresía; si no, se crea la cuenta con el nombre y la contraseña dados.
   */
  async accept(input: AcceptInvitationRequest): Promise<IssuedSession> {
    const parsed = opaqueTokenSchema.safeParse(input.token);
    if (!parsed.success) throw invitationNotFound();
    const tokenHash = hashToken(parsed.data);
    const now = new Date();

    try {
      return await this.db.authFlow(async (tx, ctx) => {
        await ctx.set({ lookupHash: tokenHash });
        const invitation = await tx.invitation.findUnique({ where: { tokenHash } });
        if (invitation === null || invitation.acceptedAt !== null || invitation.expiresAt <= now) {
          throw invitationNotFound();
        }
        const orgId = invitation.organizationId;
        await ctx.set({ lookupHash: undefined, orgId, lookupEmail: invitation.email });

        // Reclamo atómico del token: dos aceptaciones simultáneas no pueden ganar ambas.
        const claimed = await tx.invitation.updateMany({
          where: { id: invitation.id, acceptedAt: null },
          data: { acceptedAt: now },
        });
        if (claimed.count !== 1) throw invitationNotFound();

        const existing = await tx.user.findUnique({
          where: { email: invitation.email },
          select: { id: true, passwordHash: true },
        });
        let userId: string;
        if (existing !== null) {
          // Cualquier error lanza y revierte la transacción: el token sigue sin usar.
          const valid = await this.passwords.verify(existing.passwordHash, input.password);
          if (!valid) throw invalidCredentials();
          userId = existing.id;
          await ctx.set({ lookupEmail: undefined, userId });
        } else {
          userId = randomUUID();
          await ctx.set({ lookupEmail: undefined, userId });
          await tx.user.create({
            data: {
              id: userId,
              email: invitation.email,
              passwordHash: await this.passwords.hash(input.password),
              name: input.name,
            },
          });
        }

        await tx.membership.create({
          data: { organizationId: orgId, userId, role: invitation.role },
        });
        await audit(tx, {
          organizationId: orgId,
          actorId: userId,
          action: 'invitation.accepted',
          targetType: 'Invitation',
          targetId: invitation.id,
          after: { userId, role: invitation.role },
        });
        return this.sessions.issue(tx, { userId, orgId });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('This person is already a member');
      throw error;
    }
  }
}
