import { Injectable } from '@nestjs/common';
import {
  assertTransition,
  canTransition,
  isTerminalStatus,
  type BehavioralRoundSummary,
  type CandidateChallengeSummary,
  type CandidateInterview,
  type CandidateInterviewAccess,
  type ConsentRequest,
} from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import { behavioralSummary } from '../behavioral/round-state.js';
import { challengeSummary } from '../challenge/candidate-challenge-state.js';
import {
  type CandidateClaims,
  hashToken,
  linkHashPrefix,
  opaqueTokenSchema,
  TokenService,
} from '../auth/token.service.js';
import { unauthorized } from '../common/api-error.js';
import { normalizeEmail } from '../common/normalize-email.js';
import { DbService, type Tx } from '../db/db.service.js';
import { orgOpenForCandidates } from '../platform/org-policy.service.js';

/** Vida máxima de la sesión del candidato; nunca pasa de la expiración del link. */
export const CANDIDATE_SESSION_MAX_SECONDS = 8 * 60 * 60;

const invalidLink = () => unauthorized('Invalid or expired link');

const interviewSelect = {
  id: true,
  organizationId: true,
  status: true,
  magicLinkHash: true,
  linkExpiresAt: true,
  dataDeletionRequestedAt: true,
} as const;

export interface InterviewState {
  id: string;
  organizationId: string;
  status: CandidateInterview['status'];
  magicLinkHash: string;
  linkExpiresAt: Date;
  dataDeletionRequestedAt: Date | null;
}

export interface AccessOptions {
  /**
   * F7: acepta también la entrevista cerrada que el candidato todavía puede consultar: COMPLETED
   * (resumen y "borrar mis datos") o CANCELLED por su propio pedido de borrado. Las rutas que
   * cambian el proceso (voz, reto, defensa) nunca lo usan.
   */
  allowClosed?: boolean;
}

/** Cerrada pero consultable por el candidato (F7). */
function closedButReadable(interview: InterviewState): boolean {
  return (
    interview.status === 'COMPLETED' ||
    (interview.status === 'CANCELLED' && interview.dataDeletionRequestedAt !== null)
  );
}

/** Resultado de validar el acceso: lo vencido se confirma en la base ANTES de responder 401. */
type Access = { ok: true } | { ok: false; reason: 'expired' | 'invalid' };

/**
 * Link vencido: la entrevista pasa a EXPIRED si la máquina de estados lo permite (INVITED o
 * CONSENTED). Una ya empezada no se expira por el link; solo se niega el acceso.
 */
async function checkAccess(
  tx: Tx,
  interview: InterviewState,
  now: Date,
  options: AccessOptions = {},
): Promise<Access> {
  if (isTerminalStatus(interview.status)) {
    const readable = options.allowClosed === true && closedButReadable(interview);
    return readable && interview.linkExpiresAt > now
      ? { ok: true }
      : { ok: false, reason: 'invalid' };
  }
  if (interview.linkExpiresAt > now) return { ok: true };
  if (canTransition(interview.status, 'EXPIRED')) {
    assertTransition(interview.status, 'EXPIRED');
    const updated = await tx.interview.updateMany({
      where: { id: interview.id, status: interview.status },
      data: { status: 'EXPIRED' },
    });
    if (updated.count === 1) {
      await audit(tx, {
        organizationId: interview.organizationId,
        actorId: null,
        action: 'interview.expired',
        targetType: 'Interview',
        targetId: interview.id,
        before: { status: interview.status },
        after: { status: 'EXPIRED' },
      });
    }
  }
  return { ok: false, reason: 'expired' };
}

/** Vista del candidato (F2) más el estado de su ronda conductual (F3) y de su reto (F4). */
export type CandidateInterviewView = CandidateInterview & {
  behavioral: BehavioralRoundSummary;
  challenge: CandidateChallengeSummary | null;
};

/** Vista del candidato: sin pesos, perfil, notas ni datos de otros candidatos. */
async function loadView(tx: Tx, interviewId: string): Promise<CandidateInterviewView> {
  const row = await tx.interview.findUniqueOrThrow({
    where: { id: interviewId },
    select: {
      id: true,
      status: true,
      linkExpiresAt: true,
      candidate: { select: { name: true } },
      organization: { select: { name: true } },
      job: {
        select: {
          title: true,
          language: true,
          challengeMinutes: true,
          evaluationMode: true,
          behavioralPersona: { select: { name: true, avatarUrl: true } },
        },
      },
    },
  });
  return {
    interviewId: row.id,
    status: row.status,
    candidateName: row.candidate.name,
    organizationName: row.organization.name,
    jobTitle: row.job.title,
    language: row.job.language,
    challengeMinutes: row.job.challengeMinutes,
    evaluationMode: row.job.evaluationMode,
    behavioralPersona: {
      name: row.job.behavioralPersona.name,
      avatarUrl: row.job.behavioralPersona.avatarUrl,
    },
    consentRequired: row.status === 'INVITED',
    linkExpiresAt: row.linkExpiresAt.toISOString(),
    behavioral: await behavioralSummary(tx, row.id),
    challenge: await challengeSummary(tx, row.id),
  };
}

