import { useState, type DragEvent, type ReactNode } from 'react';
import { cn } from '../cn';

export interface FileDropProps {
  readonly id: string;
  readonly label: string;
  /** Texto dentro de la zona (p. ej. "Arrastra el PDF o elige un archivo"). */
  readonly prompt: ReactNode;
  readonly accept?: string | undefined;
  readonly hint?: ReactNode;
  readonly error?: string | undefined;
  readonly disabled?: boolean | undefined;
  /** Archivo elegido, para mostrar nombre y tamaño. */
  readonly file?: { readonly name: string; readonly sizeLabel: string } | null | undefined;
  readonly onFile: (file: File | null) => void;
  readonly className?: string | undefined;
}

/**
 * Zona de arrastre para un archivo. El input nativo sigue ahí (sr-only pero enfocable): con teclado
 * se abre con Espacio/Enter y los lectores lo anuncian como "elegir archivo". La validación real de
 * tipo y tamaño la hace quien la usa (y otra vez el servidor).
 */
export function FileDrop({
  id,
  label,
  prompt,
  accept,
  hint,
  error,
  disabled = false,
  file,
  onFile,
  className,
}: FileDropProps) {
  const [over, setOver] = useState(false);
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setOver(false);
    if (disabled) return;
    onFile(event.dataTransfer.files.item(0));
  };

  return (
    <div className={cn('space-y-1.5', className)}>
      <span className="label-mono block text-text-2" id={`${id}-label`}>
        {label}
      </span>
      <label
        htmlFor={id}
        data-over={over ? '' : undefined}
        data-invalid={error ? '' : undefined}
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragLeave={() => {
          setOver(false);
        }}
        onDrop={onDrop}
        className={cn(
          'relative flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 border border-dashed border-border bg-code px-4 py-6 text-center text-code-foreground',
          'transition-[border-color,background-color] duration-150 ease-hm-out',
          'hover:border-amber/70',
          'data-[over]:border-amber data-[over]:bg-amber/8',
          'data-[invalid]:border-fail/70',
          'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
          disabled && 'pointer-events-none opacity-60',
        )}
      >
        <input
          id={id}
          type="file"
          accept={accept}
          disabled={disabled}
          aria-labelledby={`${id}-label`}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          className="sr-only"
          onChange={(event) => {
            onFile(event.target.files?.item(0) ?? null);
            // Permite volver a elegir el mismo archivo tras un error.
            event.target.value = '';
          }}
        />
        {/* Esquinas de visor: refuerzan la zona como "objetivo" */}
        <span
          aria-hidden
          className="absolute left-2 top-2 size-2.5 border-l-2 border-t-2 border-amber"
        />
        <span
          aria-hidden
          className="absolute right-2 top-2 size-2.5 border-r-2 border-t-2 border-amber"
        />
        <span
          aria-hidden
          className="absolute bottom-2 left-2 size-2.5 border-b-2 border-l-2 border-amber"
        />
        <span
          aria-hidden
          className="absolute bottom-2 right-2 size-2.5 border-b-2 border-r-2 border-amber"
        />
        {file ? (
          <span className="space-y-1">
            <span className="block break-all font-mono text-sm text-candidate">{file.name}</span>
            <span className="label-mono block text-code-foreground/60">{file.sizeLabel}</span>
          </span>
        ) : (
          <span className="text-sm text-code-foreground/80">{prompt}</span>
        )}
      </label>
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
