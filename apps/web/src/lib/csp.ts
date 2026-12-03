/** Construye la CSP estricta con nonce. Pura para poder probarla. */
export function buildCsp(options: {
  nonce: string;
  isDev: boolean;
  connectSrc: readonly string[];
}): string {
  const { nonce, isDev, connectSrc } = options;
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
    'img-src': ["'self'", 'blob:', 'data:'],
    'font-src': ["'self'"],
    'media-src': ["'self'", 'blob:'],
    // blob: para las texturas que GLTFLoader extrae del propio modelo.
    'connect-src': ["'self'", 'blob:', ...connectSrc],
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
    ...(isDev ? {} : { 'upgrade-insecure-requests': [] }),
  };
  return Object.entries(directives)
    .map(([key, values]) => [key, ...values].join(' '))
    .join('; ');
}