/**
 * La sesión vale solo si la entrevista sigue abierta, el link no venció y es el MISMO link con
 * el que entró (un reenvío invalida las sesiones del link anterior).
 */
export async function loadInterviewForSession(
  tx: Tx,
  claims: CandidateClaims,
  options: AccessOptions = {},
): Promise<InterviewState | null> {
  const interview = await tx.interview.findUnique({
    where: { id: claims.interviewId },
    select: interviewSelect,
  });
  if (interview === null) return null;
  if (linkHashPrefix(interview.magicLinkHash) !== claims.linkHashPrefix) return null;
  const access = await checkAccess(tx, interview, new Date(), options);
  return access.ok ? interview : null;
}

export interface CandidateSession {
  view: CandidateInterviewView;
  token: string;
  expiresAt: Date;
}

/**
 * Estado de la entrevista visto desde la cuenta de candidato (sin efectos: no marca EXPIRED).
 * `available` solo si sigue abierta, el link no venció y nadie pidió borrar sus datos.
 */
export function accountInterviewState(
  interview: {
    status: CandidateInterview['status'];
    linkExpiresAt: Date;
    dataDeletionRequestedAt: Date | null;
    dataPurgedAt: Date | null;
  },
  now: Date,
): CandidateInterviewAccess {
  if (interview.dataDeletionRequestedAt !== null || interview.dataPurgedAt !== null) {
    return 'closed';
  }
  if (interview.status === 'COMPLETED') return 'completed';
  // EXPIRED es terminal: ni se entra ni se puede reenviar (rotateLink lo rechaza).
  if (interview.status === 'EXPIRED') return 'ended';
  if (isTerminalStatus(interview.status)) return 'closed';
  // Link vencido de una entrevista abierta: el reenvío todavía la renueva.
  if (interview.linkExpiresAt <= now) return 'expired';
  // EVALUATING: el candidato ya terminó su parte. GRADING sigue disponible (luego viene la defensa).
  if (interview.status === 'EVALUATING') return 'in_review';
  return 'available';
}

/** Resultado de "Ir a la entrevista": la sesión hm_cs o por qué no se puede entrar. */
export type AccountInterviewSession =
  | { kind: 'ok'; token: string; expiresAt: Date }
  | { kind: 'not_found' }
  | { kind: 'unavailable'; state: Exclude<CandidateInterviewAccess, 'available'> };

/** Firma la sesión hm_cs de una entrevista: nunca dura más que el link ni que el tope. */
async function signSession(
  tokens: TokenService,
  interview: { id: string; organizationId: string; magicLinkHash: string; linkExpiresAt: Date },
  now: Date,
): Promise<{ token: string; expiresAt: Date }> {
  const maxExpiry = new Date(now.getTime() + CANDIDATE_SESSION_MAX_SECONDS * 1000);
  const expiresAt = interview.linkExpiresAt < maxExpiry ? interview.linkExpiresAt : maxExpiry;
  const token = await tokens.signCandidate(
    {
      interviewId: interview.id,
      orgId: interview.organizationId,
      linkHashPrefix: linkHashPrefix(interview.magicLinkHash),
    },
    expiresAt,
  );
  return { token, expiresAt };
}

@Injectable()
export class CandidatePortalService {
  constructor(
    private readonly db: DbService,
    private readonly tokens: TokenService,
  ) {}

  /**
   * Canjea el magic link (reutilizable hasta vencer o cerrar la entrevista) por la sesión hm_cs.
   * F7: una entrevista COMPLETED (o cancelada por pedido de borrado del candidato) sigue
   * entrando mientras el link no venza, solo para consultar (ver AccessOptions).
   */
  async exchange(rawToken: string): Promise<CandidateSession> {
    const parsed = opaqueTokenSchema.safeParse(rawToken);
    if (!parsed.success) throw invalidLink();
    const magicLinkHash = hashToken(parsed.data);
    const now = new Date();

    const result = await this.db.authFlow(async (tx, ctx) => {
      // RLS: sin empresa en contexto, solo la fila cuyo hash coincide exactamente.
      await ctx.set({ lookupHash: magicLinkHash });
      const interview = await tx.interview.findUnique({
        where: { magicLinkHash },
        select: interviewSelect,
      });
      if (interview === null) return null;
      await ctx.set({ lookupHash: undefined, orgId: interview.organizationId });
      // F8: empresa suspendida o demo vencida -> el mismo estado neutro que un link inválido.
      const org = await tx.organization.findUnique({
        where: { id: interview.organizationId },
        select: { suspendedAt: true, isDemo: true, demoExpiresAt: true },
      });
      if (!orgOpenForCandidates(org, now)) return null;
      const access = await checkAccess(tx, interview, now, { allowClosed: true });
      if (!access.ok) return null;
      return { interview, view: await loadView(tx, interview.id) };
    });
    if (result === null) throw invalidLink();

    const { token, expiresAt } = await signSession(this.tokens, result.interview, now);
    return { view: result.view, token, expiresAt };
  }

