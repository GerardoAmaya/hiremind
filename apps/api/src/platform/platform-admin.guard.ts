import { type CanActivate, Injectable } from '@nestjs/common';
import { notFound } from '../common/api-error.js';
import { getTenantStore } from '../db/tenant-context.js';
import { PlatformDbService } from './platform-db.service.js';

/**
 * Panel de la plataforma (F8). Va DESPUÉS del AuthGuard: vuelve a leer `isPlatformAdmin` de la base
 * en cada petición (nunca del JWT ni de la sesión), con el rol de la plataforma, que solo ve las
 * filas de usuarios admin. Cualquier otro usuario (OWNER incluido) o el panel apagado: 404, para
 * no revelar que el panel existe.
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(private readonly platform: PlatformDbService) {}

  async canActivate(): Promise<boolean> {
    if (!this.platform.enabled) throw notFound();
    const userId = getTenantStore()?.userId;
    if (userId === undefined) throw notFound();
    const user = await this.platform.client.user.findUnique({
      where: { id: userId },
      select: { isPlatformAdmin: true },
    });
    if (user?.isPlatformAdmin !== true) throw notFound();
    return true;
  }
}
