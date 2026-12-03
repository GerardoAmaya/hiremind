import { describe, expect, it } from 'vitest';
import {
  createInvitationRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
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
});
