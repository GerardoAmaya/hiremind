import { describe, expect, it } from 'vitest';
import { scopeArgs, TenantViolationError } from './tenant-extension.js';

const ORG = '00000000-0000-4000-8000-00000000000a';
const OTHER = '00000000-0000-4000-8000-00000000000b';

describe('scopeArgs (Prisma tenant extension)', () => {
  it('adds the org filter to reads without dropping existing filters', () => {
    expect(scopeArgs('Membership', 'findMany', { where: { role: 'OWNER' } }, ORG)).toEqual({
      where: { role: 'OWNER', AND: [{ organizationId: ORG }] },
    });
    expect(scopeArgs('Membership', 'count', undefined, ORG)).toEqual({
      where: { AND: [{ organizationId: ORG }] },
    });
  });

  it('cannot be overridden by a filter on another org', () => {
    const scoped = scopeArgs('Invitation', 'findFirst', { where: { organizationId: OTHER } }, ORG);
    // Ambas condiciones con AND: la consulta a OTHER no devuelve nada.
    expect(scoped.where).toEqual({ organizationId: OTHER, AND: [{ organizationId: ORG }] });
  });

  it('keeps an existing AND clause', () => {
    const scoped = scopeArgs('AuditLog', 'deleteMany', { where: { AND: { action: 'x' } } }, ORG);
    expect(scoped.where).toEqual({ AND: [{ action: 'x' }, { organizationId: ORG }] });
  });

  it('scopes Organization by its id', () => {
    expect(scopeArgs('Organization', 'findUnique', { where: { id: OTHER } }, ORG)).toEqual({
      where: { id: OTHER, AND: [{ id: ORG }] },
    });
  });

  it('injects the org on create and rejects another org', () => {
    expect(scopeArgs('Invitation', 'create', { data: { email: 'a' } }, ORG)).toEqual({
      data: { email: 'a', organizationId: ORG },
    });
    expect(() =>
      scopeArgs('Invitation', 'create', { data: { organizationId: OTHER } }, ORG),
    ).toThrow(TenantViolationError);
    expect(() =>
      scopeArgs(
        'Invitation',
        'create',
        { data: { organization: { connect: { id: OTHER } } } },
        ORG,
      ),
    ).toThrow(TenantViolationError);
    expect(() =>
      scopeArgs(
        'AuditLog',
        'createMany',
        { data: [{ organizationId: ORG }, { organizationId: OTHER }] },
        ORG,
      ),
    ).toThrow(TenantViolationError);
  });

  it('rejects moving rows to another org', () => {
    expect(() =>
      scopeArgs('Membership', 'updateMany', { data: { organizationId: OTHER } }, ORG),
    ).toThrow(TenantViolationError);
    expect(() =>
      scopeArgs(
        'Membership',
        'upsert',
        { where: { id: 'x' }, create: { organizationId: ORG }, update: { organizationId: OTHER } },
        ORG,
      ),
    ).toThrow(TenantViolationError);
  });

  it('lets every org read global personas but only write its own', () => {
    expect(scopeArgs('Persona', 'findMany', { where: { role: 'DEFENSE' } }, ORG)).toEqual({
      where: {
        role: 'DEFENSE',
        AND: [{ OR: [{ organizationId: null }, { organizationId: ORG }] }],
      },
    });
    // Editar o borrar: solo filas de la empresa (una global nunca coincide).
    expect(scopeArgs('Persona', 'updateMany', { data: { name: 'x' } }, ORG)).toEqual({
      data: { name: 'x' },
      where: { AND: [{ organizationId: ORG }] },
    });
    expect(scopeArgs('Persona', 'delete', { where: { id: 'p' } }, ORG)).toEqual({
      where: { id: 'p', AND: [{ organizationId: ORG }] },
    });
    // Crear una persona global (organizationId null) desde la app está prohibido.
    expect(() =>
      scopeArgs('Persona', 'create', { data: { organizationId: null, name: 'x' } }, ORG),
    ).toThrow(TenantViolationError);
  });

  it('scopes the F2 tables by organizationId', () => {
    for (const model of ['Job', 'Candidate', 'Interview', 'AiCall']) {
      expect(scopeArgs(model, 'findMany', {}, ORG)).toEqual({
        where: { AND: [{ organizationId: ORG }] },
      });
      expect(() => scopeArgs(model, 'create', { data: { organizationId: OTHER } }, ORG)).toThrow(
        TenantViolationError,
      );
    }
  });
});
