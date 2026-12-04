import { useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../cn';

export interface TokenInputProps {
  readonly id: string;
  readonly label: string;
  readonly hint?: ReactNode;
  readonly error?: string | undefined;
  readonly values: readonly string[];
  readonly onChange: (values: string[]) => void;
  /** Normaliza un token escrito o pegado; null si no es válido. */
  readonly normalize: (raw: string) => string | null;
  readonly max: number;
  readonly disabled?: boolean;
  readonly placeholder?: string;
  /** Textos ya traducidos. */
  readonly labels: {
    readonly remove: (token: string) => string;
    /** "No reconocidos: X, Y" (se muestra bajo el campo). */
    readonly rejected: (tokens: string) => string;
    readonly added: (n: number) => string;
    readonly clear: string;
  };
  readonly className?: string | undefined;
}

/** Separa una lista pegada (columna de Excel, comas, espacios, punto y coma). */
export function splitTokens(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((token) => token.trim())
    .filter((token) => token !== '');
}

/**
 * Lista de referencias como chips: se escriben o se pegan de golpe (una columna copiada de Excel),
 * se normalizan y se deduplican. Enter, coma o espacio confirman; Retroceso con el campo vacío
 * quita la última. Lo que no se reconoce queda en el campo con un aviso, nunca se descarta en
 * silencio.
 */
export function TokenInput({
  id,
  label,
  hint,
  error,
  values,
  onChange,
  normalize,
  max,
  disabled = false,
  placeholder,
  labels,
  className,
}: TokenInputProps) {
  const [draft, setDraft] = useState('');
  const [rejected, setRejected] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState('');
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const rejectedId = rejected.length > 0 ? `${id}-rejected` : undefined;
  const describedBy = [errorId, rejectedId, hintId].filter(Boolean).join(' ') || undefined;

  const commit = (text: string) => {
    const tokens = splitTokens(text);
    if (tokens.length === 0) {
      setDraft('');
      return;
    }
    const next = [...values];
    const bad: string[] = [];
    let added = 0;
    for (const token of tokens) {
      const value = normalize(token);
      if (value === null) {
        bad.push(token);
      } else if (!next.includes(value) && next.length < max) {
        next.push(value);
        added += 1;
      }
    }
    if (added > 0) {
      onChange(next);
      setAnnouncement(labels.added(added));
    }
    setRejected(bad);
    setDraft(bad.join(' '));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' || event.key === ',' || event.key === ';') {
      event.preventDefault();
      commit(draft);
    } else if (event.key === 'Backspace' && draft === '' && values.length > 0) {
      event.preventDefault();
      onChange(values.slice(0, -1));
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData('text/plain');
    if (splitTokens(text).length <= 1) return;
    event.preventDefault();
    commit(`${draft} ${text}`);
  };

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="label-mono block text-text-2">
          {label}
        </label>
        <span className="font-mono text-xs tabular-nums text-text-3">
          {values.length}/{max}
        </span>
      </div>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div
        data-invalid={error ? '' : undefined}
        className={cn(
          'flex min-h-11 flex-wrap items-center gap-1.5 border border-border bg-code p-1.5',
          'focus-within:border-amber focus-within:shadow-[inset_2px_0_0_var(--hm-amber)]',
          'data-[invalid]:border-fail/70',
          disabled && 'opacity-60',
        )}
      >
        {values.length > 0 ? (
          <ul aria-label={label} className="contents">
            {values.map((token) => (
              <li key={token}>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={labels.remove(token)}
                  title={labels.remove(token)}
                  onClick={() => {
                    onChange(values.filter((v) => v !== token));
                  }}
                  className="inline-flex h-7 items-center gap-1.5 border border-candidate/60 bg-candidate/10 px-2 font-mono text-xs tabular-nums text-candidate transition-colors duration-150 ease-hm-out hover:border-fail hover:text-fail"
                >
                  {token}
                  <span aria-hidden className="text-code-foreground/50">
                    ✕
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <input
          id={id}
          type="text"
          value={draft}
          disabled={disabled || values.length >= max}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error || rejected.length > 0 ? true : undefined}
          aria-describedby={describedBy}
          onChange={(event) => {
            const text = event.target.value;
            // Un espacio al final confirma lo escrito (rápido al teclear referencias).
            if (/\s$/.test(text)) commit(text);
            else setDraft(text);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onBlur={() => {
            if (draft.trim() !== '') commit(draft);
          }}
          className="h-7 min-w-32 flex-1 bg-transparent px-1.5 font-mono text-sm text-code-foreground placeholder:text-code-foreground/40 focus:outline-none"
        />
        {values.length > 1 && !disabled ? (
          <button
            type="button"
            onClick={() => {
              onChange([]);
            }}
            className="label-mono ml-auto h-7 px-2 text-text-3 hover:text-fail"
          >
            {labels.clear}
          </button>
        ) : null}
      </div>
      {rejected.length > 0 ? (
        <p id={rejectedId} className="font-mono text-xs text-amber-text">
          <span className="mr-2 font-medium">WARN</span>
          {labels.rejected(rejected.join(', '))}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="font-mono text-xs text-fail">
          <span className="mr-2 font-medium">ERR</span>
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="text-xs text-text-3">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
