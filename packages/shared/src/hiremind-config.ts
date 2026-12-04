import { z } from 'zod';

/**
 * F4.6 · Repo base propio. `hiremind.yml` en la raíz del repo de la empresa declara cómo instalar,
 * arrancar y comprobar la app. Esquema en lista blanca (strict): un campo desconocido es error.
 *
 * Los comandos se ejecutan SIEMPRE dentro del sandbox del runner (contenedor sin secretos, con
 * topes de tiempo y memoria). Aun así se validan: una sola línea, sin NUL y con largo acotado,
 * para que nunca se interpolen saltos de línea en un script.
 *
 * Ejemplo:
 *   version: 1
 *   runtime: node22
 *   install: npm ci
 *   start: npm start
 *   port: 3000
 *   health: /health
 *   workdir: services/api   # opcional
 */

/** Nombre fijo del archivo en la raíz del repo. */
export const HIREMIND_CONFIG_FILE = 'hiremind.yml';
/** Tope del archivo de configuración (se rechaza antes de parsear el YAML). */
export const HIREMIND_CONFIG_MAX_BYTES = 4 * 1024;

/** Runtimes iniciales (imágenes del runner). El resto, bajo demanda. */
export const ORG_REPO_RUNTIMES = ['node22', 'python3.12', 'java21'] as const;
export const orgRepoRuntimeSchema = z.enum(ORG_REPO_RUNTIMES);
export type OrgRepoRuntime = z.infer<typeof orgRepoRuntimeSchema>;

// ---------------------------------------------------------------------------------------------
// Topes del repo base (validación al elegirlo, descarga del snapshot y runner)
// ---------------------------------------------------------------------------------------------

/** Tamaño máximo del snapshot (tarball comprimido y suma de blobs del árbol). */
export const ORG_REPO_MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;
/** Tope de bytes descomprimidos al extraer el tarball (anti bomba de compresión). */
export const ORG_REPO_MAX_EXTRACTED_BYTES = 100 * 1024 * 1024;
/** Número máximo de archivos del repo. */
export const ORG_REPO_MAX_FILES = 3000;
/** Tope de un archivo para entrar al contexto de la IA (los mayores se omiten). */
export const ORG_REPO_AI_FILE_MAX_BYTES = 12 * 1024;
/** Presupuesto total del contexto del repo que recibe la IA (árbol + archivos). */
export const ORG_REPO_AI_CONTEXT_MAX_BYTES = 60 * 1024;
/** Tope de `install` en el runner (segundos). */
export const ORG_REPO_INSTALL_TIMEOUT_SECONDS = 300;
/** Tope de `start` hasta que `health` responde (segundos). */
export const ORG_REPO_START_TIMEOUT_SECONDS = 60;
/** Archivos que puede escribir la solución de referencia sobre el snapshot. */
export const ORG_REPO_REFERENCE_MAX_FILES = 40;

/** Comando de una sola línea: sin saltos de línea ni NUL, largo acotado. */
const commandSchema = z
  .string()
  .max(500)
  .regex(/^[^\r\n\0]+$/, 'must be a single line without control characters')
  .refine((value) => value.trim().length > 0, 'must not be blank');

/** Ruta HTTP del health check: relativa al host, sin esquema, sin `..` ni `//` inicial. */
export const healthPathSchema = z
  .string()
  .max(200)
  .regex(
    /^\/(?!\/)(?!.*\.\.)[A-Za-z0-9._~\-/]*(?:\?[A-Za-z0-9._~\-=&]*)?$/,
    'must be an absolute path like /health',
  );

/** Directorio de trabajo relativo a la raíz del repo, sin `..` ni `/` inicial. */
export const workdirSchema = z
  .string()
  .max(200)
  .regex(
    /^(?!\/)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/,
    'must be a relative path inside the repository',
  );

export const hiremindConfigSchema = z
  .object({
    version: z.literal(1),
    runtime: orgRepoRuntimeSchema,
    install: commandSchema,
    start: commandSchema,
    port: z.number().int().min(1024).max(65535),
    health: healthPathSchema,
    workdir: workdirSchema.optional(),
  })
  .strict();
export type HiremindConfig = z.infer<typeof hiremindConfigSchema>;

/** Repo `owner/name` de GitHub (mismas reglas que GitHub). */
export const githubRepoFullNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/);

/** SHA de commit completo (40 hex, minúsculas). */
export const commitShaSchema = z.string().regex(/^[0-9a-f]{40}$/);

/** Id de instalación de la GitHub App (numérico, cabe en un entero seguro de JS). */
export const githubInstallationIdSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
