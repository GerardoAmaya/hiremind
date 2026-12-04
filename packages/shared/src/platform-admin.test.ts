import { describe, expect, it } from 'vitest';
import { sessionResponseSchema } from './auth.js';
import { demoLiveRoundLinkSchema, demoStartRequestSchema } from './demo.js';
import {
  computeBudgetStatus,
  platformOrgListQuerySchema,
  platformQuotaUpdateRequestSchema,
  platformSuspendRequestSchema,
} from './platform-admin.js';

describe('computeBudgetStatus (cuota de IA 80 / 100 %)', () => {
  it('OK por debajo del 80 %', () => {
    expect(computeBudgetStatus(0.79, 1)).toEqual({
      capUsd: 1,
      spentUsd: 0.79,
      ratio: 0.79,
      state: 'OK',
    });
  });

  it('WARNING desde el 80 % exacto y EXCEEDED desde el 100 %', () => {
    expect(computeBudgetStatus(0.8, 1).state).toBe('WARNING');
    expect(computeBudgetStatus(0.9999, 1).state).toBe('WARNING');
    expect(computeBudgetStatus(1, 1).state).toBe('EXCEEDED');
    expect(computeBudgetStatus(3, 2).ratio).toBe(1.5);
  });

  it('un tope de 0 significa sin IA: siempre EXCEEDED', () => {
    expect(computeBudgetStatus(0, 0).state).toBe('EXCEEDED');
    expect(computeBudgetStatus(0.5, 0)).toMatchObject({ ratio: 1, state: 'EXCEEDED' });
  });

  it('normaliza valores negativos o no finitos', () => {
    expect(computeBudgetStatus(-1, 2)).toMatchObject({ spentUsd: 0, state: 'OK' });
    expect(computeBudgetStatus(Number.NaN, 2)).toMatchObject({ spentUsd: 0, state: 'OK' });
  });
});

describe('contrato del panel de plataforma', () => {
  it('exige al menos una cuota y un motivo', () => {
    expect(platformQuotaUpdateRequestSchema.safeParse({ reason: 'ajuste mensual' }).success).toBe(
      false,
    );
    expect(
      platformQuotaUpdateRequestSchema.safeParse({ interviewsPerDay: 10, reason: 'corto' }).success,
    ).toBe(false);
    expect(
      platformQuotaUpdateRequestSchema.safeParse({
        interviewsPerDay: null,
        monthlyAiBudgetUsd: 2.5,
        reason: 'cliente piloto con más volumen',
      }).success,
    ).toBe(true);
  });

  it('rechaza topes fuera de rango, con más de 2 decimales o campos extra', () => {
    const reason = 'cliente piloto con más volumen';
    for (const body of [
      { monthlyAiBudgetUsd: 1000.01, reason },
      { monthlyAiBudgetUsd: 1.234, reason },
      { interviewsPerDay: -1, reason },
      { interviewsPerDay: 5, reason, isPlatformAdmin: true },
    ]) {
      expect(platformQuotaUpdateRequestSchema.safeParse(body).success).toBe(false);
    }
  });

  it('suspender exige motivo de 10 a 500 caracteres', () => {
    expect(platformSuspendRequestSchema.safeParse({ reason: 'abuso' }).success).toBe(false);
    expect(platformSuspendRequestSchema.safeParse({ reason: 'x'.repeat(501) }).success).toBe(false);
    expect(
      platformSuspendRequestSchema.safeParse({ reason: 'abuso del demo público' }).success,
    ).toBe(true);
  });

  it('acota la paginación y la búsqueda del listado', () => {
    expect(platformOrgListQuerySchema.parse({})).toMatchObject({
      sort: 'createdAt',
      order: 'desc',
      page: 1,
      pageSize: 20,
    });
    expect(platformOrgListQuerySchema.safeParse({ pageSize: '51' }).success).toBe(false);
    expect(platformOrgListQuerySchema.safeParse({ q: 'x'.repeat(101) }).success).toBe(false);
    expect(platformOrgListQuerySchema.safeParse({ sort: 'password' }).success).toBe(false);
    expect(platformOrgListQuerySchema.parse({ includeDemo: 'true' }).includeDemo).toBe(true);
  });
});

describe('contrato del demo', () => {
  it('el idioma por defecto es es y no acepta campos extra', () => {
    expect(demoStartRequestSchema.parse({})).toEqual({ locale: 'es' });
    expect(demoStartRequestSchema.safeParse({ orgId: 'x' }).success).toBe(false);
  });

  it('el link de la ronda en vivo es una ruta relativa /i/<token>', () => {
    expect(
      demoLiveRoundLinkSchema.safeParse({
        candidatePath: `/i/${'a'.repeat(43)}`,
        expiresAt: new Date().toISOString(),
      }).success,
    ).toBe(true);
    expect(
      demoLiveRoundLinkSchema.safeParse({
        candidatePath: `https://evil.test/i/${'a'.repeat(43)}`,
        expiresAt: new Date().toISOString(),
      }).success,
    ).toBe(false);
  });

  it('la sesión sigue aceptando respuestas sin los campos de F8', () => {
    const base = {
      user: {
        id: '00000000-0000-7000-8000-000000000001',
        email: 'a@b.co',
        name: 'A',
        locale: 'es',
      },
      organization: { id: '00000000-0000-7000-8000-000000000002', name: 'Org', slug: 'org' },
      role: 'OWNER',
    };
    expect(sessionResponseSchema.safeParse(base).success).toBe(true);
  });
});
