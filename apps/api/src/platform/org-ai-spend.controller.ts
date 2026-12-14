import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  orgAiSpendQuerySchema,
  type OrgAiSpendQuery,
  type PlatformAiSpend,
} from '@hiremind/shared';
import {
  AuthGuard,
  type AuthContext,
  CurrentAuth,
  OrgAccessGuard,
  Roles,
  RolesGuard,
} from '../auth/guards.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { DbService } from '../db/db.service.js';
import { runAiSpend } from './ai-spend.query.js';

/**
 * Gasto de IA de la propia empresa, solo para OWNER. Doble barrera: la consulta corre en la
 * transacción de la empresa (RLS) y además filtra por el orgId de la sesión, nunca por uno que
 * mande el cliente en la query.
 */
@Controller('v1/orgs/:orgId/ai-spend')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard, RateLimitGuard)
@Roles('OWNER')
export class OrgAiSpendController {
  constructor(private readonly db: DbService) {}

  @Get()
  @RateLimit('platformAdmin')
  get(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(orgAiSpendQuerySchema)) query: OrgAiSpendQuery,
  ): Promise<PlatformAiSpend> {
    return this.db.tenant((tx) => runAiSpend(tx, { ...query, orgId: auth.orgId }));
  }
}
