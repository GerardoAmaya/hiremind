/**
 * Host de las URLs firmadas de Cloudflare R2: grabaciones de las rondas de voz (media-src) y la
 * foto de perfil de la cuenta de candidato (img-src).
 */
export const R2_MEDIA_ORIGIN = 'https://*.r2.cloudflarestorage.com';

/**
 * Orígenes extra para media-src (p. ej. el S3 local en desarrollo), separados por comas en la
 * variable de servidor MEDIA_SRC_ORIGINS. Solo se aceptan orígenes http(s) válidos; lo demás se
 * descarta para no abrir la CSP por un error de configuración.
 */
export function mediaOrigins(raw: string | undefined): string[] {
  const origins = new Set<string>([R2_MEDIA_ORIGIN]);
  for (const part of (raw ?? '').split(',')) {
    const value = part.trim();
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' || url.protocol === 'http:') origins.add(url.origin);
    } catch {
      // No es una URL: se ignora.
    }
  }
  return [...origins];
}

/**
 * ¿Puede esta página mostrar la foto de perfil del candidato? Solo las de la cuenta (/candidate/*)
 * y las de empleos con el menú de la cuenta y el panel "Aplicar con mi perfil" (/careers/*), nunca
 * la insertable (sin sesión) ni el resto de la app: ahí img-src no suma el almacenamiento.
 */
export function showsCandidatePhoto(pathname: string, embed: boolean): boolean {
  if (embed) return false;
  return /^\/(candidate|careers)(\/|$)/.test(pathname);
}

/** Construye la CSP estricta con nonce. Pura para poder probarla. */
export function buildCsp(options: {
  nonce: string;
  isDev: boolean;
  connectSrc: readonly string[];
  /** Orígenes de audio (URLs firmadas de grabaciones). */
  mediaSrc?: readonly string[];
  /** Orígenes de imágenes firmadas (foto de perfil del candidato en R2). */
  imgSrc?: readonly string[];
  /** Orígenes de iframes permitidos (solo Turnstile si está configurado). Vacío = 'none'. */
  frameSrc?: readonly string[];
  /**
   * Quién puede enmarcar esta página. Vacío (por defecto) = 'none'. Solo la página insertable de
   * vacantes pasa ['*'] (ver lib/careers/embed.ts).
   */
  frameAncestors?: readonly string[];
}): string {
  const {
    nonce,
    isDev,
    connectSrc,
    mediaSrc = [],
    imgSrc = [],
    frameSrc = [],
    frameAncestors = [],
  } = options;
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    // 'strict-dynamic': solo scripts con nonce y los que ellos carguen.
    // 'wasm-unsafe-eval' permite SOLO compilar WebAssembly (decodificador del avatar), no eval de JS.
    'script-src': [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      "'wasm-unsafe-eval'",
      ...(isDev ? ["'unsafe-eval'"] : []),
    ],
    'style-src': ["'self'", isDev ? "'unsafe-inline'" : `'nonce-${nonce}'`],
    // blob: para la vista previa local de la foto antes de subirla.
    'img-src': ["'self'", 'blob:', 'data:', ...imgSrc],
    'font-src': ["'self'"],
    'media-src': ["'self'", 'blob:', ...mediaSrc],
    // blob: para las texturas que GLTFLoader extrae del propio modelo.
    'connect-src': ["'self'", 'blob:', ...connectSrc],
    'worker-src': ["'self'", 'blob:'],
    'frame-src': frameSrc.length > 0 ? [...frameSrc] : ["'none'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': frameAncestors.length > 0 ? [...frameAncestors] : ["'none'"],
    ...(isDev ? {} : { 'upgrade-insecure-requests': [] }),
  };
  return Object.entries(directives)
    .map(([key, values]) => [key, ...values].join(' '))
    .join('; ');
}
