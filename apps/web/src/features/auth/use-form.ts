'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useId, useState, type ChangeEvent } from 'react';
import type { z } from 'zod';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { validateForm, type FieldErrorReason, type FieldErrors } from '@/lib/forms/field-errors';

/**
 * Estado mínimo de formulario: valores, errores por campo validados con el esquema compartido,
 * foco al primer campo inválido y error de API con foco en el aviso (para lectores de pantalla).
 */
export function useForm<K extends string>(initial: Record<K, string>) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<FieldErrors<K>>({});
  const [apiError, setApiError] = useState<ApiErrorCode | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Sin refs: el foco se mueve por nombre de campo e id del aviso (más simple y compatible con el compilador de React).
  const noticeId = useId();
  const order = Object.keys(initial) as K[];
  const errorText = useFieldErrorText();

  const field = (name: K) => ({
    name,
    value: values[name],
    error: errorText(errors[name]),
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      const { value } = event.target;
      setValues((current) => ({ ...current, [name]: value }));
      // El error desaparece en cuanto la persona corrige el campo.
      setErrors((current) => {
        if (!current[name]) return current;
        const next = { ...current };
        delete next[name];
        return next;
      });
    },
  });

  function validate<S extends z.ZodType>(
    schema: S,
    formElement: HTMLFormElement,
    extra: Record<string, unknown> = {},
  ) {
    // Recortamos espacios antes de validar: el esquema compartido valida el correo antes de su trim.
    const prepared = Object.fromEntries(
      order.map((key) => [
        key,
        key.toLowerCase().includes('password') ? values[key] : values[key].trim(),
      ]),
    ) as Record<K, string>;
    const result = validateForm(schema, { ...prepared, ...extra } as Record<K, unknown>);
    if (!result.ok) {
      setErrors(result.errors);
      const first = order.find((key) => result.errors[key]);
      const target = first ? formElement.elements.namedItem(first) : null;
      if (target instanceof HTMLElement) target.focus();
    } else {
      setErrors({});
    }
    return result;
  }

  async function run(action: () => Promise<void>) {
    setSubmitting(true);
    setApiError(null);
    try {
      await action();
    } catch (error) {
      setApiError(isApiError(error) ? error.code : 'internal');
      // Esperamos al render del aviso para moverle el foco.
      requestAnimationFrame(() => document.getElementById(noticeId)?.focus());
      setSubmitting(false);
    }
  }

  const reset = useCallback((name: K) => setValues((current) => ({ ...current, [name]: '' })), []);

  return {
    values,
    errors,
    apiError,
    submitting,
    setSubmitting,
    noticeId,
    field,
    validate,
    run,
    reset,
  };
}

/** Traduce el motivo de error de un campo. */
export function useFieldErrorText() {
  const t = useTranslations('field');
  return (reason: FieldErrorReason | undefined): string | undefined => {
    if (!reason) return undefined;
    switch (reason.kind) {
      case 'tooShort':
        return t('tooShort', { min: reason.min });
      case 'tooLong':
        return t('tooLong', { max: reason.max });
      default:
        return t(reason.kind);
    }
  };
}

/** Traduce un código de error de la API. */
export function useApiErrorText() {
  const t = useTranslations('apiError');
  return (code: ApiErrorCode | null): string | null => (code ? t(code) : null);
}
