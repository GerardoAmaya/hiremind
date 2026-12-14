import { Prisma } from '../generated/prisma/client.js';
import type { TenantStore } from './tenant-context.js';

/** Modelos con columna organizationId: la extensión les inyecta el filtro de empresa. */
export const TENANT_MODELS: ReadonlySet<string> = new Set([
  'Membership',
  'Invitation',
  'AuditLog',
  'Persona',
  'Job',
  'Candidate',
  'Interview',
  'AiCall',
  // F3
  'Round',
  'VoiceSession',
  'TranscriptSegment',
  'Recording',
  'Evaluation',
  // F4
  'Challenge',
  'ChallengeRun',
  'CandidateRepo',
  'PushEvent',
  // F5
  'Grade',
  'CodeReviewComment',
  // F6
  'DefenseBank',
  'DefenseHighlight',
  // Modo TECHNICAL_INTERVIEW
  'TechnicalQuestionSet',
  // F7
  'Report',
  'ScoreOverride',
  'ReportShare',
  // F4.6
  'GithubConnection',
  'JobRepository',
  'OrgTemplate',
  // Careers
  'Application',
  'CareersMetric',
  // Notificaciones del reclutador
  'Notification',
]);

/**
 * Modelos con filas globales (organizationId NULL) que toda empresa puede LEER. Las escrituras
 * siguen limitadas a la empresa del contexto: una fila global nunca se modifica desde la app.
 */
export const SHARED_READ_MODELS: ReadonlySet<string> = new Set(['Persona']);

/** Error de programación: se intentó tocar datos de empresa sin contexto. Nunca se expone al cliente. */
export class TenantContextError extends Error {
  constructor(model: string, operation: string) {
    super(`Tenant context missing for ${model}.${operation}`);
    this.name = 'TenantContextError';
  }
}

/** Error de programación: una escritura apuntaba a otra empresa distinta a la del contexto. */
export class TenantViolationError extends Error {
  constructor(model: string, operation: string) {
    super(`Cross-tenant write rejected on ${model}.${operation}`);
    this.name = 'TenantViolationError';
  }
}

type Args = Record<string, unknown>;

const WHERE_OPERATIONS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'delete',
  'deleteMany',
  'upsert',
]);
const CREATE_OPERATIONS = new Set(['create', 'createMany', 'createManyAndReturn']);
const READ_OPERATIONS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
]);

function isRecord(value: unknown): value is Args {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Agrega la condición con AND para no pisar filtros existentes (ni dejar que un filtro ajeno la anule).
function scopeWhere(where: unknown, condition: Args): Args {
  const base = isRecord(where) ? where : {};
  const existing = base.AND;
  const and: unknown[] = Array.isArray(existing)
    ? (existing as unknown[])
    : existing === undefined
      ? []
      : [existing];
  return { ...base, AND: [...and, condition] };
}

function scopeData(data: unknown, key: string, orgId: string, model: string, op: string): Args {
  if (!isRecord(data)) throw new TenantViolationError(model, op);
  // La relación anidada permitiría apuntar a otra empresa: se exige la columna directa.
  if ('organization' in data) throw new TenantViolationError(model, op);
  const current = data[key];
  if (current !== undefined && current !== orgId) throw new TenantViolationError(model, op);
  return { ...data, [key]: orgId };
}

/** Devuelve los args con el filtro y los datos de empresa forzados. Función pura (se prueba aparte). */
export function scopeArgs(model: string, operation: string, args: unknown, orgId: string): Args {
  const key = model === 'Organization' ? 'id' : 'organizationId';
  const next: Args = isRecord(args) ? { ...args } : {};

  if (WHERE_OPERATIONS.has(operation)) {
    const condition =
      SHARED_READ_MODELS.has(model) && READ_OPERATIONS.has(operation)
        ? { OR: [{ [key]: null }, { [key]: orgId }] }
        : { [key]: orgId };
    next.where = scopeWhere(next.where, condition);
  }
  if (operation === 'upsert') {
    next.create = scopeData(next.create, key, orgId, model, operation);
  }
  if (
    (operation === 'update' || operation === 'updateMany' || operation === 'upsert') &&
    isRecord(next.data)
  ) {
    // Mover una fila a otra empresa está prohibido.
    if (key in next.data && next.data[key] !== orgId)
      throw new TenantViolationError(model, operation);
  }
  if (isRecord(next.update) && key in next.update && next.update[key] !== orgId) {
    throw new TenantViolationError(model, operation);
  }
  if (CREATE_OPERATIONS.has(operation)) {
    next.data = Array.isArray(next.data)
      ? next.data.map((row) => scopeData(row, key, orgId, model, operation))
      : scopeData(next.data, key, orgId, model, operation);
  }
  return next;
}

/**
 * Primera capa de aislamiento: inyecta `organizationId` (o `id` en Organization) en cada consulta
 * de modelos de empresa, según el contexto del request. Sin contexto, falla en vez de devolver todo.
 * Las relaciones anidadas (include/select) no pasan por aquí: ahí protege RLS, la segunda capa.
 */
export function tenantIsolation(getStore: () => TenantStore | undefined) {
  return Prisma.defineExtension({
    name: 'tenant-isolation',
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          if (model !== 'Organization' && !TENANT_MODELS.has(model)) return query(args);
          const store = getStore();
          if (store?.crossTenant === true) return query(args);
          const orgId = store?.orgId;
          if (orgId === undefined) throw new TenantContextError(model, operation);
          // Los args de Prisma son una unión por operación; scopeArgs conserva su forma.
          return query(scopeArgs(model, operation, args, orgId));
        },
      },
    },
  });
}
