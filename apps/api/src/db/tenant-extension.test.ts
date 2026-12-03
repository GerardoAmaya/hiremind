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
});
