/**
 * Constantes sin zod: valores de las listas cerradas como tuplas simples y patrones. Los esquemas
 * de zod se construyen a partir de ellas. El código del navegador que solo necesita los valores
 * (filtros y tarjetas de la página de empleos, beacon de métricas) los importa de aquí y no
 * arrastra zod a su bundle.
 */

/** Idiomas de la interfaz. */
export const LOCALE_VALUES = ['es', 'en'] as const;

export const JOB_CATEGORY_VALUES = [
  'ENGINEERING',
  'QA',
  'PRODUCT',
  'AUDIT',
  'ACCOUNTING',
  'HR',
] as const;

export const JOB_LEVEL_VALUES = ['JUNIOR', 'MID', 'SENIOR'] as const;

export const WORKPLACE_TYPE_VALUES = ['REMOTE', 'HYBRID', 'ONSITE'] as const;

/** Eventos que puede mandar el navegador al beacon de métricas. */
export const CAREERS_EVENT_TYPE_VALUES = ['view', 'apply_start'] as const;

/**
 * Slug que llega en la URL pública. Más amplio que el de edición: acepta los slugs generados al
 * registrar la empresa (pueden traer "--").
 */
export const ORG_SLUG_PARAM_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;

/** Versión del logo para invalidar cachés (?v=): aleatoria por subida, sin datos del archivo. */
export const LOGO_VERSION_PATTERN = /^[a-z0-9]{8,32}$/;

/** Topes del formulario de aplicación (la API los valida con zod; el navegador los muestra). */
export const APPLICATION_NAME_MAX = 120;
export const APPLICATION_MOTIVATION_MAX = 1000;
export const APPLICATION_LINKS_MAX = 3;
export const APPLICATION_LINK_MAX = 300;

/** Tope del CV en PDF (bytes). */
export const CV_MAX_BYTES = 5 * 1024 * 1024;
