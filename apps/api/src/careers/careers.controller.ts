import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  type PipeTransform,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  applicationFormSchema,
  applicationListQuerySchema,
  applicationTokenRequestSchema,
  careersBrandInputSchema,
  careersEventSchema,
  careersMetricsQuerySchema,
  careersProfileInputSchema,
  careersSettingsInputSchema,
  careersSitemapQuerySchema,
  CV_MAX_BYTES,
  LOGO_MAX_BYTES,
  jobPublishInputSchema,
  orgSlugParamSchema,
  type ApiEnv,
  type Application,
  type ApplicationConfirmed,
  type ApplicationDeletion,
  type ApplicationForm,
  type ApplicationInvited,
  type ApplicationListQuery,
  type ApplicationReceived,
  type ApplicationSummary,
  type ApplicationTokenRequest,
  type CareersBrandValues,
  type CareersEvent,
  type CareersMetrics,
  type CareersMetricsQuery,
  type CareersProfileValues,
  type CareersSettings,
  type CareersSettingsInput,
  type CareersSitemapPage,
  type Job,
  type JobPublishInput,
  type Page,
  type PublicCareersPage,
  type PublicJobDetail,
} from '@hiremind/shared';
import type { Request, Response } from 'express';
import {
  AuthGuard,
  type AuthContext,
  CurrentAuth,
  OrgAccessGuard,
  Roles,
  RolesGuard,
} from '../auth/guards.js';
import { assertPdf } from '../candidates/pdf.js';
import { ApiError, badRequest, notFound } from '../common/api-error.js';
import { clientIp, clientIpOptions } from '../common/client-ip.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { UuidParamPipe } from '../common/uuid-param.pipe.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { API_ENV } from '../config.js';
import { ApplicationsService } from './applications.service.js';
import { CareersMetricsService } from './careers-metrics.service.js';
import { CareersProfileService } from './careers-profile.service.js';
import { CareersPublicService } from './careers-public.service.js';

/** Slug de la URL: fuera del patrón es 404 sin tocar la base (no se distingue de uno inexistente). */
class OrgSlugPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    const parsed = orgSlugParamSchema.safeParse(value);
    if (!parsed.success) throw notFound();
    return parsed.data;
  }
}

/** Lo único que se usa del archivo que entrega multer (en memoria, con límite de tamaño). */
interface UploadedCv {
  mimetype: string;
  buffer: Buffer;
}

/**
 * Multipart público con límites duros: un solo archivo `cv` de hasta CV_MAX_BYTES (413 al pasar)
 * y solo los campos del formulario. El tipo se verifica por Content-Type Y por magic bytes.
 */
const applicationUpload = FileInterceptor('cv', {
  limits: {
    fileSize: CV_MAX_BYTES,
    files: 1,
    fields: 8,
    fieldSize: 4096,
    parts: 9,
    headerPairs: 20,
  },
});

/** Logo de la marca: un solo archivo `logo` de hasta 1 MB (413 al pasar) y nada más. */
const logoUpload = FileInterceptor('logo', {
  limits: { fileSize: LOGO_MAX_BYTES, files: 1, fields: 0, parts: 1, headerPairs: 20 },
});

/** Lo único que se usa del logo que entrega multer (en memoria). */
interface UploadedLogo {
  mimetype: string;
  buffer: Buffer;
}

/**
 * Página pública de empleos (sin sesión). Nunca expone datos internos: el servicio solo
 * selecciona columnas pensadas para publicar.
 */
