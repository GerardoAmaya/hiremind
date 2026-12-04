'use client';

import { createContext, useContext } from 'react';
import type { SessionResponse } from '@hiremind/shared';

/** Sesión del admin dentro del panel (p. ej. para no ofrecer suspender la propia cuenta). */
export const AdminSessionContext = createContext<SessionResponse | null>(null);

export function useAdminSession(): SessionResponse | null {
  return useContext(AdminSessionContext);
}
