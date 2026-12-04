import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AUTH_COOKIES, type Role } from '@hiremind/shared';
import type { Request } from 'express';
import { forbidden, orgSuspended, unauthorized } from '../common/api-error.js';
import { DbService } from '../db/db.service.js';
import { getTenantStore } from '../db/tenant-context.js';
import { readCookie } from './cookies.js';
import { TokenService } from './token.service.js';

export interface AuthContext {
  userId: string;
  orgId: string;
  role: Role;
}

const ALLOW_SUSPENDED_KEY = 'hm:allow-suspended-org';
/**
 * F8: la ruta sigue respondiendo aunque la empresa esté suspendida (solo GET /v1/auth/me, para que
 * la web muestre el estado). Toda otra ruta autenticada responde 403 org_suspended.
 */
export const AllowSuspendedOrg = () => SetMetadata(ALLOW_SUSPENDED_KEY, true);

/**
 * Verifica el access token de la cookie y que la membresía siga vigente en la base (un miembro
 * removido o una cuenta suspendida pierde acceso de inmediato, sin esperar a que expire el JWT).
 * Completa el contexto de empresa.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenService,
    private readonly db: DbService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const token = readCookie(req.cookies, AUTH_COOKIES.access);
    if (token === undefined) throw unauthorized();
    const claims = await this.tokens.verifyAccess(token);
    if (claims === null) throw unauthorized('Invalid or expired session');

    const store = getTenantStore();
    if (store === undefined) throw new Error('Tenant context middleware is not installed');
    store.orgId = claims.orgId;
    store.userId = claims.userId;

    const membership = await this.db.tenant((tx) =>
      tx.membership.findUnique({
        where: { organizationId_userId: { organizationId: claims.orgId, userId: claims.userId } },
        select: {
          role: true,
          organization: { select: { suspendedAt: true, isDemo: true, demoExpiresAt: true } },
          user: { select: { suspendedAt: true } },
        },
      }),
    );
    // F8: una demo vencida es una sesión terminada (el barrido la borra después).
    const demoExpired =
      membership?.organization.isDemo === true &&
      (membership.organization.demoExpiresAt?.getTime() ?? 0) <= Date.now();
    // F8 · Personas: una cuenta suspendida pierde el acceso en la siguiente petición, aunque su
    // access token (15 min) siga vigente: esta consulta corre en cada request autenticado.
    if (membership === null || demoExpired || membership.user.suspendedAt !== null) {
      store.orgId = undefined;
      store.userId = undefined;
      throw unauthorized('Invalid or expired session');
    }
    store.role = membership.role;
    // F8: empresa suspendida por la plataforma -> 403 en toda ruta autenticada de la empresa
    // (/v1/orgs/:orgId/*, /v1/github/*, demo...). GET /v1/auth/me (AllowSuspendedOrg) y la salida
    // siguen funcionando para que la web muestre el estado.
    if (membership.organization.suspendedAt !== null) {
      const allowed = this.reflector.getAllAndOverride<boolean | undefined>(ALLOW_SUSPENDED_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
      if (allowed !== true) throw orgSuspended();
    }
    return true;
  }
}

/**
 * Anti-BOLA: si la ruta trae :orgId, debe ser la empresa de la sesión. Nunca se confía en el
 * id que manda el cliente para decidir qué datos se tocan: los servicios usan el del contexto.
 */
@Injectable()
export class OrgAccessGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const orgId = req.params.orgId;
    if (orgId === undefined) return true;
    const store = getTenantStore();
    if (store?.orgId === undefined || store.orgId !== orgId) throw forbidden();
    return true;
  }
}

const ROLES_KEY = 'hm:roles';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (roles === undefined || roles.length === 0) return true;
    const role = getTenantStore()?.role;
    if (role === undefined || !roles.includes(role)) throw forbidden('Insufficient role');
    return true;
  }
}

/** Inyecta el contexto autenticado. Solo en rutas protegidas por AuthGuard. */
export const CurrentAuth = createParamDecorator((): AuthContext => {
  const store = getTenantStore();
  if (store?.orgId === undefined || store.userId === undefined || store.role === undefined) {
    throw unauthorized();
  }
  return { userId: store.userId, orgId: store.orgId, role: store.role };
});