@Controller('v1/careers')
export class CareersPublicController {
  constructor(
    private readonly careers: CareersPublicService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  // Rutas fijas antes que las de :orgSlug ("applications" no puede tomarse como slug).
  @Post('applications/confirm')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('careersConfirm')
  confirm(
    @Body(new ZodValidationPipe(applicationTokenRequestSchema)) body: ApplicationTokenRequest,
  ): Promise<ApplicationConfirmed> {
    return this.careers.confirm(body.token);
  }

  @Post('applications/delete')
  @HttpCode(202)
  @UseGuards(RateLimitGuard)
  @RateLimit('careersDelete')
  async deleteData(
    @Body(new ZodValidationPipe(applicationTokenRequestSchema)) body: ApplicationTokenRequest,
  ): Promise<ApplicationDeletion> {
    await this.careers.deleteData(body.token);
    return { status: 'deletion_scheduled' };
  }

  /**
   * Beacon de métricas (sendBeacon / fetch keepalive). 204 siempre que el cuerpo sea válido, se
   * cuente o no: sin oráculo de qué vacantes son públicas ni de si la petición pareció un bot.
   */
  @Post(':orgSlug/events')
  @HttpCode(204)
  @UseGuards(RateLimitGuard)
  @RateLimit('careersEvents')
  async event(
    @Param('orgSlug', OrgSlugPipe) slug: string,
    @Body(new ZodValidationPipe(careersEventSchema)) body: CareersEvent,
    @Req() req: Request,
  ): Promise<void> {
    await this.careers.recordEvent(
      slug,
      body,
      {
        userAgent: req.get('user-agent'),
        dnt: req.get('dnt'),
        gpc: req.get('sec-gpc'),
        purpose: req.get('purpose'),
        secPurpose: req.get('sec-purpose'),
      },
      clientIp(req, clientIpOptions(this.env)),
    );
  }

  @Get(':orgSlug')
  @UseGuards(RateLimitGuard)
  @RateLimit('careersPublic')
  page(@Param('orgSlug', OrgSlugPipe) slug: string): Promise<PublicCareersPage> {
    return this.careers.page(slug);
  }

  /**
   * Logo de la empresa (same-origin vía el rewrite /api). Bytes ya validados y sin metadatos; el
   * tipo sale de una lista blanca guardada. nosniff y CSP sandbox: aunque alguien lograra subir
   * algo raro, el navegador no lo interpreta como documento. Caché pública: la URL lleva ?v=.
   */
  @Get(':orgSlug/logo')
  @UseGuards(RateLimitGuard)
  @RateLimit('careersPublic')
  async logo(
    @Param('orgSlug', OrgSlugPipe) slug: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const logo = await this.careers.logo(slug);
    if (logo === null) throw notFound();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
    res.setHeader('ETag', `"${logo.version}"`);
    return new StreamableFile(Buffer.from(logo.bytes), {
      type: logo.contentType,
      length: logo.bytes.byteLength,
      disposition: 'inline; filename="logo"',
    });
  }

  @Get(':orgSlug/jobs/:jobId')
  @UseGuards(RateLimitGuard)
  @RateLimit('careersPublic')
  job(
    @Param('orgSlug', OrgSlugPipe) slug: string,
    @Param('jobId', UuidParamPipe) jobId: string,
  ): Promise<PublicJobDetail> {
    return this.careers.job(slug, jobId);
  }

  // El límite por IP corre antes del interceptor: nadie excedido sube bytes.
  @Post(':orgSlug/jobs/:jobId/applications')
  @HttpCode(202)
  @UseGuards(RateLimitGuard)
  @RateLimit('careersApply')
  @UseInterceptors(applicationUpload)
  async apply(
    @Param('orgSlug', OrgSlugPipe) slug: string,
    @Param('jobId', UuidParamPipe) jobId: string,
    @Body(new ZodValidationPipe(applicationFormSchema)) body: ApplicationForm,
    @UploadedFile() file: UploadedCv | undefined,
    @Req() req: Request,
  ): Promise<ApplicationReceived> {
    if (file === undefined) throw badRequest('A CV file is required');
    if (file.mimetype !== 'application/pdf') {
      throw new ApiError(415, 'bad_request', 'The CV must be a PDF file');
    }
    assertPdf(file.buffer);
    await this.careers.apply(
      slug,
      jobId,
      body,
      { bytes: file.buffer },
      clientIp(req, clientIpOptions(this.env)),
    );
    return { status: 'received' };
  }
}

/** Bandeja de aplicaciones (OWNER y RECRUITER). El guard anti-BOLA valida :orgId. */
@Controller('v1/orgs/:orgId/applications')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
export class ApplicationsController {
  constructor(
    private readonly applications: ApplicationsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(applicationListQuerySchema)) query: ApplicationListQuery,
  ): Promise<Page<Application>> {
    return this.applications.list(query);
  }

  @Get('summary')
  summary(): Promise<ApplicationSummary> {
    return this.applications.summary();
  }

  @Get(':applicationId')
  get(@Param('applicationId', UuidParamPipe) applicationId: string): Promise<Application> {
    return this.applications.get(applicationId);
  }

  @Post(':applicationId/review')
  @HttpCode(200)
  review(
    @CurrentAuth() auth: AuthContext,
    @Param('applicationId', UuidParamPipe) applicationId: string,
  ): Promise<Application> {
    return this.applications.review(auth, applicationId);
  }

  @Post(':applicationId/reject')
  @HttpCode(200)
  reject(
    @CurrentAuth() auth: AuthContext,
    @Param('applicationId', UuidParamPipe) applicationId: string,
  ): Promise<Application> {
    return this.applications.reject(auth, applicationId);
  }

