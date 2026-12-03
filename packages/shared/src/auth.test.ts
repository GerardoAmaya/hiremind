import { describe, expect, it } from 'vitest';
import {
  createInvitationRequestSchema,
  googleCompleteRequestSchema,
  loginRequestSchema,
  parseGoogleErrorCode,
  registerRequestSchema,
  sanitizeReturnTo,
} from './auth.js';

describe('auth contract', () => {
  it('normaliza el email antes de validarlo', () => {
    const parsed = loginRequestSchema.parse({ email: '  Ana@Example.COM ', password: 'x' });
    expect(parsed.email).toBe('ana@example.com');
  });

  it('rechaza emails inválidos y campos extra', () => {
    expect(loginRequestSchema.safeParse({ email: 'no-es-email', password: 'x' }).success).toBe(
      false,
    );
    expect(
      createInvitationRequestSchema.safeParse({ email: 'a@b.co', role: 'OWNER', extra: 1 }).success,
    ).toBe(false);
  });

  it('exige contraseñas de 12 a 128 caracteres', () => {
    const base = { email: 'a@b.co', name: 'Ana', organizationName: 'Acme' };
    expect(registerRequestSchema.safeParse({ ...base, password: 'corta' }).success).toBe(false);
    expect(registerRequestSchema.safeParse({ ...base, password: 'x'.repeat(129) }).success).toBe(
      false,
    );
    expect(registerRequestSchema.parse({ ...base, password: 'x'.repeat(12) }).locale).toBe('es');
  });

  describe('google', () => {
    it('acepta solo rutas relativas dentro de /app como returnTo', () => {
      expect(sanitizeReturnTo('/app')).toBe('/app');
      expect(sanitizeReturnTo('/app/jobs/123?tab=cv#top')).toBe('/app/jobs/123?tab=cv#top');
      for (const attack of [
        '//evil.com',
        '/app//evil.com',
        '/\\evil.com',
        '/app\\..\\evil',
        'https://evil.com/app',
        'javascript:alert(1)',
        '/application',
        '/login',
        '/app/\u0000',
        ' /app',
        '/app/%0d%0a:x',
        '',
        'x'.repeat(600),
      ]) {
        expect(sanitizeReturnTo(attack)).toBeNull();
      }
      expect(sanitizeReturnTo(42)).toBeNull();
    });

    it('reconoce solo los códigos de error conocidos', () => {
      expect(parseGoogleErrorCode('google_state')).toBe('google_state');
      expect(parseGoogleErrorCode('<script>')).toBeNull();
      expect(parseGoogleErrorCode(undefined)).toBeNull();
    });

    it('complete es una lista blanca estricta (no se puede pedir isPlatformAdmin)', () => {
      expect(googleCompleteRequestSchema.parse({ organizationName: ' Acme ' })).toEqual({
        organizationName: 'Acme',
        locale: 'es',
      });
      expect(
        googleCompleteRequestSchema.safeParse({ organizationName: 'Acme', isPlatformAdmin: true })
          .success,
      ).toBe(false);
    });
  });
});
