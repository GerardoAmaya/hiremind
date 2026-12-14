/** Prefijo de los repos de vacante creados por HireMind (también los reconoce el filtro de repos internos). */
export const VACANCY_REPO_PREFIX = 'vacancy';

/**
 * Nombre del repo de la vacante: `vacancy-<slug del título>-<8 últimos hex del id>`. Determinista
 * (la misma vacante siempre da el mismo nombre, así un reintento nunca crea otro repo) y a prueba
 * de colisiones por el sufijo del id. Solo letras minúsculas, dígitos y guiones.
 */
export function vacancyRepoName(jobTitle: string, jobId: string): string {
  const slug = jobTitle
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  const suffix = jobId
    .replaceAll('-', '')
    .slice(-8)
    .toLowerCase()
    .replace(/[^a-f0-9]/g, '0');
  return `${VACANCY_REPO_PREFIX}-${slug.length > 0 ? `${slug}-` : ''}${suffix}`;
}
