import { cn } from '../cn';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

const tones: Record<HttpMethod, string> = {
  GET: 'border-candidate/60 text-candidate',
  POST: 'border-pass/60 text-pass',
  PUT: 'border-amber/60 text-amber-text',
  PATCH: 'border-amber/60 text-amber-text',
  DELETE: 'border-fail/60 text-fail',
};

/** Chip de método HTTP con ancho fijo para que las rutas queden alineadas en una tabla. */
export function MethodChip({
  method,
  className,
}: {
  readonly method: HttpMethod;
  readonly className?: string | undefined;
}) {
  return (
    <span
      className={cn(
        'inline-flex h-6 w-16 shrink-0 items-center justify-center border font-mono text-[0.6875rem] font-semibold tracking-[0.08em]',
        tones[method],
        className,
      )}
    >
      {method}
    </span>
  );
}
