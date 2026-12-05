import { randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { CareersBrandValues, CareersProfileValues } from '@hiremind/shared';
import { audit } from '../audit/audit.js';
import type { AuthContext } from '../auth/guards.js';
import { demoFeatureDisabled } from '../common/api-error.js';
import { DbService } from '../db/db.service.js';
import { OrgPolicyService } from '../platform/org-policy.service.js';
import { brandingLogoKey, StorageService } from '../storage/storage.service.js';
import { brandColumns } from './careers-profile.js';
import { sanitizeLogo } from './logo-image.js';

const EXTENSION = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as const;

/** Versión aleatoria del logo (?v=): solo [a-z0-9], sin nada derivado del archivo. */
function newLogoVersion(): string {
  return randomBytes(10).toString('hex');
}

/**
 * Marca de la página pública (solo OWNER, el controlador lo exige con @Roles). Todo va por
 * db.tenant (extensión + RLS): la fila es la de la empresa del contexto o no existe. Una demo no
 * tiene página pública y no puede editar su marca.
 */
@Injectable()
export class CareersProfileService {
  private readonly logger = new Logger('CareersProfile');

  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly policy: OrgPolicyService,
  ) {}

  async updateProfile(auth: AuthContext, input: CareersProfileValues): Promise<void> {
    if (await this.policy.isDemo(auth.orgId)) throw demoFeatureDisabled();
    await this.db.tenant(async (tx) => {
      await tx.careersProfile.upsert({
        where: { organizationId: auth.orgId },
        create: { organizationId: auth.orgId, ...input },
        update: input,
      });
      // Sin el texto: solo qué campos quedaron con valor.
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'careers.profile_updated',
        targetType: 'Organization',
        targetId: auth.orgId,
        after: {
          about: input.about !== null,
          website: input.website !== null,
          size: input.size,
          industry: input.industry !== null,
        },
      });
    });
  }

  /**
   * Marca fase B (color, lema, compromiso de respuesta, datos, valores, beneficios y redes). Se
   * reemplaza completa: lo que no viene queda vacío. La auditoría guarda qué campos quedaron con
   * valor y el color (público y sin datos personales), nunca los textos.
   */
  async updateBrand(auth: AuthContext, input: CareersBrandValues): Promise<void> {
    if (await this.policy.isDemo(auth.orgId)) throw demoFeatureDisabled();
    const data = brandColumns(input);
    await this.db.tenant(async (tx) => {
      await tx.careersProfile.upsert({
        where: { organizationId: auth.orgId },
        create: { organizationId: auth.orgId, ...data },
        update: data,
      });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'careers.brand_updated',
        targetType: 'Organization',
        targetId: auth.orgId,
        after: {
          brandColor: input.brandColor,
          tagline: input.tagline !== null,
          responseSlaDays: input.responseSlaDays,
          foundedYear: input.foundedYear,
          headquarters: input.headquarters !== null,
          values: input.values.length,
          perks: input.perks.length,
          socialLinks: Object.keys(input.socialLinks),
        },
      });
    });
  }

  /**
   * Sube o reemplaza el logo: se valida y limpia (sanitizeLogo), se guarda con llave aleatoria y
   * después se borra el anterior. Si la base falla, se borra el nuevo (sin huérfanos).
   */
  async uploadLogo(auth: AuthContext, bytes: Uint8Array, declaredType: string): Promise<void> {
    if (await this.policy.isDemo(auth.orgId)) throw demoFeatureDisabled();
    const logo = sanitizeLogo(bytes, declaredType);
    const key = brandingLogoKey(auth.orgId, EXTENSION[logo.contentType]);
    await this.storage.put({
      key,
      body: logo.bytes,
      contentType: logo.contentType,
      contentDisposition: `inline; filename="logo.${EXTENSION[logo.contentType]}"`,
    });
    const data = {
      logoKey: key,
      logoContentType: logo.contentType,
      logoSizeBytes: logo.bytes.byteLength,
      logoWidth: logo.width,
      logoHeight: logo.height,
      logoVersion: newLogoVersion(),
    };
    let previous: string | null;
    try {
      previous = await this.db.tenant(async (tx) => {
        const current = await tx.careersProfile.findUnique({
          where: { organizationId: auth.orgId },
          select: { logoKey: true },
        });
        await tx.careersProfile.upsert({
          where: { organizationId: auth.orgId },
          create: { organizationId: auth.orgId, ...data },
          update: data,
        });
        await audit(tx, {
          organizationId: auth.orgId,
          actorId: auth.userId,
          action: 'careers.logo_updated',
          targetType: 'Organization',
          targetId: auth.orgId,
          after: {
            contentType: logo.contentType,
            bytes: logo.bytes.byteLength,
            width: logo.width,
            height: logo.height,
          },
        });
        return current?.logoKey ?? null;
      });
    } catch (error) {
      await this.storage.delete(key).catch(() => {
        this.logger.warn('Could not delete an orphan logo');
      });
      throw error;
    }
    if (previous !== null && previous !== key) {
      await this.storage.delete(previous).catch(() => {
        this.logger.warn('Could not delete a replaced logo');
      });
    }
  }

  async deleteLogo(auth: AuthContext): Promise<void> {
    if (await this.policy.isDemo(auth.orgId)) throw demoFeatureDisabled();
    const previous = await this.db.tenant(async (tx) => {
      const current = await tx.careersProfile.findUnique({
        where: { organizationId: auth.orgId },
        select: { logoKey: true },
      });
      if (current?.logoKey == null) return null;
      await tx.careersProfile.update({
        where: { organizationId: auth.orgId },
        data: {
          logoKey: null,
          logoContentType: null,
          logoSizeBytes: null,
          logoWidth: null,
          logoHeight: null,
          logoVersion: null,
        },
      });
      await audit(tx, {
        organizationId: auth.orgId,
        actorId: auth.userId,
        action: 'careers.logo_deleted',
        targetType: 'Organization',
        targetId: auth.orgId,
      });
      return current.logoKey;
    });
    if (previous !== null) {
      await this.storage.delete(previous).catch(() => {
        this.logger.warn('Could not delete a removed logo');
      });
    }
  }
}
