import type { z } from 'zod';

/** Motivo de error por campo, independiente del idioma; la UI lo traduce. */
export type FieldErrorReason =
  | { kind: 'required' }
  | { kind: 'invalidEmail' }
  | { kind: 'tooShort'; min: number }
  | { kind: 'tooLong'; max: number }
  | { kind: 'invalid' };

export type FieldErrors<K extends string> = Partial<Record<K, FieldErrorReason>>;

function reasonFor(issue: z.core.$ZodIssue, value: unknown): FieldErrorReason {
  if (typeof value === 'string' && value.trim() === '') return { kind: 'required' };
  switch (issue.code) {
    case 'invalid_format':
      return issue.format === 'email' ? { kind: 'invalidEmail' } : { kind: 'invalid' };
    case 'too_small':
      return { kind: 'tooShort', min: Number(issue.minimum) };
    case 'too_big':
      return { kind: 'tooLong', max: Number(issue.maximum) };
    default:
      return { kind: 'invalid' };
  }
}

/**
 * Valida con el MISMO esquema del contrato que usa la API y agrupa el primer error de cada campo.
 * Las claves desconocidas (strictObject) se ignoran: el formulario solo envía las suyas.
 */
export function validateForm<S extends z.ZodType, K extends string>(
  schema: S,
  values: Record<K, unknown>,
): { ok: true; data: z.infer<S> } | { ok: false; errors: FieldErrors<K> } {
  const result = schema.safeParse(values);
  if (result.success) return { ok: true, data: result.data };

  const errors: FieldErrors<K> = {};
  for (const issue of result.error.issues) {
    const key = issue.path[0];
    if (typeof key !== 'string' || !(key in values)) continue;
    const field = key as K;
    errors[field] ??= reasonFor(issue, values[field]);
  }
  return { ok: false, errors };
}
