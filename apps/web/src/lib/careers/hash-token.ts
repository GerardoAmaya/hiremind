'use client';

import { useEffect, useState } from 'react';
import { applicationTokenRequestSchema } from '@hiremind/shared';

/** Lee un token de un fragmento de URL ("#abc…"). Formato inválido: null. */
export function parseHashToken(hash: string): string | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const parsed = applicationTokenRequestSchema.shape.token.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * Token de un link de correo. Va en el fragmento (#) para que nunca llegue a servidores, logs ni
 * Referer; al leerlo se borra de la barra y del historial. undefined mientras no se ha leído.
 */
export function useHashToken(
  parse: (hash: string) => string | null = parseHashToken,
): string | null | undefined {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const found = parse(window.location.hash);
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname);
    }
    // Lectura única tras montar: el fragmento no existe en el render del servidor.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sincroniza con window.location.
    setToken(found);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lectura única al montar.
  }, []);
  return token;
}
