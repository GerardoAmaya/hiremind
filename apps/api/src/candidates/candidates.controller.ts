import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  candidateInputSchema,
  candidateListQuerySchema,
  candidateSearchSchema,
  CV_MAX_BYTES,
  type Candidate,
  type CandidateInput,
  type CandidateListItem,
  type CandidateListQuery,
  type CandidateSummary,
  type Page,
  type SignedUrl,
} from '@hiremind/shared';
import {
  AuthGuard,
  type AuthContext,
  CurrentAuth,
  OrgAccessGuard,
  RolesGuard,
} from '../auth/guards.js';
import { RateLimit, RateLimitGuard } from '../common/rate-limit/rate-limit.guard.js';
import { UuidParamPipe } from '../common/uuid-param.pipe.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { CandidatesService } from './candidates.service.js';
import { assertPdf } from './pdf.js';

/** Lo único que se usa del archivo que entrega multer (en memoria, con límite de tamaño). */
interface UploadedCv {
  fieldname: string;
  size: number;
  buffer: Buffer;
}

/**
 * Multipart con límites duros: multer corta el stream al pasar CV_MAX_BYTES (413) y rechaza
 * archivos de más o con otro nombre de campo (400). El tipo se verifica después por magic bytes.
 */
const cvUpload = FileInterceptor('cv', {
  limits: {
    fileSize: CV_MAX_BYTES,
    files: 1,
    fields: 5,
    fieldSize: 1024,
    parts: 6,
    headerPairs: 20,
  },
});

@Controller('v1/orgs/:orgId/candidates')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
export class CandidatesController {
  constructor(private readonly candidates: CandidatesService) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(candidateListQuerySchema)) query: CandidateListQuery,
  ): Promise<Page<CandidateListItem>> {
    return this.candidates.list(query);
  }

  /**
   * Búsqueda por nombre o correo con POST: el texto (datos personales de un tercero) viaja en el
   * cuerpo y no en la URL, que sí queda en los registros de peticiones. Solo lee: responde 200.
   */
  @Post('search')
  @HttpCode(200)
  search(
    @Body(new ZodValidationPipe(candidateSearchSchema)) body: CandidateListQuery,
  ): Promise<Page<CandidateListItem>> {
    return this.candidates.list(body);
  }

  // Antes de ':candidateId' para que "summary" no se tome como id.
  @Get('summary')
  summary(): Promise<CandidateSummary> {
    return this.candidates.summary();
  }

  // Los guards (auth, empresa, límite) corren antes del interceptor: nadie sin sesión sube bytes.
  @Post()
  @HttpCode(201)
  @UseGuards(RateLimitGuard)
  @RateLimit('cvUpload')
  @UseInterceptors(cvUpload)
  create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(candidateInputSchema)) body: CandidateInput,
    @UploadedFile() file: UploadedCv | undefined,
  ): Promise<Candidate> {
    // El CV es opcional: sin archivo, el candidato se crea sin perfil extraído.
    if (file === undefined) return this.candidates.create(auth, body, null);
    assertPdf(file.buffer);
    return this.candidates.create(auth, body, file.buffer);
  }

  @Get(':candidateId')
  get(@Param('candidateId', UuidParamPipe) candidateId: string): Promise<Candidate> {
    return this.candidates.get(candidateId);
  }

  /** Archivar: oculto por defecto y sin entrevistas nuevas. OWNER y RECRUITER. */
  @Post(':candidateId/archive')
  @HttpCode(200)
  archive(
    @CurrentAuth() auth: AuthContext,
    @Param('candidateId', UuidParamPipe) candidateId: string,
  ): Promise<Candidate> {
    return this.candidates.setArchived(auth, candidateId, true);
  }

  @Post(':candidateId/restore')
  @HttpCode(200)
  restore(
    @CurrentAuth() auth: AuthContext,
    @Param('candidateId', UuidParamPipe) candidateId: string,
  ): Promise<Candidate> {
    return this.candidates.setArchived(auth, candidateId, false);
  }

  @Get(':candidateId/cv')
  cv(
    @CurrentAuth() auth: AuthContext,
    @Param('candidateId', UuidParamPipe) candidateId: string,
  ): Promise<SignedUrl> {
    return this.candidates.cvUrl(auth, candidateId);
  }
}
