import type { ApiEnv } from '@hiremind/shared';
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
  HttpException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { API_ENV } from '../../config.js';
import { getTenantStore } from '../../db/tenant-context.js';
import { clientIp, clientIpOptions, ipRateKey } from '../client-ip.js';
import { type RateLimitRule, RateLimiter } from './rate-limiter.js';

/**
 * Regla con el criterio de conteo: por IP (por defecto), por empresa, por usuario autenticado o
 * por cuenta de candidato autenticada.
 */
export interface RateLimitPolicyRule extends RateLimitRule {
  by?: 'ip' | 'org' | 'user' | 'candidate';
}

/** Políticas por endpoint sensible. */
export const RATE_LIMITS = {
  register: { limit: 10, windowSeconds: 60 * 60 },
  login: { limit: 10, windowSeconds: 60 },
  refresh: { limit: 30, windowSeconds: 60 },
  invitationPreview: { limit: 30, windowSeconds: 60 },
  invitationAccept: { limit: 10, windowSeconds: 15 * 60 },
  // F2.5: entrada con Google (como el login, por IP).
  googleStart: { limit: 20, windowSeconds: 60 },
  googleCallback: { limit: 10, windowSeconds: 60 },
  googlePending: { limit: 30, windowSeconds: 60 },
  // F2: canje del magic link del candidato (fuerza bruta de tokens).
  candidateSession: { limit: 20, windowSeconds: 15 * 60 },
  // F2: tareas de IA y subidas, por empresa (van después del AuthGuard).
  jobDraft: { limit: 20, windowSeconds: 60 * 60, by: 'org' },
  cvUpload: { limit: 60, windowSeconds: 60 * 60, by: 'org' },
  // F3: tickets de voz del candidato (por IP) y rutas internas del gateway (por IP del gateway).
  voiceTicket: { limit: 20, windowSeconds: 15 * 60 },
  internalVoice: { limit: 600, windowSeconds: 60 },
  // F4: generación de retos (IA de pago, por empresa), acciones del candidato que llaman a
  // GitHub (por IP), resultados del runner y webhook de GitHub (por IP de origen).
  challengeGenerate: { limit: 10, windowSeconds: 60 * 60, by: 'org' },
  candidateGithub: { limit: 10, windowSeconds: 15 * 60 },
  candidateChallengeStart: { limit: 20, windowSeconds: 15 * 60 },
  // F4.5: autoguardado del entregable (cada pocos segundos durante hasta 3 horas).
  candidateDeliverableDraft: { limit: 300, windowSeconds: 15 * 60 },
  // F4.5b: subida del Excel de trabajo (CASE) y URL firmada del Excel del caso (por IP).
  candidateCaseEvidence: { limit: 30, windowSeconds: 15 * 60 },
  caseWorkbookUrl: { limit: 60, windowSeconds: 15 * 60 },
  runnerCallback: { limit: 600, windowSeconds: 60 },
  // F5: reintentar una calificación (vuelve a gastar IA) y sondeo del progreso, por empresa.
  gradeRetry: { limit: 10, windowSeconds: 60 * 60, by: 'org' },
  gradeEvents: { limit: 240, windowSeconds: 60, by: 'org' },
  // Campana de notificaciones: sondeo cada 25 s por pestaña, por usuario.
  notificationsRead: { limit: 120, windowSeconds: 60, by: 'user' },
  notificationsWrite: { limit: 60, windowSeconds: 60, by: 'user' },
  githubWebhook: { limit: 600, windowSeconds: 60 },
  // F4.6: conexión de la GitHub App de la empresa. Inicio y elección de repo por empresa (después
  // del AuthGuard); el callback de GitHub (sin sesión obligatoria) por IP.
  githubInstall: { limit: 10, windowSeconds: 15 * 60, by: 'org' },
  githubSetup: { limit: 20, windowSeconds: 15 * 60 },
  githubRepoSelect: { limit: 30, windowSeconds: 60 * 60, by: 'org' },
  // F6: regenerar el banco de la defensa (vuelve a gastar IA), por empresa; snapshot del
  // candidato durante su sesión (el editor lo pide al abrir y al reconectar), por IP.
  defenseBankRegenerate: { limit: 5, windowSeconds: 60 * 60, by: 'org' },
  defenseSnapshot: { limit: 60, windowSeconds: 15 * 60 },
  // Modo TECHNICAL_INTERVIEW: generar o regenerar preguntas de la vacante (IA), por empresa.
  technicalQuestions: { limit: 30, windowSeconds: 60 * 60, by: 'org' },
  behavioralQuestions: { limit: 30, windowSeconds: 60 * 60, by: 'org' },
  // F7: regenerar la narrativa del informe (vuelve a gastar IA) y exportar el PDF (CPU), por
  // empresa; resumen del candidato (puede encolar IA una vez) y "borrar mis datos", por IP.
  reportRegenerate: { limit: 5, windowSeconds: 60 * 60, by: 'org' },
  reportPdf: { limit: 30, windowSeconds: 60 * 60, by: 'org' },
  candidateFeedback: { limit: 60, windowSeconds: 15 * 60 },
  candidateDataDeletion: { limit: 5, windowSeconds: 60 * 60 },
  // Compartir el informe: crear enlaces (por usuario) y abrir la vista pública (por IP, sin sesión).
  reportShareCreate: { limit: 20, windowSeconds: 60 * 60, by: 'user' },
  reportShareView: { limit: 60, windowSeconds: 15 * 60 },
  // F8: demo pública (sin sesión, por IP; el cupo diario real vive en DemoStart), sesión y link
  // de la ronda en vivo (por empresa demo) y panel de la plataforma (por IP, además del guard).
  demoStart: { limit: 5, windowSeconds: 60 * 60 },
  demoSession: { limit: 120, windowSeconds: 15 * 60, by: 'org' },
  demoLiveLink: { limit: 10, windowSeconds: 15 * 60, by: 'org' },
  // Careers (sin sesión, por IP): lectura de la página pública, alta de aplicaciones (además del
  // límite por correo y Turnstile), confirmación y borrado por token.
  careersPublic: { limit: 120, windowSeconds: 60 },
  careersApply: { limit: 10, windowSeconds: 60 * 60 },
  careersConfirm: { limit: 20, windowSeconds: 15 * 60 },
  careersDelete: { limit: 5, windowSeconds: 60 * 60 },
  // Beacons de métricas (sin sesión, por IP): holgado para navegar varias vacantes, corto para
  // que nadie infle contadores a mano.
  careersEvents: { limit: 60, windowSeconds: 60 },
  // Subida del logo de la marca (solo OWNER), por empresa.
  careersLogo: { limit: 20, windowSeconds: 60 * 60, by: 'org' },
  // Marca fase B (solo OWNER), por empresa: holgado para ajustar el color con la vista previa.
  careersBrand: { limit: 30, windowSeconds: 60 * 60, by: 'org' },
  // Cuentas de candidato. Entrada (sin sesión, por IP; el link mágico además por correo en el
  // servicio) y acciones de la cuenta (por cuenta, después del CandidateAccountGuard). Importar
  // desde CV gasta IA: por IP aquí, y por cuenta y tope global diario en el servicio.
  candidateMagicLink: { limit: 10, windowSeconds: 60 * 60 },
  candidateMagicLinkVerify: { limit: 20, windowSeconds: 15 * 60 },
  // Vista previa del link (no lo consume): mismo tope que el canje (fuerza bruta de tokens).
  candidateMagicLinkPreview: { limit: 20, windowSeconds: 15 * 60 },
  candidateGoogleStart: { limit: 20, windowSeconds: 60 },
  candidateGoogleCallback: { limit: 10, windowSeconds: 60 },
  candidateRefresh: { limit: 30, windowSeconds: 60 },
  candidateAccount: { limit: 120, windowSeconds: 60, by: 'candidate' },
  candidateCvUpload: { limit: 20, windowSeconds: 60 * 60, by: 'candidate' },
  // Foto de perfil: subir, copiar la de Google (una descarga saliente) y quitar, como el CV.
  candidatePhoto: { limit: 20, windowSeconds: 60 * 60, by: 'candidate' },
  candidateImport: { limit: 10, windowSeconds: 24 * 60 * 60 },
  candidateExport: { limit: 10, windowSeconds: 60 * 60, by: 'candidate' },
  candidateDelete: { limit: 5, windowSeconds: 60 * 60, by: 'candidate' },
  // Reenviar el link de entrevista (manda correo): por cuenta aquí y por aplicación en el servicio.
  candidateResendInvitation: { limit: 5, windowSeconds: 60 * 60, by: 'candidate' },
  // "Ir a la entrevista": emite una sesión hm_cs (sin correo). Por cuenta; holgado para volver a
  // entrar varias veces durante la entrevista, corto para no servir de oráculo.
  candidateInterviewSession: { limit: 30, windowSeconds: 60 * 60, by: 'candidate' },
  platformAdmin: { limit: 120, windowSeconds: 60, by: 'user' },
  platformAdminWrite: { limit: 20, windowSeconds: 15 * 60, by: 'user' },
} as const satisfies Record<string, RateLimitPolicyRule>;

