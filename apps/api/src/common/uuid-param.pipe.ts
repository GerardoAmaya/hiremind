import type { PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { notFound } from './api-error.js';

const uuid = z.uuid();

/** Ids de ruta: un valor que no es UUID no existe (404), sin llegar a la base. */
export class UuidParamPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    const parsed = uuid.safeParse(value);
    if (!parsed.success) throw notFound();
    return parsed.data;
  }
}
