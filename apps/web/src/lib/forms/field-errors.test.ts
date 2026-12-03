import { loginRequestSchema, registerRequestSchema } from '@hiremind/shared';
import { describe, expect, it } from 'vitest';
import { validateForm } from './field-errors';

describe('validateForm', () => {
  it('returns parsed data (normalized by the shared schema) when valid', () => {
    const result = validateForm(loginRequestSchema, { email: 'Ada@Acme.dev', password: 'x' });
    expect(result).toEqual({ ok: true, data: { email: 'ada@acme.dev', password: 'x' } });
  });

  it('maps register issues to one reason per field', () => {
    const result = validateForm(registerRequestSchema, {
      email: 'not-an-email',
      password: 'short',
      name: '',
      organizationName: 'x'.repeat(101),
      locale: 'es',
    });
    expect(result).toEqual({
      ok: false,
      errors: {
        email: { kind: 'invalidEmail' },
        password: { kind: 'tooShort', min: 12 },
        name: { kind: 'required' },
        organizationName: { kind: 'tooLong', max: 100 },
      },
    });
  });

  it('reports empty strings as required', () => {
    const result = validateForm(loginRequestSchema, { email: '', password: '' });
    expect(result).toEqual({
      ok: false,
      errors: { email: { kind: 'required' }, password: { kind: 'required' } },
    });
  });
});
