import { isInsideRepoDir, type HiremindConfig } from '@hiremind/shared';

/**
 * Reto propio · nivel 2 (F4.6): la carpeta `hidden_tests` de hiremind.yml tiene los tests ocultos
 * de la empresa. NUNCA llega al candidato:
 * - el repo del candidato se crea vacío y recibe UN commit raíz con el snapshot filtrado por
 *   `stripHiddenTests` (sin fork ni copia de historial: ningún commit viejo los contiene);
 * - el filtro no distingue mayúsculas (quitar de más es seguro) y corre sobre rutas ya validadas
 *   por la extracción del tarball (sin `..`, sin symlinks);
 * - el runner los restaura del snapshot de la empresa solo dentro del sandbox al calificar.
 */
export function stripHiddenTests<T extends { path: string }>(
  entries: readonly T[],
  config: Pick<HiremindConfig, 'hidden_tests'>,
): T[] {
  const dir = config.hidden_tests;
  if (dir === undefined) return [...entries];
  return entries.filter((e) => !isInsideRepoDir(e.path, dir));
}

/** Archivos de los tests ocultos en el snapshot (ruta exacta, como los monta el runner). */
export function hiddenTestFileCount(
  entries: readonly { path: string }[],
  config: Pick<HiremindConfig, 'hidden_tests'>,
): number {
  const dir = config.hidden_tests;
  if (dir === undefined) return 0;
  return entries.filter((e) => e.path.startsWith(`${dir}/`)).length;
}
