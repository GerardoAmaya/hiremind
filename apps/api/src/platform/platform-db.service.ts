import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { ApiEnv } from '@hiremind/shared';
import { notFound } from '../common/api-error.js';
import { API_ENV } from '../config.js';
import { SerializedTxPrismaPg } from '../db/serialized-adapter.js';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * Cliente de Prisma del panel de la plataforma (F8), con su PROPIO rol de base (`hiremind_platform`,
 * PLATFORM_DATABASE_URL): políticas RLS explícitas y privilegios por columna, sin BYPASSRLS. No
 * lleva la extensión de aislamiento por empresa (el panel cruza empresas) pero tampoco ve más que
 * agregados: lo que el rol no tiene concedido, la base lo rechaza. Sin la variable, el panel queda
 * apagado (404).
 */
@Injectable()
export class PlatformDbService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('PlatformDb');
  private readonly prisma: PrismaClient | null;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.prisma =
      env.PLATFORM_DATABASE_URL === undefined
        ? null
        : new PrismaClient({
            adapter: new SerializedTxPrismaPg({ connectionString: env.PLATFORM_DATABASE_URL }),
          });
  }

  get enabled(): boolean {
    return this.prisma !== null;
  }

  /** El cliente, o 404 si el panel está apagado (no se revela que existe). */
  get client(): PrismaClient {
    if (this.prisma === null) throw notFound();
    return this.prisma;
  }

  /** Falla al arrancar si la URL usa un rol privilegiado (dueño, superusuario o BYPASSRLS). */
  async onModuleInit(): Promise<void> {
    if (this.prisma === null) {
      this.logger.log('PLATFORM_DATABASE_URL not set: platform admin panel disabled');
      return;
    }
    const [role] = await this.prisma.$queryRaw<
      { rolsuper: boolean; rolbypassrls: boolean; owns_tables: boolean }[]
    >`SELECT r.rolsuper, r.rolbypassrls,
        EXISTS (SELECT 1 FROM pg_tables t WHERE t.schemaname = 'public' AND t.tableowner = current_user) AS owns_tables
      FROM pg_roles r WHERE r.rolname = current_user`;
    if (!role || role.rolsuper || role.rolbypassrls || role.owns_tables) {
      throw new Error(
        'PLATFORM_DATABASE_URL must use the restricted platform role (hiremind_platform), not an owner or superuser',
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.prisma?.$disconnect();
  }
}
