'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { GoogleIntent } from '@hiremind/shared';
import { AuthDivider, GoogleSignInLink, Skeleton } from '@hiremind/ui';
import { authApi } from '@/lib/api/auth';
import { googleStartHref, isGoogleEnabled } from '@/lib/auth/google';

// Una sola consulta por carga de página: login, registro e invitación comparten la respuesta.
let providersRequest: Promise<boolean> | null = null;
function googleAvailable(): Promise<boolean> {
  providersRequest ??= authApi
    .providers()
    .then(isGoogleEnabled)
    .catch(() => {
      providersRequest = null;
      return false;
    });
  return providersRequest;
}

interface GoogleSignInProps {
  readonly intent: GoogleIntent;
  /** Token de la invitación (solo con intent="invite"). */
  readonly invite?: string;
  /** Destino tras entrar; solo se respeta si está dentro de /app. */
  readonly returnTo?: string;
}

/**
 * Bloque "Continuar con Google" + separador. Se oculta si la API no tiene Google configurado;
 * mientras lo consulta reserva el alto del botón para que el formulario no salte.
 */
export function GoogleSignIn({ intent, invite, returnTo }: GoogleSignInProps) {
  const t = useTranslations('google');
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    void googleAvailable().then((value) => {
      if (active) setEnabled(value);
    });
    return () => {
      active = false;
    };
  }, []);

  if (enabled === false) return null;
  if (enabled === null) {
    return (
      <div aria-hidden className="space-y-6">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="mx-auto h-3 w-12" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <GoogleSignInLink
        href={googleStartHref({ intent, invite, returnTo })}
        label={t('continue')}
      />
      <AuthDivider label={t('or')} />
    </div>
  );
}
