import { Injectable, Logger } from '@nestjs/common';
import { audit } from '../audit/audit.js';
import { normalizeEmail } from '../common/normalize-email.js';
import { DbService } from '../db/db.service.js';

const errorName = (error: unknown) => (error instanceof Error ? error.name : 'UnknownError');

// Re-exportado: los servicios de la cuenta ya lo importan desde aquí.
export { normalizeEmail };

/**
 * Vincula a la cuenta de candidato las aplicaciones que la persona hizo como invitado con el MISMO
 * correo, para que aparezcan en "Mis aplicaciones". Reglas:
 *  - solo con un correo verificado (el de la cuenta: Google con email_verified o link mágico);
 *  - solo aplicaciones confirmadas por correo (nunca PENDING_CONFIRMATION);
 *  - nunca se roba una aplicación ya vinculada a otra cuenta (escritura condicionada a NULL);
 *  - idempotente: repetirlo no cambia nada.
 * Buscar cruza empresas con una consulta propia que solo devuelve ids; escribir va empresa por
 * empresa con RLS de esa empresa. Nunca se loguea el correo.
 */
@Injectable()
export class GuestApplicationLinkService {
  private readonly logger = new Logger('GuestApplicationLink');

  constructor(private readonly db: DbService) {}

  /**
   * Tras entrar: vincula todas las aplicaciones como invitado del correo verificado de la cuenta.
   * Devuelve cuántas quedaron vinculadas en esta llamada.
   * `signedInEmail`: el correo que el proveedor verificó EN ESTE inicio de sesión (Google). Si no
   * coincide con el de la cuenta (cuenta hallada por `sub` y la persona cambió de correo en
   * Google), no se vincula nada: el correo guardado no se verificó ahora.
   */
  async linkForAccount(accountId: string, signedInEmail?: string): Promise<number> {
    const account = await this.db.candidateAccount(accountId, (tx) =>
      tx.candidateAccount.findUnique({
        where: { id: accountId },
        select: { email: true },
      }),
    );
    if (account === null) return 0;
    const email = normalizeEmail(account.email);
    if (signedInEmail !== undefined && normalizeEmail(signedInEmail) !== email) return 0;
    const found = await this.db.guestApplicationsForEmail(email);
    let linked = 0;
    for (const app of found) {
      if (await this.attach(app.organizationId, app.id, accountId, email)) linked += 1;
    }
    return linked;
  }

  /** Igual que linkForAccount, pero sin fallar: entrar nunca se rompe por el vínculo. */
  async linkForAccountSafely(accountId: string, signedInEmail?: string): Promise<void> {
    try {
      await this.linkForAccount(accountId, signedInEmail);
    } catch (error) {
      this.logger.warn(`Could not link guest applications (${errorName(error)})`);
    }
  }

  /**
   * Tras confirmar una aplicación como invitado (el correo quedó verificado por el link): si ya
   * existe una cuenta con ese correo, la aplicación pasa a ella. Sin cuenta, no hace nada.
   */
  async linkConfirmedApplication(
    organizationId: string,
    applicationId: string,
    applicationEmail: string,
  ): Promise<boolean> {
    const email = normalizeEmail(applicationEmail);
    if (email.length > 254) return false;
    const account = await this.db.candidateAuthFlow(async (tx, ctx) => {
      // RLS: con el correo ya verificado, solo la cuenta exacta de ese correo (solo lectura).
      await ctx.set({ candidateLookupEmail: email });
      return tx.candidateAccount.findUnique({ where: { email }, select: { id: true } });
    });
    if (account === null) return false;
    return this.attach(organizationId, applicationId, account.id, email);
  }

  /** Igual que linkConfirmedApplication, pero sin fallar: confirmar nunca se rompe por el vínculo. */
  async linkConfirmedApplicationSafely(
    organizationId: string,
    applicationId: string,
    applicationEmail: string,
  ): Promise<void> {
    try {
      await this.linkConfirmedApplication(organizationId, applicationId, applicationEmail);
    } catch (error) {
      this.logger.warn(`Could not link a confirmed application (${errorName(error)})`);
    }
  }

  /**
   * Vincula UNA aplicación dentro de su empresa. Vuelve a comprobar todo con RLS de la empresa
   * (correo, confirmada, sin cuenta) y escribe condicionado a que siga sin cuenta: con dos
   * vínculos a la vez, solo uno gana y nunca se pisa otra cuenta. Completa los snapshots que
   * "Mis aplicaciones" muestra sin leer Job ni Organization.
   */
  private async attach(
    organizationId: string,
    applicationId: string,
    accountId: string,
    verifiedEmail: string,
  ): Promise<boolean> {
    return this.db.asOrg(organizationId, async (tx) => {
      const app = await tx.application.findFirst({
        where: { id: applicationId, organizationId },
        select: {
          id: true,
          email: true,
          status: true,
          confirmedAt: true,
          candidateAccountId: true,
          jobTitleSnapshot: true,
          organizationNameSnapshot: true,
          organizationSlugSnapshot: true,
          job: { select: { title: true } },
          organization: { select: { name: true, slug: true } },
        },
      });
      if (
        app === null ||
        app.candidateAccountId !== null ||
        app.confirmedAt === null ||
        app.status === 'PENDING_CONFIRMATION' ||
        normalizeEmail(app.email) !== verifiedEmail
      ) {
        return false;
      }
      const updated = await tx.application.updateMany({
        where: {
          id: app.id,
          candidateAccountId: null,
          confirmedAt: { not: null },
          status: { not: 'PENDING_CONFIRMATION' },
        },
        data: {
          candidateAccountId: accountId,
          jobTitleSnapshot: app.jobTitleSnapshot ?? app.job.title,
          organizationNameSnapshot: app.organizationNameSnapshot ?? app.organization.name,
          organizationSlugSnapshot: app.organizationSlugSnapshot ?? app.organization.slug,
        },
      });
      if (updated.count !== 1) return false;
      await audit(tx, {
        organizationId,
        actorId: null,
        action: 'application.account_linked',
        targetType: 'Application',
        targetId: app.id,
        after: { via: 'verified_email' },
      });
      return true;
    });
  }
}
