import { z } from 'zod';
import {
  aiErrorCodeSchema,
  candidateErrorCodeSchema,
  errorCodeSchema,
  platformErrorCodeSchema,
  processRuleErrorCodeSchema,
  type CandidateErrorCode,
  type ErrorCode,
  type PlatformErrorCode,
  type ProcessRuleErrorCode,
} from '@hiremind/shared';

/**
 * Códigos que ve la UI: los del contrato de auth, los de IA de F2 (`quota_exceeded` 429 y
 * `ai_unavailable` 503, ver aiErrorCodeSchema), los de la plataforma de F8 (empresa suspendida,
 * cuotas, demo; ver platformErrorCodeSchema), `candidate_archived` (409 al invitar a un candidato
 * archivado), las reglas del proceso (`decision_not_allowed`, `challenge_not_applicable`) y dos
 * fallos del lado del cliente.
 */
export type ApiErrorCode =
  | ErrorCode
  | PlatformErrorCode
  | CandidateErrorCode
  | ProcessRuleErrorCode
  | 'quota_exceeded'
  | 'ai_unavailable'
  | 'network'
  | 'invalid_response';

// Lista blanca: solo estos códigos llegan a la UI; cualquier otro se deduce del estado HTTP.
const errorBodySchema = z.object({
  error: z.union([
    errorCodeSchema,
    aiErrorCodeSchema,
    platformErrorCodeSchema,
    candidateErrorCodeSchema,
    processRuleErrorCodeSchema,
  ]),
  message: z.string(),
});

/** Error tipado de la API. Nunca lleva tokens ni el cuerpo crudo de la respuesta. */
export class ApiError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

// Si la API (o un proxy intermedio) responde sin el formato del contrato, deducimos el código del estado.
function codeFromStatus(status: number): ErrorCode {
  if (status === 400 || status === 422) return 'bad_request';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limited';
  return 'internal';
}

/** Convierte una respuesta no-2xx en ApiError validando el cuerpo con el esquema del contrato. */
export async function toApiError(response: Response): Promise<ApiError> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Cuerpo vacío o no JSON: usamos el código derivado del estado.
  }
  const parsed = errorBodySchema.safeParse(body);
  if (parsed.success) {
    if (parsed.data.error === ORG_SUSPENDED) announceOrgSuspended();
    return new ApiError(parsed.data.error, response.status, parsed.data.message);
  }
  return new ApiError(codeFromStatus(response.status), response.status, response.statusText);
}

/** Evento de ventana que avisa a la carcasa de /app que la empresa quedó suspendida. */
export const ORG_SUSPENDED_EVENT = 'hm:org-suspended';
const ORG_SUSPENDED: PlatformErrorCode = 'org_suspended';

/**
 * Cualquier ruta de empresa puede responder 403 `org_suspended` a mitad de sesión: en vez de
 * repartir el manejo por cada pantalla, se avisa una sola vez a la carcasa, que pinta el estado.
 */
function announceOrgSuspended(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(ORG_SUSPENDED_EVENT));
}