  /**
   * "Ir a la entrevista" desde la cuenta de candidato: emite la MISMA sesión hm_cs que el canje
   * del link, ligada al link vigente (un reenvío posterior la invalida igual), sin conocer ni
   * exponer el token crudo. El llamador ya comprobó que la cuenta es dueña de la aplicación; aquí
   * se exige además que el candidato de la entrevista tenga el correo verificado de la cuenta, que
   * la empresa siga abierta y que la entrevista sea usable (abierta, link vigente, sin borrado
   * pedido). Más estricto que el link: una entrevista cerrada nunca entra por aquí.
   */
  async sessionForAccount(
    organizationId: string,
    interviewId: string,
    verifiedEmail: string,
    now = new Date(),
  ): Promise<AccountInterviewSession> {
    const found = await this.db.asOrg(organizationId, async (tx) => {
      const interview = await tx.interview.findUnique({
        where: { id: interviewId },
        select: { ...interviewSelect, dataPurgedAt: true, candidate: { select: { email: true } } },
      });
      if (
        interview === null ||
        normalizeEmail(interview.candidate.email) !== normalizeEmail(verifiedEmail)
      ) {
        return null;
      }
      const org = await tx.organization.findUnique({
        where: { id: organizationId },
        select: { suspendedAt: true, isDemo: true, demoExpiresAt: true },
      });
      if (!orgOpenForCandidates(org, now)) return { state: 'closed' as const, interview };
      const state = accountInterviewState(interview, now);
      if (state === 'expired') {
        // Link vencido de una entrevista sin empezar: queda EXPIRED, igual que en el canje, y
        // entonces ya no se puede reenviar (ended). Empezada, sigue renovable con un reenvío.
        await checkAccess(tx, interview, now);
        const ended = canTransition(interview.status, 'EXPIRED');
        return { state: ended ? ('ended' as const) : state, interview };
      }
      return { state, interview };
    });
    if (found === null) return { kind: 'not_found' };
    if (found.state !== 'available') return { kind: 'unavailable', state: found.state };
    return { kind: 'ok', ...(await signSession(this.tokens, found.interview, now)) };
  }

  async view(claims: CandidateClaims): Promise<CandidateInterviewView> {
    const view = await this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims, { allowClosed: true });
      return interview === null ? null : loadView(tx, interview.id);
    });
    if (view === null) throw invalidLink();
    return view;
  }

  /** Consentimiento explícito antes de grabar: INVITED -> CONSENTED, con la versión del texto. */
  async consent(claims: CandidateClaims, input: ConsentRequest): Promise<CandidateInterviewView> {
    const view = await this.db.asOrg(claims.orgId, async (tx) => {
      const interview = await loadInterviewForSession(tx, claims);
      if (interview === null) return null;
      // Doble clic o reintento: si ya consintió, se responde igual sin otra transición.
      if (interview.status !== 'INVITED') {
        const row = await tx.interview.findUniqueOrThrow({
          where: { id: interview.id },
          select: { consentedAt: true },
        });
        if (row.consentedAt === null) assertTransition(interview.status, 'CONSENTED');
        return loadView(tx, interview.id);
      }
      assertTransition(interview.status, 'CONSENTED');
      const updated = await tx.interview.updateMany({
        where: { id: interview.id, status: 'INVITED' },
        data: {
          status: 'CONSENTED',
          consentedAt: new Date(),
          consentVersion: input.consentVersion,
        },
      });
      if (updated.count === 1) {
        await audit(tx, {
          organizationId: claims.orgId,
          actorId: null,
          action: 'interview.consented',
          targetType: 'Interview',
          targetId: interview.id,
          before: { status: 'INVITED' },
          after: { status: 'CONSENTED', consentVersion: input.consentVersion },
        });
      }
      return loadView(tx, interview.id);
    });
    if (view === null) throw invalidLink();
    return view;
  }
}
