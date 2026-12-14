import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  GITHUB_SETTINGS_PATH,
  githubRepoListQuerySchema,
  importGithubTemplateRequestSchema,
  selectGithubRepoRequestSchema,
  setCandidateRepoHomeRequestSchema,
  type ApiEnv,
  type GithubConnection,
  type GithubConnectionResponse,
  type GithubRepoListResponse,
  type GithubTemplate,
  type GithubTemplateListResponse,
  type ImportGithubTemplateRequest,
  type GithubSetupResult,
  type SelectGithubRepoRequest,
  type SetCandidateRepoHomeRequest,
} from '@hiremind/shared';
import type { CookieOptions, Request, Response } from 'express';
import type { z } from 'zod';
import { readCookie } from '../../auth/cookies.js';
import {
  AuthGuard,
  type AuthContext,
  CurrentAuth,
  OrgAccessGuard,
  Roles,
  RolesGuard,
} from '../../auth/guards.js';
import { RateLimit, RateLimitGuard } from '../../common/rate-limit/rate-limit.guard.js';
import { UuidParamPipe } from '../../common/uuid-param.pipe.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { API_ENV } from '../../config.js';
import { OrgPolicyService } from '../../platform/org-policy.service.js';
import {
  GITHUB_COOKIE_PATH,
  GITHUB_INSTALL_COOKIE,
  GITHUB_INSTALL_TTL_SECONDS,
  GithubConnectionService,
  type GithubSetupOutcome,
} from './github-connection.service.js';

/**
 * F4.6 · Conexión de la GitHub App de la empresa (ver packages/shared/src/org-repo.ts). Lectura
 * para OWNER y RECRUITER; toda escritura solo OWNER. Siempre sobre la empresa de la sesión.
 */
@Controller('v1/github')
export class GithubConnectionController {
  constructor(
    private readonly connections: GithubConnectionService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly policy: OrgPolicyService,
  ) {}

  private cookieOptions(maxAgeSeconds?: number): CookieOptions {
    return {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      // Lax: la cookie viaja en la navegación de vuelta desde GitHub (GET de nivel superior).
      sameSite: 'lax',
      path: GITHUB_COOKIE_PATH,
      ...(maxAgeSeconds === undefined ? {} : { maxAge: maxAgeSeconds * 1000 }),
    };
  }

  private settingsUrl(result: GithubSetupResult): string {
    return `${this.env.WEB_BASE_URL}${GITHUB_SETTINGS_PATH}?result=${result}`;
  }

  @Get('connection')
  @UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
  @Roles('OWNER', 'RECRUITER')
  connection(): Promise<GithubConnectionResponse> {
    return this.connections.view();
  }

  @Get('install')
  @UseGuards(AuthGuard, RolesGuard, RateLimitGuard)
  @Roles('OWNER')
  @RateLimit('githubInstall')
  async install(@CurrentAuth() auth: AuthContext, @Res() res: Response): Promise<void> {
    // F8: sin GitHub real desde una demo.
    await this.policy.assertNotDemo(auth.orgId);
    const { url, cookie } = await this.connections.startInstall(auth);
    res.cookie(GITHUB_INSTALL_COOKIE, cookie, this.cookieOptions(GITHUB_INSTALL_TTL_SECONDS));
    res.redirect(302, url);
  }

  /**
   * Callback de GitHub. Sin AuthGuard: la cookie de estado firmada (emitida solo a un OWNER
   * autenticado, atada a su empresa y usuario) y la prueba OAuth deciden. Siempre redirige a la web.
   */
  @Get('setup')
  @UseGuards(RateLimitGuard)
  @RateLimit('githubSetup')
  async setup(@Req() req: Request, @Res() res: Response): Promise<void> {
    const state = readCookie(req.cookies, GITHUB_INSTALL_COOKIE);
    // Un solo uso: el estado se descarta pase lo que pase.
    res.clearCookie(GITHUB_INSTALL_COOKIE, this.cookieOptions());
    let outcome: GithubSetupOutcome;
    try {
      outcome = await this.connections.completeSetup(req.query, state);
    } catch {
      outcome = { kind: 'result', result: 'unavailable' };
    }
    if (outcome.kind === 'authorize') {
      // La App ya estaba instalada: falta la prueba OAuth. Nuevo estado de un solo uso y a GitHub.
      res.cookie(
        GITHUB_INSTALL_COOKIE,
        outcome.cookie,
        this.cookieOptions(GITHUB_INSTALL_TTL_SECONDS),
      );
      res.redirect(302, outcome.url);
      return;
    }
    res.redirect(302, this.settingsUrl(outcome.result));
  }

  @Get('repos')
  @UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
  @Roles('OWNER', 'RECRUITER')
  repos(
    @Query(new ZodValidationPipe(githubRepoListQuerySchema))
    query: z.infer<typeof githubRepoListQuerySchema>,
  ): Promise<GithubRepoListResponse> {
    return this.connections.listRepos(query.page);
  }

  @Get('templates')
  @UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
  @Roles('OWNER', 'RECRUITER')
  templates(): Promise<GithubTemplateListResponse> {
    return this.connections.listTemplates();
  }

  @Post('templates')
  @HttpCode(201)
  @UseGuards(AuthGuard, OrgAccessGuard, RolesGuard, RateLimitGuard)
  @Roles('OWNER')
  @RateLimit('githubRepoSelect')
  importTemplate(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(importGithubTemplateRequestSchema))
    body: ImportGithubTemplateRequest,
  ): Promise<GithubTemplate> {
    return this.connections.importTemplate(auth, body.repoId);
  }

  @Post('templates/:id/revalidate')
  @HttpCode(200)
  @UseGuards(AuthGuard, OrgAccessGuard, RolesGuard, RateLimitGuard)
  @Roles('OWNER')
  @RateLimit('githubRepoSelect')
  revalidateTemplate(
    @CurrentAuth() auth: AuthContext,
    @Param('id', UuidParamPipe) id: string,
  ): Promise<GithubTemplate> {
    return this.connections.revalidateTemplate(auth, id);
  }

  @Delete('templates/:id')
  @HttpCode(204)
  @UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
  @Roles('OWNER')
  async removeTemplate(
    @CurrentAuth() auth: AuthContext,
    @Param('id', UuidParamPipe) id: string,
  ): Promise<void> {
    await this.connections.removeTemplate(auth, id);
  }

  @Put('connection/repo')
  @HttpCode(200)
  @UseGuards(AuthGuard, OrgAccessGuard, RolesGuard, RateLimitGuard)
  @Roles('OWNER')
  @RateLimit('githubRepoSelect')
  selectRepo(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(selectGithubRepoRequestSchema)) body: SelectGithubRepoRequest,
  ): Promise<GithubConnection> {
    return this.connections.selectRepo(auth, body.repoId);
  }

  @Put('connection/home')
  @HttpCode(200)
  @UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
  @Roles('OWNER')
  setHome(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(setCandidateRepoHomeRequestSchema))
    body: SetCandidateRepoHomeRequest,
  ): Promise<GithubConnection> {
    return this.connections.setHome(auth, body.candidateRepoHome);
  }

  @Delete('connection')
  @HttpCode(204)
  @UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
  @Roles('OWNER')
  async disconnect(@CurrentAuth() auth: AuthContext): Promise<void> {
    await this.connections.disconnect(auth);
  }
}
