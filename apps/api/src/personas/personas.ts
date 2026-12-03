import { Controller, Get, Injectable, UseGuards } from '@nestjs/common';
import type { Persona } from '@hiremind/shared';
import { AuthGuard, OrgAccessGuard, RolesGuard } from '../auth/guards.js';
import { DbService } from '../db/db.service.js';
import type { Persona as PersonaRow } from '../generated/prisma/client.js';

export function toPersona(row: PersonaRow): Persona {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    language: row.language,
    voice: row.voice,
    personality: row.personality,
    avatarUrl: row.avatarUrl,
    global: row.organizationId === null,
  };
}

@Injectable()
export class PersonasService {
  constructor(private readonly db: DbService) {}

  /** Globales + propias de la empresa (la extensión agrega el filtro; RLS lo repite). */
  async list(): Promise<{ items: Persona[] }> {
    const rows = await this.db.tenant((tx) =>
      tx.persona.findMany({ orderBy: [{ role: 'asc' }, { language: 'asc' }, { name: 'asc' }] }),
    );
    return { items: rows.map(toPersona) };
  }
}

@Controller('v1/orgs/:orgId/personas')
@UseGuards(AuthGuard, OrgAccessGuard, RolesGuard)
export class PersonasController {
  constructor(private readonly personas: PersonasService) {}

  @Get()
  list(): Promise<{ items: Persona[] }> {
    return this.personas.list();
  }
}
