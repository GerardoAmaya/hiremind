'use client';

import { useTranslations } from 'next-intl';
import type { Persona } from '@hiremind/shared';
import { cn, Notice, Tag } from '@hiremind/ui';

/**
 * Lista de entrevistadores de un rol como grupo de radios nativos (flechas para moverse).
 * Cada fila muestra lo que importa para elegir: nombre, voz, personalidad y modo de avatar.
 */
export function PersonaPicker({
  name,
  legend,
  personas,
  value,
  onChange,
  error,
}: {
  name: string;
  legend: string;
  personas: readonly Persona[];
  value: string;
  onChange: (id: string) => void;
  error?: string | undefined;
}) {
  const t = useTranslations('jobWizard.personas');
  const errorId = `${name}-error`;
  return (
    <fieldset aria-describedby={error ? errorId : undefined} className="min-w-0 space-y-2">
      <legend className="label-mono mb-2 text-text-2">{legend}</legend>
      {personas.length === 0 ? (
        <Notice tone="warn">{t('none')}</Notice>
      ) : (
        <div className="divide-y divide-border border border-border bg-panel">
          {personas.map((persona) => {
            const id = `${name}-${persona.id}`;
            const checked = persona.id === value;
            return (
              <label
                key={persona.id}
                htmlFor={id}
                className={cn(
                  'relative flex cursor-pointer items-start gap-4 px-4 py-3.5 transition-colors duration-150',
                  checked ? 'bg-amber/8' : 'hover:bg-panel-raised',
                  'has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-ring',
                )}
              >
                <input
                  id={id}
                  type="radio"
                  name={name}
                  value={persona.id}
                  checked={checked}
                  onChange={() => {
                    onChange(persona.id);
                  }}
                  className="sr-only"
                />
                <span
                  aria-hidden
                  className={cn(
                    'absolute inset-y-0 left-0 w-0.5',
                    checked ? 'bg-amber' : 'bg-transparent',
                  )}
                />
                {/* Monograma: el avatar 3D llega en F3; aquí basta identificar a la persona. */}
                <span
                  aria-hidden
                  className={cn(
                    'flex size-10 shrink-0 items-center justify-center border font-condensed text-lg font-semibold',
                    checked ? 'border-amber text-amber-text' : 'border-border text-text-2',
                  )}
                >
                  {persona.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{persona.name}</span>
                    <Tag>{persona.avatarUrl ? t('avatar3d') : t('avatar2d')}</Tag>
                    <Tag tone={persona.global ? 'neutral' : 'candidate'}>
                      {persona.global ? t('global') : t('own')}
                    </Tag>
                  </span>
                  <span className="block text-sm text-text-2">{persona.personality}</span>
                  <span className="block font-mono text-xs text-text-3">
                    {t('voice', { voice: persona.voice })}
                  </span>
                </span>
                <span aria-hidden className="font-mono text-xs text-text-3">
                  {checked ? '■' : '□'}
                </span>
              </label>
            );
          })}
        </div>
      )}
      {error ? (
        <p id={errorId} className="font-mono text-xs text-fail">
          <span className="mr-2 font-medium">ERR</span>
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
