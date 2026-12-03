'use client';

import { createContext, useContext } from 'react';
import type { SessionResponse } from '@hiremind/shared';

const SessionContext = createContext<SessionResponse | null>(null);

export const SessionProvider = SessionContext.Provider;

/** Sesión de la empresa ya cargada por la carcasa de /app (solo se usa debajo de AppShell). */
export function useSession(): SessionResponse {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession must be used inside AppShell');
  return session;
}
