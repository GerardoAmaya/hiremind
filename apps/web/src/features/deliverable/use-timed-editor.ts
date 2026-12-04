'use client';

import { useEffect, useRef, useState } from 'react';
import { secondsUntil } from '@/lib/challenge/challenge';
import type { BackupStore } from '@/lib/deliverable/backup';
import { useNow } from '@/features/challenge/use-clock';
import { useAutosave } from './use-autosave';

interface Options<E, D> {
  /** Clave de la copia local (por entrevista). */
  readonly scope: string;
  readonly serverDraft: D | null;
  readonly serverSavedAt: string | null;
  readonly deadlineAt: string | null;
  readonly fromDraft: (draft: D | null) => E;
  readonly toDraft: (state: E) => D;
  readonly backup: BackupStore<D>;
  readonly save: (draft: D) => Promise<{ savedAt: string }>;
  /** Al vencer: una sola consulta para ver si el servidor ya cerró la entrega. */
  readonly onRefresh: () => void;
  readonly onSessionLost: () => void;
}

/**
 * Estado de un editor con plazo (entregable PRODUCT y RR. HH., CASE de finanzas): restaura la copia
 * local si es más nueva que el servidor, autoguarda con espera, guarda una copia en cada cambio,
 * bloquea al vencer o ante un 409 y consulta una vez al servidor cuando se acaba el tiempo.
 */
export function useTimedEditor<E, D>({
  scope,
  serverDraft,
  serverSavedAt,
  deadlineAt,
  fromDraft,
  toDraft,
  backup,
  save,
  onRefresh,
  onSessionLost,
}: Options<E, D>) {
  const [initial] = useState(() => {
    const saved = backup.read(scope);
    const restore =
      saved !== null && (!serverSavedAt || Date.parse(saved.editedAt) > Date.parse(serverSavedAt));
    return { editor: fromDraft(restore ? saved.draft : serverDraft), restored: restore };
  });
  const [editor, setEditor] = useState<E>(initial.editor);
  // Con copia restaurada, la versión arranca "sucia" para que el autoguardado la suba.
  const [version, setVersion] = useState(initial.restored ? 1 : 0);
  const [locked, setLocked] = useState(false);

  const now = useNow(!locked);
  const seconds = secondsUntil(deadlineAt, now);
  const timeUp = locked || seconds === 0;

  const autosave = useAutosave({
    value: editor,
    version,
    savedVersion: 0,
    initialSavedAt: serverSavedAt,
    enabled: !timeUp,
    save: (value) => save(toDraft(value)),
    onConflict: () => {
      setLocked(true);
    },
    onSessionLost,
  });

  const refreshed = useRef(false);
  useEffect(() => {
    if (!timeUp || refreshed.current) return;
    refreshed.current = true;
    const id = setTimeout(onRefresh, 2_000);
    return () => {
      clearTimeout(id);
    };
  }, [timeUp, onRefresh]);

  const change = (next: E) => {
    if (timeUp) return;
    setEditor(next);
    setVersion((v) => v + 1);
    backup.write(scope, { editedAt: new Date().toISOString(), draft: toDraft(next) });
  };

  return {
    editor,
    change,
    restored: initial.restored,
    timeUp,
    seconds,
    autosave,
    lock: () => {
      setLocked(true);
    },
    clearBackup: () => {
      backup.clear(scope);
    },
  };
}
