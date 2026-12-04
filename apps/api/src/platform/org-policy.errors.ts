import { AiError } from '@hiremind/ai';

/**
 * La empresa llegó al 100 % de su tope mensual de IA (F8). Es un AiError (`budget_exceeded`) para
 * que los procesadores en segundo plano lo traten como cualquier corte de IA (sin reintentos,
 * falla controlada); en HTTP el filtro global lo responde 429 `ai_budget_exceeded`.
 */
export class OrgAiBudgetError extends AiError {
  constructor() {
    super('budget_exceeded', 'Organization monthly AI budget reached');
    this.name = 'OrgAiBudgetError';
  }
}

/** La empresa está suspendida por la plataforma: su IA en segundo plano no corre. */
export class OrgSuspendedAiError extends AiError {
  constructor() {
    super('provider_unavailable', 'Organization is suspended');
    this.name = 'OrgSuspendedAiError';
  }
}

/** Una empresa demo nunca llega a un proveedor real de IA (ver DemoAwareAiService). */
export class DemoAiBlockedError extends AiError {
  constructor() {
    super('provider_unavailable', 'Real AI is disabled in demo organizations');
    this.name = 'DemoAiBlockedError';
  }
}
