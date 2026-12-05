'use client';

import { useTranslations } from 'next-intl';
import { useState, type KeyboardEvent } from 'react';
import { CANDIDATE_LANGUAGES_MAX } from '@hiremind/shared';
import { Icon, TextField } from '@hiremind/ui';
import { normalizeLanguage } from '@/lib/candidate/profile-form';

interface LanguageListProps {
  readonly id: string;
  readonly values: readonly string[];
  readonly onChange: (values: string[]) => void;
  readonly error?: string | undefined;
  readonly disabled?: boolean;
}

/**
 * Idiomas como chips. A diferencia de los enlaces, un idioma lleva espacios ("Inglés (C1)"), así
 * que no se corta por espacios: Enter, el botón o salir del campo (como TokenInput) lo confirman,
 * para que un idioma escrito no se pierda al guardar. Sin duplicados (sin distinguir mayúsculas).
 */
export function LanguageList({ id, values, onChange, error, disabled = false }: LanguageListProps) {
  const t = useTranslations('candidateAccount.profile');
  const [draft, setDraft] = useState('');
  const full = values.length >= CANDIDATE_LANGUAGES_MAX;

  const add = () => {
    const value = normalizeLanguage(draft);
    if (value === null || full) return;
    if (values.some((item) => item.toLowerCase() === value.toLowerCase())) {
      setDraft('');
      return;
    }
    onChange([...values, value]);
    setDraft('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      add();
    }
  };

  return (
    <div className="space-y-3">
      <TextField
        id={id}
        label={t('languages')}
        hint={t('languagesHint', { max: CANDIDATE_LANGUAGES_MAX })}
        value={draft}
        maxLength={80}
        disabled={disabled || full}
        placeholder={t('languagePlaceholder')}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          if (draft.trim() !== '') add();
        }}
        {...(error ? { error } : {})}
        trailing={
          <button
            type="button"
            onClick={add}
            disabled={disabled || full || draft.trim() === ''}
            className="label-mono mr-1 h-9 px-3 text-candidate hover:bg-candidate/10 disabled:text-text-3 disabled:hover:bg-transparent"
          >
            {t('languageAdd')}
          </button>
        }
      />
      {values.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {values.map((value) => (
            <li
              key={value}
              className="inline-flex h-8 items-center gap-1 border border-candidate/40 bg-candidate/5 pl-3 text-sm"
            >
              {value}
              <button
                type="button"
                disabled={disabled}
                aria-label={t('languageRemove', { language: value })}
                onClick={() => {
                  onChange(values.filter((item) => item !== value));
                }}
                className="inline-flex size-8 items-center justify-center text-text-3 hover:text-foreground"
              >
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
