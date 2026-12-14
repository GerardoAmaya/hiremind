import { likeLiteral } from '../common/like.js';
import { Injectable, Logger } from '@nestjs/common';
import {
  candidateProfileSchema,
  SIGNED_URL_TTL_SECONDS,
  type Candidate,
  type CandidateInput,
  type CandidateListItem,
  type CandidateListQuery,
  type CandidateSummary,
  type HiringDecision,
  type Page,
  type SignedUrl,
  DEMO_UPLOAD_MAX_BYTES,
} from '@hiremind/shared';
import { isDemoSafeEmail, OrgPolicyService } from '../platform/org-policy.service.js';
import { audit } from '../audit/audit.js';
import { isUniqueViolation } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/guards.js';
import { conflict, demoFeatureDisabled, notFound } from '../common/api-error.js';
import { keysetAfter, keysetOrder, keysetTake, toPage } from '../common/pagination.js';
import { DbService } from '../db/db.service.js';
import type { Candidate as CandidateRow } from '../generated/prisma/client.js';
import { JobQueue } from '../queue/job-queue.js';
import { candidateCvKey, StorageService } from '../storage/storage.service.js';
import { CV_PROFILE_JOB, type CvProfileJob } from './cv-profile.processor.js';

const candidateNotFound = () => notFound('Candidate not found');

/** Aplicaciones recientes de las que se toman los enlaces de la ficha, y tope de enlaces. */
const CANDIDATE_LINK_APPLICATIONS = 5;
const CANDIDATE_LINKS_SHOWN = 6;

