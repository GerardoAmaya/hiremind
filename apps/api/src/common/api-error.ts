import { HttpException } from '@nestjs/common';
import type { HiringErrorCode, PlatformErrorCode } from '@hiremind/shared';

/** Códigos del contrato: los de F2 (hiring.ts) y los de la plataforma y la demo (F8). */
export type ErrorCode = HiringErrorCode | PlatformErrorCode;

/** Error de negocio con el código del contrato. El filtro global lo serializa como {error, message}. */
export class ApiError extends HttpException {
  constructor(
    status: number,
    readonly code: ErrorCode,
    message: string,
  ) {
    super({ error: code, message }, status);
  }
}

export const badRequest = (message = 'Invalid request') =>
  new ApiError(400, 'bad_request', message);
export const invalidCredentials = () =>
  new ApiError(401, 'invalid_credentials', 'Invalid email or password');
export const unauthorized = (message = 'Authentication required') =>
  new ApiError(401, 'unauthorized', message);
export const forbidden = (message = 'Forbidden') => new ApiError(403, 'forbidden', message);
export const notFound = (message = 'Not found') => new ApiError(404, 'not_found', message);
export const conflict = (message: string) => new ApiError(409, 'conflict', message);
export const quotaExceeded = () =>
  new ApiError(429, 'quota_exceeded', 'Daily AI quota reached for this organization');
export const aiUnavailable = () =>
  new ApiError(503, 'ai_unavailable', 'AI is temporarily unavailable, try again later');

// ---------- F8: plataforma, cuotas y demo ----------
export const orgSuspended = () =>
  new ApiError(403, 'org_suspended', 'This organization is suspended');
export const interviewQuotaExceeded = () =>
  new ApiError(
    429,
    'interview_quota_exceeded',
    'Daily interview quota reached for this organization',
  );
export const aiBudgetExceeded = () =>
  new ApiError(429, 'ai_budget_exceeded', 'Monthly AI budget reached for this organization');
export const demoFeatureDisabled = () =>
  new ApiError(403, 'demo_feature_disabled', 'This action is disabled in the demo');
export const demoQuotaExceeded = () =>
  new ApiError(429, 'demo_quota_exceeded', 'Too many demos from this network today');
export const demoCapacityReached = () =>
  new ApiError(503, 'demo_capacity_reached', 'The demo is at capacity, try again later');
export const demoLiveRoundUsed = () =>
  new ApiError(409, 'demo_live_round_used', 'The live round of this demo was already used');
/** F8 · Personas: cuenta suspendida por la plataforma (solo tras verificar la contraseña). */
export const accountSuspended = () =>
  new ApiError(403, 'account_suspended', 'This account is suspended');
// ---------- Decisiones y archivo de candidatos ----------
export const candidateArchived = () =>
  new ApiError(409, 'candidate_archived', 'The candidate is archived; restore it to invite again');
export const captchaFailed = () =>
  new ApiError(400, 'captcha_failed', 'Anti-abuse verification failed');
// ---------- Reglas del proceso ----------
export const decisionNotAllowed = (message: string) =>
  new ApiError(409, 'decision_not_allowed', message);
/** La vacante usa entrevista técnica por voz: sin reto de código (ni generar ni publicar). */
export const challengeNotApplicable = () =>
  new ApiError(
    409,
    'challenge_not_applicable',
    'This job uses a voice technical interview; it has no code challenge',
  );
