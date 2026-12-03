import { cn } from '../cn';

export interface GherkinStepsProps {
  /** Clave del criterio (AC-1). */
  readonly criterionKey?: string | undefined;
  readonly given: string;
  readonly when: string;
  readonly then: string;
  /** Palabras clave traducidas (Dado / Cuando / Entonces). */
  readonly keywords: { readonly given: string; readonly when: string; readonly then: string };
  readonly className?: string | undefined;
}

/**
 * Criterio de aceptación en Gherkin: palabras clave en mono alineadas a la derecha de una columna
 * fija y el texto en sans, unidos por un riel vertical. Es una lista de definición.
 */
export function GherkinSteps({
  criterionKey,
  given,
  when,
  then,
  keywords,
  className,
}: GherkinStepsProps) {
  const rows = [
    { key: 'given', word: keywords.given, text: given },
    { key: 'when', word: keywords.when, text: when },
    { key: 'then', word: keywords.then, text: then },
  ] as const;
  return (
    <div className={cn('grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-4', className)}>
      {criterionKey ? (
        <span className="pt-0.5 font-mono text-[0.6875rem] tracking-[0.08em] text-text-3">
          {criterionKey}
        </span>
      ) : (
        <span aria-hidden />
      )}
      <dl className="relative space-y-1.5 border-l border-border pl-4">
        {rows.map((row) => (
          <div key={row.key} className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-baseline gap-3">
            <dt
              className={cn(
                'label-mono text-right',
                row.key === 'then' ? 'text-pass' : 'text-amber-text',
              )}
            >
              {row.word}
            </dt>
            <dd className="text-sm leading-6 text-text-2">{row.text}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