export function toCandidate(row: CandidateRow, links: readonly string[] = []): Candidate {
  const profile = row.profile === null ? null : candidateProfileSchema.safeParse(row.profile);
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    hasCv: row.cvKey !== null,
    profileStatus: row.profileStatus,
    profile: profile?.success === true ? profile.data : null,
    links: [...links],
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class CandidatesService {
  private readonly logger = new Logger('Candidates');

  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly queue: JobQueue,
    private readonly policy: OrgPolicyService,
  ) {}

  /**
   * Página de candidatos, los más nuevos primero. Por defecto sin archivados; `includeArchived`
   * los suma (el filtro "Mostrar archivados") y `q` busca por nombre o correo. Cada fila trae la
   * decisión de su entrevista más reciente (una consulta acotada a los ids de la página).
   */
  async list(query: CandidateListQuery): Promise<Page<CandidateListItem>> {
    return this.db.tenant(async (tx) => {
      const rows = await tx.candidate.findMany({
        where: {
          AND: [
            query.includeArchived ? {} : { archivedAt: null },
            query.q === undefined
              ? {}
              : {
                  OR: [
                    { name: { contains: likeLiteral(query.q), mode: 'insensitive' } },
                    { email: { contains: likeLiteral(query.q), mode: 'insensitive' } },
                  ],
                },
            keysetAfter(query.cursor, 'createdAt'),
          ],
        },
        orderBy: keysetOrder('createdAt'),
        take: keysetTake(query),
      });
      const page = toPage(
        rows,
        query,
        (r) => r.createdAt,
        (r) => toCandidate(r),
      );
      const latest = new Map<string, HiringDecision>();
      if (page.items.length > 0) {
        // Una fila por candidato: la entrevista más nueva (DISTINCT ON con el mismo orden).
        const interviews = await tx.interview.findMany({
          where: { candidateId: { in: page.items.map((c) => c.id) } },
          orderBy: [{ candidateId: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
          distinct: ['candidateId'],
          select: { candidateId: true, decision: true },
        });
        for (const i of interviews) latest.set(i.candidateId, i.decision);
      }
      return {
        items: page.items.map((c) => ({ ...c, latestDecision: latest.get(c.id) ?? null })),
        nextCursor: page.nextCursor,
      };
    });
  }

  /** Conteos del panel sin archivados: total y perfiles listos. */
  async summary(): Promise<CandidateSummary> {
    return this.db.tenant(async (tx) => {
      const [total, ready] = await Promise.all([
        tx.candidate.count({ where: { archivedAt: null } }),
        tx.candidate.count({ where: { archivedAt: null, profileStatus: 'READY' } }),
      ]);
      return { total, ready };
    });
  }

  /**
   * Archiva o restaura (a nivel empresa). No borra datos ni toca sus entrevistas: solo lo oculta
   * de la lista y bloquea entrevistas nuevas. La extensión y RLS filtran por empresa (anti-BOLA).
   */
  async setArchived(auth: AuthContext, candidateId: string, archived: boolean): Promise<Candidate> {
    return this.db.tenant(async (tx) => {
      const current = await tx.candidate.findUnique({
        where: { id: candidateId },
        select: { archivedAt: true },
      });
      if (current === null) throw candidateNotFound();
      if ((current.archivedAt !== null) === archived) {
        throw conflict(
          archived ? 'The candidate is already archived' : 'The candidate is not archived',
        );
      }
      // Condicionado al estado leído: dos peticiones a la vez no se pisan.
      const updated = await tx.candidate.updateMany({
        where: { id: candidateId, archivedAt: archived ? null : { not: null } },
        data: { archivedAt: archived ? new Date() : null },
      });
      if (updated.count !== 1) throw conflict('The candidate changed, try again');
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: archived ? 'candidate.archived' : 'candidate.restored',
        targetType: 'Candidate',
        targetId: candidateId,
      });
      return toCandidate(await tx.candidate.findUniqueOrThrow({ where: { id: candidateId } }));
    });
  }

  async get(candidateId: string): Promise<Candidate> {
    const { row, applications } = await this.db.tenant(async (tx) => ({
      row: await tx.candidate.findUnique({ where: { id: candidateId } }),
      // Enlaces que el aspirante dio al aplicar (solo aplicaciones confirmadas de esta empresa).
      applications: await tx.application.findMany({
        where: { candidateId, status: { not: 'PENDING_CONFIRMATION' } },
        orderBy: { createdAt: 'desc' },
        take: CANDIDATE_LINK_APPLICATIONS,
        select: { links: true },
      }),
    }));
    if (row === null) throw candidateNotFound();
    // Primero los del CV, luego los de sus aplicaciones; sin duplicados.
    const links = [...new Set([...row.links, ...applications.flatMap((a) => a.links)])].slice(
      0,
      CANDIDATE_LINKS_SHOWN,
    );
    return toCandidate(row, links);
  }

  /**
   * Crea el candidato con su CV (ya validado como PDF). El archivo se sube primero con una llave
   * aleatoria; si la fila no se crea, se borra. La extracción del perfil corre en segundo plano.
   */
  async create(
    auth: AuthContext,
    input: CandidateInput,
    cv: Uint8Array | null,
  ): Promise<Candidate> {
    // F8: en una demo, solo correos de dominio reservado (nunca personas reales) y CV más chico.
    if (await this.policy.isDemo(auth.orgId)) {
      if (!isDemoSafeEmail(input.email) || (cv !== null && cv.byteLength > DEMO_UPLOAD_MAX_BYTES)) {
        throw demoFeatureDisabled();
      }
    }
    const key = cv === null ? null : candidateCvKey(auth.orgId);
    if (key !== null && cv !== null) {
      await this.storage.put({
        key,
        body: cv,
        contentType: 'application/pdf',
        contentDisposition: 'inline; filename="cv.pdf"',
      });
    }

    let row: CandidateRow;
    try {
      row = await this.db.tenant(async (tx) => {
        const created = await tx.candidate.create({
          data: {
            organizationId: auth.orgId,
            name: input.name,
            email: input.email,
            cvKey: key,
            cvSizeBytes: cv?.byteLength ?? null,
            profileStatus: cv === null ? 'NONE' : 'PENDING',
            createdById: auth.userId,
          },
        });
        await audit(tx, {
          organizationId: auth.orgId,
          actorId: auth.userId,
          action: 'candidate.created',
          targetType: 'Candidate',
          targetId: created.id,
        });
        return created;
      });
    } catch (error) {
      if (key !== null) {
        await this.storage.delete(key).catch(() => {
          this.logger.warn('Could not delete orphan CV object');
        });
      }
      if (isUniqueViolation(error)) throw conflict('A candidate with this email already exists');
      throw error;
    }

    if (cv !== null) {
      const job: CvProfileJob = { organizationId: auth.orgId, candidateId: row.id };
      await this.queue.enqueue(CV_PROFILE_JOB, job);
    }
    return toCandidate(row);
  }

  /** URL firmada de 5 minutos para ver el CV. Cada acceso queda en la auditoría. */
  async cvUrl(auth: AuthContext, candidateId: string): Promise<SignedUrl> {
    const key = await this.db.tenant(async (tx) => {
      const row = await tx.candidate.findUnique({
        where: { id: candidateId },
        select: { cvKey: true },
      });
      if (row?.cvKey == null) throw notFound('CV not found');
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'candidate.cv_viewed',
        targetType: 'Candidate',
        targetId: candidateId,
      });
      return row.cvKey;
    });
    const expiresAt = new Date(Date.now() + SIGNED_URL_TTL_SECONDS * 1000);
    const url = await this.storage.signedGetUrl(key, SIGNED_URL_TTL_SECONDS);
    return { url, expiresAt: expiresAt.toISOString() };
  }
}
