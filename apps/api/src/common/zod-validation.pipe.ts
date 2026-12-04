import type { PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { badRequest } from './api-error.js';

/**
 * Valida en lista blanca y, si falla, lanza 400 con rutas y motivos (nunca los valores). La usan
 * el pipe y los servicios que eligen el esquema según el estado (p. ej. la plantilla del reto).
 */
export function parseOrBadRequest<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const details = result.error.issues
      .slice(0, 10)
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.code}`)
      .join('; ');
    throw badRequest(`Invalid request: ${details}`);
  }
  return result.data;
}

/**
 * Validación en lista blanca con los esquemas Zod compartidos. Los esquemas del contrato son
 * estrictos: un campo de más se rechaza. El mensaje lista rutas y motivos, nunca los valores.
 */
export class ZodValidationPipe<S extends z.ZodType> implements PipeTransform<unknown, z.infer<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.infer<S> {
    return parseOrBadRequest(this.schema, value);
  }
}
