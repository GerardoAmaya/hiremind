import type { PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { badRequest } from './api-error.js';

/**
 * Validación en lista blanca con los esquemas Zod compartidos. Los esquemas del contrato son
 * estrictos: un campo de más se rechaza. El mensaje lista rutas y motivos, nunca los valores.
 */
export class ZodValidationPipe<S extends z.ZodType> implements PipeTransform<unknown, z.infer<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.infer<S> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const details = result.error.issues
        .slice(0, 10)
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.code}`)
        .join('; ');
      throw badRequest(`Invalid request: ${details}`);
    }
    return result.data;
  }
}
