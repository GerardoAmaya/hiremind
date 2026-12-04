'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { DemoSessionInfo } from '@hiremind/shared';
import { demoApi } from '@/lib/api/demo';

export interface DemoState {
  /** Vencimiento de la empresa demo (de la sesión: disponible al instante). */
  readonly expiresAt: string;
  /** Detalle del demo (GET /demo/session); null mientras carga o si falló. */
  readonly info: DemoSessionInfo | null;
  /** Marca la ronda en vivo como usada sin volver a pedir el detalle (tras un 409). */
  readonly markLiveRoundUsed: () => void;
}

const DemoContext = createContext<DemoState | null>(null);

/** Empresa demo activa, o null en una empresa normal. */
export function useDemo(): DemoState | null {
  return useContext(DemoContext);
}

/**
 * Provee el estado del demo debajo de la carcasa. Con `expiresAt` null (empresa normal) no pide
 * nada y `useDemo()` devuelve null.
 */
export function DemoProvider({
  expiresAt,
  children,
}: {
  expiresAt: string | null;
  children: ReactNode;
}) {
  const [info, setInfo] = useState<DemoSessionInfo | null>(null);

  useEffect(() => {
    if (!expiresAt) return;
    const controller = new AbortController();
    demoApi
      .session(controller.signal)
      .then(setInfo)
      // Sin detalle el banner sigue mostrando el tiempo; la ronda en vivo se intenta igual.
      .catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, [expiresAt]);

  const markLiveRoundUsed = useCallback(() => {
    setInfo((current) =>
      current ? { ...current, liveRound: { ...current.liveRound, remaining: 0 } } : current,
    );
  }, []);

  if (!expiresAt) return <>{children}</>;
  return (
    <DemoContext.Provider value={{ expiresAt, info, markLiveRoundUsed }}>
      {children}
    </DemoContext.Provider>
  );
}
