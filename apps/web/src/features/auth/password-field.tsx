'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { TextField, type TextFieldProps } from '@hiremind/ui';

/** Campo de contraseña con botón mostrar/ocultar accesible (aria-pressed, etiqueta explícita). */
export function PasswordField(props: Omit<TextFieldProps, 'type' | 'trailing'>) {
  const t = useTranslations('common');
  const [visible, setVisible] = useState(false);
  return (
    <TextField
      {...props}
      type={visible ? 'text' : 'password'}
      spellCheck={false}
      autoCapitalize="none"
      trailing={
        <button
          type="button"
          aria-pressed={visible}
          aria-controls={props.id}
          // Etiqueta fija + aria-pressed: el estado lo anuncia el botón conmutador.
          aria-label={t('showPassword')}
          onClick={() => setVisible((v) => !v)}
          className="h-11 shrink-0 px-3 font-mono text-xs text-code-foreground/70 transition-colors hover:text-amber focus-visible:outline-offset-[-2px]"
        >
          <span aria-hidden>{visible ? 'abc' : '•••'}</span>
        </button>
      }
    />
  );
}
