import type { z } from 'zod';
import type { DeliverableErrors, DeliverableIssue } from './deliverable';

/**
 * Copia local genérica (F4.5b): la usan el entregable de RR. HH. y los CASE de finanzas. Igual que
 * la del entregable PRODUCT: clave por entrevista y borrador validado al leer (localStorage es
 * entrada no confiable).
 */
export interface Backup<D> {
  readonly editedAt: string;
  readonly draft: D;
}

export interface BackupStore<D> {
  read(scope: string): Backup<D> | null;
  write(scope: string, backup: Backup<D>): void;
  clear(scope: string): void;
}

export function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function createBackupStore<D>(prefix: string, schema: z.ZodType<D>): BackupStore<D> {
  const key = (scope: string) => `hm:${prefix}:${scope}`;
  return {
    read(scope) {
      const s = storage();
      if (!s) return null;
      try {
        const raw = s.getItem(key(scope));
        if (!raw) return null;
        const parsed = JSON.parse(raw) as unknown;
        if (typeof parsed !== 'object' || parsed === null) return null;
        const { editedAt, draft } = parsed as { editedAt?: unknown; draft?: unknown };
        if (typeof editedAt !== 'string' || Number.isNaN(Date.parse(editedAt))) return null;
        const valid = schema.safeParse(draft);
        return valid.success ? { editedAt, draft: valid.data } : null;
      } catch {
        return null;
      }
    },
    write(scope, backup) {
      try {
        storage()?.setItem(key(scope), JSON.stringify(backup));
      } catch {
        // Cuota llena o modo privado: el servidor sigue siendo la fuente de verdad.
      }
    },
    clear(scope) {
      try {
        storage()?.removeItem(key(scope));
      } catch {
        // Sin acceso a localStorage: nada que limpiar.
      }
    },
  };
}

/**
 * Issues de Zod -> errores por campo (`scorecard.1.weight`, `reconciliationItems.0.amount`...).
 * `keyOf` agrupa rutas (p. ej. una lista de una línea por ítem se reporta como un solo campo).
 */
export function issuesToErrors(
  issues: readonly z.core.$ZodIssue[],
  keyOf: (path: readonly PropertyKey[]) => string = (path) => path.map(String).join('.'),
): DeliverableErrors {
  const errors: DeliverableErrors = {};
  for (const issue of issues) {
    const key = keyOf(issue.path);
    if (errors[key]) continue;
    let reason: DeliverableIssue;
    if (issue.code === 'too_small') {
      const min = Number(issue.minimum);
      reason =
        issue.origin === 'array'
          ? min <= 1
            ? { kind: 'required' }
            : { kind: 'tooFew', min }
          : issue.origin === 'number'
            ? { kind: 'minValue', min }
            : min <= 1
              ? { kind: 'required' }
              : { kind: 'tooShort', min };
    } else if (issue.code === 'too_big') {
      reason =
        issue.origin === 'array'
          ? { kind: 'tooMany', max: Number(issue.maximum) }
          : issue.origin === 'number'
            ? { kind: 'maxValue', max: Number(issue.maximum) }
            : { kind: 'tooLong', max: Number(issue.maximum) };
    } else if (issue.code === 'invalid_format') {
      reason = { kind: 'format' };
    } else if (issue.code === 'invalid_value' || issue.code === 'invalid_type') {
      reason = { kind: 'required' };
    } else {
      reason = { kind: 'invalid' };
    }
    errors[key] = reason;
  }
  return errors;
}
