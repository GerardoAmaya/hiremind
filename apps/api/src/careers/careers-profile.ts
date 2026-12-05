import {
  companySizeSchema,
  EMPTY_CAREERS_PROFILE,
  LOGO_VERSION_PATTERN,
  type CareersProfile,
} from '@hiremind/shared';

interface ProfileRow {
  about: string | null;
  website: string | null;
  size: string | null;
  industry: string | null;
  logoKey: string | null;
  logoVersion: string | null;
  logoWidth: number | null;
  logoHeight: number | null;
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
    // Sin logo vigente no hay dimensiones (la web decide con ellas si el logo va al JSON-LD).
    logoWidth: version !== null ? row.logoWidth : null,
    logoHeight: version !== null ? row.logoHeight : null,
  };
}
