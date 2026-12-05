'use client';

import { useEffect, useState } from 'react';
import { Button } from './button';
import { Icon } from './icons';

export interface CopyButtonProps {
  /** Texto a copiar. Una función se evalúa al hacer clic (p. ej. para usar window.location). */
  readonly value: string | (() => string);
  readonly label: string;
  readonly copiedLabel: string;
  readonly failedLabel: string;
  readonly variant?: 'outline' | 'ghost' | 'primary';
  readonly size?: 'sm' | 'md';
  readonly className?: string | undefined;
}

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * Botón "Copiar" con confirmación: el ícono cambia a ✓ unos segundos y el resultado se anuncia
 * en una región viva (lectores de pantalla). Sin portapapeles disponible, anuncia el fallo.
 */
export function CopyButton({
  value,
  label,
  copiedLabel,
  failedLabel,
  variant = 'outline',
  size = 'sm',
  className,
}: CopyButtonProps) {
  const [state, setState] = useState<CopyState>('idle');

  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => {
      setState('idle');
    }, 2500);
    return () => {
      clearTimeout(timer);
    };
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(typeof value === 'function' ? value() : value);
      setState('copied');
    } catch {
      setState('failed');
    }
  };

  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={size}
        className={className}
        onClick={() => void copy()}
      >
        <Icon
          name={state === 'copied' ? 'check' : 'copy'}
          className={state === 'copied' ? 'text-pass' : undefined}
        />
        {state === 'copied' ? copiedLabel : label}
      </Button>
      <span role="status" aria-live="polite" className="sr-only">
        {state === 'copied' ? copiedLabel : state === 'failed' ? failedLabel : ''}
      </span>
    </>
  );
}