  @Post(':applicationId/invite')
  @HttpCode(201)
  async invite(
    @CurrentAuth() auth: AuthContext,
    @Param('applicationId', UuidParamPipe) applicationId: string,
  ): Promise<ApplicationInvited> {
    const { application, issued } = await this.applications.invite(auth, applicationId);
    // Como en POST /interviews: el link en la respuesta solo fuera de producción o en una demo.
    const interview =
      this.env.NODE_ENV === 'production' && !issued.demo
        ? issued.interview
        : { ...issued.interview, devOnlyMagicLink: issued.magicLink };
    return { application, interview };
  }
}

/** Página pública: slug (solo OWNER lo cambia) y publicación de vacantes. */
@Controller('v1/orgs/:orgId')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
export class CareersSettingsController {
  constructor(
    private readonly applications: ApplicationsService,
    private readonly profile: CareersProfileService,
    private readonly metrics: CareersMetricsService,
  ) {}

  @Get('careers')
  settings(@CurrentAuth() auth: AuthContext): Promise<CareersSettings> {
    return this.applications.careersSettings(auth);
  }

  /** Métricas de la página de empleos (OWNER y RECRUITER). La empresa sale del contexto ya validado. */
  @Get('careers/metrics')
  careersMetrics(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(careersMetricsQuerySchema)) query: CareersMetricsQuery,
  ): Promise<CareersMetrics> {
    return this.metrics.metrics(auth.orgId, query.days);
  }

  @Put('careers')
  @Roles('OWNER')
  update(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(careersSettingsInputSchema)) body: CareersSettingsInput,
  ): Promise<CareersSettings> {
    return this.applications.updateCareersSettings(auth, body);
  }

  @Put('careers/profile')
  @Roles('OWNER')
  async updateProfile(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(careersProfileInputSchema)) body: CareersProfileValues,
  ): Promise<CareersSettings> {
    await this.profile.updateProfile(auth, body);
    return this.applications.careersSettings(auth);
  }

  /** Marca fase B (solo OWNER, con límite por empresa). Lista blanca estricta en el contrato. */
  @Put('careers/brand')
  @Roles('OWNER')
  @UseGuards(RateLimitGuard)
  @RateLimit('careersBrand')
  async updateBrand(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(careersBrandInputSchema)) body: CareersBrandValues,
  ): Promise<CareersSettings> {
    await this.profile.updateBrand(auth, body);
    return this.applications.careersSettings(auth);
  }

  // Solo OWNER; el límite por empresa va antes del interceptor (nadie excedido sube bytes).
  @Put('careers/logo')
  @Roles('OWNER')
  @UseGuards(RateLimitGuard)
  @RateLimit('careersLogo')
  @UseInterceptors(logoUpload)
  async uploadLogo(
    @CurrentAuth() auth: AuthContext,
    @UploadedFile() file: UploadedLogo | undefined,
  ): Promise<CareersSettings> {
    if (file === undefined) throw badRequest('A logo file is required');
    await this.profile.uploadLogo(auth, file.buffer, file.mimetype);
    return this.applications.careersSettings(auth);
  }

  @Delete('careers/logo')
  @Roles('OWNER')
  async deleteLogo(@CurrentAuth() auth: AuthContext): Promise<CareersSettings> {
    await this.profile.deleteLogo(auth);
    return this.applications.careersSettings(auth);
  }

  @Post('jobs/:jobId/publish')
  @HttpCode(200)
  publish(
    @CurrentAuth() auth: AuthContext,
    @Param('jobId', UuidParamPipe) jobId: string,
    @Body(new ZodValidationPipe(jobPublishInputSchema)) body: JobPublishInput,
  ): Promise<Job> {
    return this.applications.publish(auth, jobId, body.published);
  }
}

/**
 * Sitemap de careers (sin sesión): lo pide el servidor de la web para armar /sitemap.xml. Fuera
 * de /v1/careers para que "sitemap" nunca choque con el slug de una empresa.
 */
@Controller('v1/careers-sitemap')
export class CareersSitemapController {
  constructor(private readonly careers: CareersPublicService) {}

  @Get()
  @UseGuards(RateLimitGuard)
  @RateLimit('careersPublic')
  sitemap(
    @Query(new ZodValidationPipe(careersSitemapQuerySchema)) query: { page: number },
  ): Promise<CareersSitemapPage> {
    return this.careers.sitemap(query.page);
  }
}
