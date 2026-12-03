import { createHmac, timingSafeEqual } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import {
  INTERNAL_SIGNATURE_HEADER,
  INTERNAL_SIGNATURE_MAX_SKEW_SECONDS,
  type ApiEnv,
} from '@hiremind/shared';
import type { Request } from 'express';
import { unauthorized } from '../common/api-error.js';
import { API_ENV } from '../config.js';

/** Request con el cuerpo crudo que guarda el parser de las rutas internas (ver bootstrap.ts). */
export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

const SIGNATURE = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/;

function hmac(secret: string, timestamp: string, rawBody: Buffer): Buffer {
  return createHmac('sha256', secret).update(`${timestamp}.`, 'utf8').update(rawBody).digest();
}

/** Firma un cuerpo como lo hace el gateway (la usan los tests y el doble del gateway). */
export function signInternalBody(
  secret: string,
  rawBody: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const t = String(nowSeconds);
  return `t=${t},v1=${hmac(secret, t, Buffer.from(rawBody, 'utf8')).toString('hex')}`;
}

/**
 * Verifica `x-hm-signature: t=<unix>,v1=<hex HMAC-SHA256(secret, `${t}.${rawBody}`)>`: formato
 * exacto, reloj dentro de ±300 s y comparación en tiempo constante sobre los bytes crudos.
 */
export function verifyInternalSignature(
  header: string | undefined,
  rawBody: Buffer,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (header === undefined || header.length > 200) return false;
  const match = SIGNATURE.exec(header);
  if (match?.[1] === undefined || match[2] === undefined) return false;
  const timestamp = Number(match[1]);
  if (Math.abs(nowSeconds - timestamp) > INTERNAL_SIGNATURE_MAX_SKEW_SECONDS) return false;
  const expected = hmac(secret, match[1], rawBody);
  const received = Buffer.from(match[2], 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

/**
 * Rutas internas gateway de voz -> API: solo con la firma HMAC del secreto compartido. Sin
 * cookies ni CORS (el navegador nunca llega aquí).
 */
@Injectable()
export class InternalSignatureGuard implements CanActivate {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<RawBodyRequest>();
    const header = req.headers[INTERNAL_SIGNATURE_HEADER];
    const rawBody = req.rawBody ?? Buffer.alloc(0);
    const value = Array.isArray(header) ? undefined : header;
    if (!verifyInternalSignature(value, rawBody, this.env.INTERNAL_API_SECRET)) {
      throw unauthorized('Invalid signature');
    }
    return true;
  }
}
