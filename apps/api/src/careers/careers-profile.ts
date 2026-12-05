import {
  BRAND_HEX_PATTERN,
  careersValueSchema,
  companySizeSchema,
  countryCodeSchema,
  deriveBrandTokens,
  EMPTY_CAREERS_BRAND,
  EMPTY_CAREERS_PROFILE,
  LOGO_VERSION_PATTERN,
  safeSocialLink,
  SOCIAL_NETWORKS,
  type CareersBrand,
  type CareersBrandValues,
  type CareersProfile,
  type PublicOrganization,
  type SocialLinks,
} from '@hiremind/shared';
import type { Prisma } from '../generated/prisma/client.js';

interface ProfileRow {
  about: string | null;
  website: string | null;
  size: string | null;
  industry: string | null;
  logoKey: string | null;
  logoVersion: string | null;
}

/**
 * Perfil público de la empresa desde su fila (o vacío si no tiene). Solo campos publicables: la
 * llave del logo en R2 nunca sale; la web arma la URL con el slug y `logoVersion`.
 */
export function profileOf(row: ProfileRow | null): CareersProfile {
  if (row === null) return EMPTY_CAREERS_PROFILE;
  const size = companySizeSchema.safeParse(row.size);
  const version =
    row.logoKey !== null && row.logoVersion !== null && LOGO_VERSION_PATTERN.test(row.logoVersion)
      ? row.logoVersion
      : null;
  return {
    about: row.about,
    website: row.website,
    size: size.success ? size.data : null,
    industry: row.industry,
    logoVersion: version,
  };
}

interface BrandRow {
  brandColor: string | null;
  careersTagline: string | null;
  responseSlaDays: number | null;
  foundedYear: number | null;
  hqCity: string | null;
  hqCountry: string | null;
  careersValues: Prisma.JsonValue;
  // Prisma tipa la lista como string[], pero la columna admite NULL (las listas de Prisma no
  // llevan NOT NULL): se trata como posible null al leer.
  careersPerks: string[] | null;
  socialLinks: Prisma.JsonValue;
}

/**
 * Marca fase B desde su fila. Todo se vuelve a validar al leer (defensa en profundidad además del
 * CHECK): un valor que no cumple el contrato se omite, nunca llega a la página tal cual.
 */
export function brandOf(row: BrandRow | null): CareersBrand {
  if (row === null) return EMPTY_CAREERS_BRAND;
  const country = countryCodeSchema.safeParse(row.hqCountry);
  const values = Array.isArray(row.careersValues)
    ? row.careersValues.flatMap((value) => {
        const parsed = careersValueSchema.safeParse(value);
        return parsed.success ? [parsed.data] : [];
      })
    : [];
  const stored =
    row.socialLinks !== null &&
    typeof row.socialLinks === 'object' &&
    !Array.isArray(row.socialLinks)
      ? row.socialLinks
      : {};
  const socialLinks: SocialLinks = {};
  for (const network of SOCIAL_NETWORKS) {
    const link = safeSocialLink(network, stored[network]);
    if (link !== null) socialLinks[network] = link;
  }
  return {
    brandColor:
      row.brandColor !== null && BRAND_HEX_PATTERN.test(row.brandColor) ? row.brandColor : null,
    tagline: row.careersTagline,
    responseSlaDays: row.responseSlaDays,
    foundedYear: row.foundedYear,
    headquarters:
      row.hqCity !== null && country.success ? { city: row.hqCity, country: country.data } : null,
    values,
    perks: Array.isArray(row.careersPerks)
      ? row.careersPerks.filter((perk): perk is string => typeof perk === 'string')
      : [],
    socialLinks,
  };
}

/** Columnas de la fila a partir de la marca ya validada (careersBrandInputSchema). */
export function brandColumns(input: CareersBrandValues) {
  return {
    brandColor: input.brandColor,
    careersTagline: input.tagline,
    responseSlaDays: input.responseSlaDays,
    foundedYear: input.foundedYear,
    hqCity: input.headquarters?.city ?? null,
    hqCountry: input.headquarters?.country ?? null,
    careersValues: input.values,
    careersPerks: input.perks,
    socialLinks: input.socialLinks,
  } satisfies Prisma.CareersProfileUncheckedUpdateInput;
}

/**
 * Lo que la página pública muestra de la marca fase B. El color viaja ya convertido en tokens AA
 * por tema (deriveBrandTokens): se derivan al leer, así una mejora del algoritmo llega a todas las
 * empresas sin migrar datos. Un color que no alcanza el contraste da null (ámbar del sistema).
 */
export function publicBrandOf(
  row: BrandRow | null,
): Pick<
  PublicOrganization,
  | 'tagline'
  | 'brand'
  | 'responseSlaDays'
  | 'foundedYear'
  | 'headquarters'
  | 'values'
  | 'perks'
  | 'socialLinks'
> {
  const { brandColor, ...rest } = brandOf(row);
  return { ...rest, brand: deriveBrandTokens(brandColor) };
}
