import { applicationFormSchema } from '@hiremind/shared';

/**
 * Validación del formulario de aplicación con el MISMO esquema que la API. Va en su propio módulo
 * para cargarlo con import dinámico al enviar: zod no viaja en la carga inicial de la ficha.
 * Devuelve los campos con error (sin mensajes: la UI los traduce).
 */
export type ApplyField = 'name' | 'email' | 'links' | 'motivation' | 'consent';

export function applicationFieldErrors(input: {
  name: string;
  email: string;
  links: string;
  motivation: string;
  consent: boolean;
  consentVersion: string;
  locale: string;
}): ApplyField[] {
  const result = applicationFormSchema.safeParse({
    ...input,
    consent: input.consent ? 'true' : 'false',
  });
  if (result.success) return [];
  const fields = new Set<ApplyField>();
  for (const issue of result.error.issues) {
    const key = issue.path[0];
    if (
      key === 'name' ||
      key === 'email' ||
      key === 'links' ||
      key === 'motivation' ||
      key === 'consent'
    ) {
      fields.add(key);
    }
  }
  return [...fields];
}
