'use client';

import { useEffect, useRef, useState } from 'react';
import type { SaveState } from '@hiremind/ui';
import { deliverableErrorKind } from '@/lib/api/deliverable';
import { AUTOSAVE_DEBOUNCE_MS, AUTOSAVE_RETRY_MS } from '@/lib/deliverable/deliverable';

interface Options<T> {
  /** Valor a guardar. */
  readonly value: T;
  /** Sube en cada edición del usuario (no en cada render). */
  readonly version: number;
  /** Versión que ya está en el servidor al montar (igual a `version` si no hay nada pendiente). */
  readonly savedVersion: number;
  readonly initialSavedAt: string | null;
  readonly enabled: boolean;
  readonly save: (value: T) => Promise<{ savedAt: string }>;
  /** 409: venció el plazo o ya se entregó. Pasa a solo lectura. */
  readonly onConflict: () => void;
  /** 401/403: sesión del candidato perdida. */
  readonly onSessionLost: () => void;
}

/**
 * Autoguardado con espera: el PUT sale AUTOSAVE_DEBOUNCE_MS después de la última edición. Nunca hay
 * dos PUT a la vez: si se edita mientras uno viaja, al terminar sale otro con lo último. Tras un
 * error de red se reintenta solo. El estado "con cambios" se deriva de las versiones.
 */
export function useAutosave<T>({
  value,
  version,
  savedVersion: initialSavedVersion,
  initialSavedAt,
  enabled,
  save,
  onConflict,
  onSessionLost,
}: Options<T>) {
  const [savedVersion, setSavedVersion] = useState(initialSavedVersion);
  const [savedAt, setSavedAt] = useState<string | null>(initialSavedAt);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  const latest = useRef({ value, version });
  const inFlight = useRef(false);
  const again = useRef(false);
  const callbacks = useRef({ save, onConflict, onSessionLost });
  useEffect(() => {
    latest.current = { value, version };
    callbacks.current = { save, onConflict, onSessionLost };
  });

  // El guardado vive en un ref: se llama desde el temporizador y a sí mismo (cola de uno).
  const flushRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    flushRef.current = () => {
      void flush();
    };
    async function flush(): Promise<void> {
      if (inFlight.current) {
        again.current = true;
        return;
      }
      inFlight.current = true;
      const { value: payload, version: sending } = latest.current;
      setSaving(true);
      try {
        const result = await callbacks.current.save(payload);
        setSavedAt(result.savedAt);
        setSavedVersion(sending);
        setFailed(false);
      } catch (error) {
        const kind = deliverableErrorKind(error);
        if (kind === 'conflict') {
          again.current = false;
          callbacks.current.onConflict();
        } else if (kind === 'session') {
          again.current = false;
          callbacks.current.onSessionLost();
        } else {
          setFailed(true);
          setTimeout(() => {
            setRetry((n) => n + 1);
          }, AUTOSAVE_RETRY_MS);
        }
      } finally {
        inFlight.current = false;
        setSaving(false);
        if (again.current) {
          again.current = false;
          void flush();
        }
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled || version === savedVersion) return;
    const id = setTimeout(() => {
      flushRef.current();
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => {
      clearTimeout(id);
    };
  }, [enabled, version, savedVersion, retry]);

  const state: SaveState = !enabled
    ? 'locked'
    : saving
      ? 'saving'
      : failed
        ? 'error'
        : version !== savedVersion
          ? 'dirty'
          : savedAt
            ? 'saved'
            : 'idle';

  return { state, savedAt };
}
