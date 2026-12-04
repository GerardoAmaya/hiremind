import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  AcceptInvitationRequest,
  ApiEnv,
  CreateInvitationRequest,
  InvitationPreview,
  InvitationResponse,
  Locale,
  Role,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import { isUniqueViolation } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/guards.js';
import { PasswordService } from '../auth/password.service.js';
import { type IssuedSession, SessionService } from '../auth/session.service.js';
import { generateOpaqueToken, hashToken, opaqueTokenSchema } from '../auth/token.service.js';
import { conflict, invalidCredentials, notFound } from '../common/api-error.js';
import { API_ENV } from '../config.js';
import { DbService, type DbContextHandle, type Tx } from '../db/db.service.js';
import type { Invitation } from '../generated/prisma/client.js';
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
    await this.sendEmail({
      to: invitation.email,
      language,
      organizationName,
      role: invitation.role,
      token,
      expiresAt,
    });

    return {
      invitation: { ...invitation, expiresAt: invitation.expiresAt.toISOString() },
      token,
    };
  }

  /**
   * Correo de la invitación con el link de un solo uso. Lo usan la empresa y el panel de la
   * plataforma (F8). Un fallo del SMTP se registra sin datos y no revierte nada: se puede reenviar.
   */
  async sendEmail(input: {
    to: string;
    language: Locale;
    organizationName: string;
    role: Role;
    token: string;
    expiresAt: Date;
    recipientName?: string | undefined;
  }): Promise<void> {
    try {
      await this.email.send(
        teamInvitationEmail({
          to: input.to,
          language: input.language,
          organizationName: input.organizationName,
          role: input.role,
          link: `${this.env.WEB_BASE_URL}/invite/${input.token}`,
          expiresAt: input.expiresAt,
          recipientName: input.recipientName,
        }),
      );
    } catch (error) {
      this.logger.error(
        `Invitation email failed (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
    }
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
  /**
   * Busca y reclama (un solo uso) la invitación dentro de la transacción en curso. Deja en el
   * contexto RLS la empresa de la invitación. Lanza 404 si no existe, venció o ya se usó; si la
   * transacción falla después, el reclamo se revierte y el token sigue sin usar.
   */
  async claim(tx: Tx, ctx: DbContextHandle, rawToken: string, now: Date): Promise<Invitation> {
    const parsed = opaqueTokenSchema.safeParse(rawToken);
    if (!parsed.success) throw invitationNotFound();
    const tokenHash = hashToken(parsed.data);
    await ctx.set({ lookupHash: tokenHash });
    const invitation = await tx.invitation.findUnique({ where: { tokenHash } });
    if (invitation === null || invitation.acceptedAt !== null || invitation.expiresAt <= now) {
      throw invitationNotFound();
    }
    await ctx.set({ lookupHash: undefined, orgId: invitation.organizationId });

    // Reclamo atómico del token: dos aceptaciones simultáneas no pueden ganar ambas.
    const claimed = await tx.invitation.updateMany({
      where: { id: invitation.id, acceptedAt: null },
      data: { acceptedAt: now },
    });
    if (claimed.count !== 1) throw invitationNotFound();
    return invitation;
  }

  /** Crea la membresía de la invitación ya reclamada y la registra en la bitácora. */
  async join(
    tx: Tx,
    invitation: Invitation,
    userId: string,
    via: 'password' | 'google',
  ): Promise<void> {
    await tx.membership.create({
      data: { organizationId: invitation.organizationId, userId, role: invitation.role },
    });
    await audit(tx, {
      organizationId: invitation.organizationId,
      actorId: userId,
      action: 'invitation.accepted',
      targetType: 'Invitation',
      targetId: invitation.id,
      after: { userId, role: invitation.role, via },
    });
  }

  /**
   * Acepta la invitación (un solo uso). Si el email ya tiene cuenta, la contraseña debe ser la
   * suya y se agrega la membresía; si no, se crea la cuenta con el nombre y la contraseña dados.
   */
  async accept(input: AcceptInvitationRequest): Promise<IssuedSession> {
    const now = new Date();
    try {
      return await this.db.authFlow(async (tx, ctx) => {
        const invitation = await this.claim(tx, ctx, input.token, now);
        const orgId = invitation.organizationId;
        await ctx.set({ lookupEmail: invitation.email });

        const existing = await tx.user.findUnique({
          where: { email: invitation.email },
          select: { id: true, passwordHash: true },
        });
        let userId: string;
        if (existing !== null) {
          // Cualquier error lanza y revierte la transacción: el token sigue sin usar.
          // Una cuenta solo con Google no tiene contraseña: mismo error genérico y mismo tiempo.
          const valid =
            existing.passwordHash === null
              ? await this.passwords.verifyDummy(input.password)
              : await this.passwords.verify(existing.passwordHash, input.password);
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

        await this.join(tx, invitation, userId, 'password');
        return this.sessions.issue(tx, { userId, orgId });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('This person is already a member');
      throw error;
    }
  }
}