/** Bloqueo tras intentos fallidos de login, por cuenta (además del límite por IP). */
export const LOGIN_FAILURE_RULE: RateLimitRule = { limit: 10, windowSeconds: 15 * 60 };

export type RateLimitPolicy = keyof typeof RATE_LIMITS;

const RATE_LIMIT_KEY = 'hm:rate-limit';
export const RateLimit = (policy: RateLimitPolicy) => SetMetadata(RATE_LIMIT_KEY, policy);

export function tooManyRequests(res: Response, retryAfterSeconds: number): HttpException {
  res.setHeader('Retry-After', String(Math.max(1, retryAfterSeconds)));
  return new HttpException({ error: 'rate_limited', message: 'Too many requests' }, 429);
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimiter,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policy = this.reflector.get<RateLimitPolicy | undefined>(
      RATE_LIMIT_KEY,
      context.getHandler(),
    );
    if (policy === undefined) return true;
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const rule: RateLimitPolicyRule = RATE_LIMITS[policy];
    let subject: string;
    if (rule.by === 'org') {
      // Solo en rutas autenticadas: la empresa viene del JWT ya verificado por el AuthGuard.
      const orgId = getTenantStore()?.orgId;
      if (orgId === undefined) throw new Error('Org rate limit used without an authenticated org');
      subject = `org:${orgId}`;
    } else if (rule.by === 'user') {
      // Igual: el usuario viene del JWT ya verificado por el AuthGuard.
      const userId = getTenantStore()?.userId;
      if (userId === undefined)
        throw new Error('User rate limit used without an authenticated user');
      subject = `user:${userId}`;
    } else if (rule.by === 'candidate') {
      // Solo después del CandidateAccountGuard: la cuenta viene del JWT de candidato verificado.
      const accountId = getTenantStore()?.candidateAccountId;
      if (accountId === undefined) {
        throw new Error('Candidate rate limit used without an authenticated candidate');
      }
      subject = `candidate:${accountId}`;
    } else {
      // Nunca req.ip: clientIp ignora el X-Forwarded-For que manda el cliente (anti suplantación).
      // Las IPv6 cuentan por su /64 (ipRateKey) para que rotar direcciones no esquive el límite.
      subject = ipRateKey(clientIp(req, clientIpOptions(this.env)));
    }
    const result = await this.limiter.hit(`${policy}:${subject}`, rule);
    if (!result.allowed)
      throw tooManyRequests(http.getResponse<Response>(), result.retryAfterSeconds);
    return true;
  }
}
