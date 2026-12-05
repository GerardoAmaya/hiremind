import { useEffect, useRef, type InputHTMLAttributes } from 'react';
import { cn } from '../cn';
import { Icon } from './icons';
import { Kbd } from './kbd';

export interface SearchInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'type' | 'value' | 'onChange'
> {
  readonly id: string;
  /** Nombre accesible (la etiqueta queda para lectores de pantalla; el ícono la sugiere). */
  readonly label: string;
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  /** Tecla que enfoca el campo desde cualquier parte de la página ("/"). Se muestra como Kbd. */
  readonly shortcut?: string | undefined;
  /** Nombre accesible del botón que vacía el campo. */
  readonly clearLabel: string;
  readonly className?: string | undefined;
}

/** ¿El foco está en un campo donde la tecla es texto (no un atajo)? */
function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

/**
 * Campo de búsqueda de consola: lupa, texto, botón para vaciar y la tecla de atajo. El atajo solo
 * actúa si el foco no está escribiendo en otro campo. Esc vacía el campo (y si ya está vacío,
 * suelta el foco).
 */
export function SearchInput({
  id,
  label,
  value,
  onValueChange,
  shortcut,
  clearLabel,
  className,
  ...props
}: SearchInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (shortcut === undefined) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== shortcut || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditable(event.target)) return;
      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [shortcut]);

  return (
    <div
      className={cn(
        'group relative flex min-h-11 items-center focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-ring',
        className,
      )}
    >
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Icon
        name="search"
        size={16}
        className="pointer-events-none absolute left-3.5 text-text-3 group-focus-within:text-amber-text"
      />
      <input
        ref={inputRef}
        id={id}
        type="search"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        value={value}
        onChange={(event) => {
          onValueChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          if (value !== '') onValueChange('');
          else event.currentTarget.blur();
        }}
        className={cn(
          'h-full min-h-11 w-full min-w-0 bg-transparent pl-10 pr-20 text-sm text-foreground placeholder:text-text-3',
          'focus:outline-none [&::-webkit-search-cancel-button]:appearance-none',
        )}
        {...props}
      />
      <span className="absolute right-2.5 flex items-center gap-1.5">
        {value !== '' ? (
          <button
            type="button"
            onClick={() => {
              onValueChange('');
              inputRef.current?.focus();
            }}
            className="inline-flex size-7 items-center justify-center text-text-3 hover:text-foreground"
          >
            <Icon name="close" size={14} label={clearLabel} />
          </button>
        ) : null}
        {shortcut !== undefined && value === '' ? (
          <Kbd aria-hidden className="max-sm:hidden group-focus-within:opacity-0">
            {shortcut}
          </Kbd>
        ) : null}
      </span>
    </div>
  );
}
