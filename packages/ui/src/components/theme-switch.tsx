import { useId, type ReactNode } from 'react';
import { cn } from '../cn';
import { THEME_PREFERENCES, type ThemePreference } from '../theme';

export interface ThemeSwitchProps {
  readonly value: ThemePreference;
  /** `origin` es el control pulsado: de ahí nace la transición de tema. */
  readonly onChange: (value: ThemePreference, origin: HTMLElement) => void;
  /** Textos ya traducidos: nombre del grupo y de cada opción. */
  readonly labels: Readonly<{ legend: string } & Record<ThemePreference, string>>;
  readonly className?: string;
}

// Íconos de línea propios (sin emojis): monitor, luna y sol, a 1.5 px como el resto del HUD.
const ICONS: Record<ThemePreference, ReactNode> = {
  system: (
    <>
      <rect x="2.5" y="3.5" width="15" height="10" />
      <path d="M7 17.5h6M10 13.5v4" />
    </>
  ),
  dark: <path d="M15.5 12.6A6.5 6.5 0 0 1 7.4 4.5a6.5 6.5 0 1 0 8.1 8.1Z" />,
  light: (
    <>
      <circle cx="10" cy="10" r="3.25" />
      <path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M4.3 15.7l1.4-1.4M14.3 5.7l1.4-1.4" />
    </>
  ),
};

/**
 * Selector compacto de tema (sistema / oscuro / claro) con radios nativos: Tab entra al grupo,
 * las flechas cambian de opción y los lectores anuncian "grupo de radio". Cada opción tiene su
 * nombre accesible y un title de ayuda; la activa se marca con relleno, no solo con color.
 */
export function ThemeSwitch({ value, onChange, labels, className }: ThemeSwitchProps) {
  const name = `hm-theme-${useId()}`;
  return (
    <fieldset className={cn('min-w-0', className)}>
      <legend className="sr-only">{labels.legend}</legend>
      {/* w-fit: en un contenedor que estira a sus hijos, la caja no debe crecer más que sus botones. */}
      <div className="flex w-fit border border-control bg-inset">
        {THEME_PREFERENCES.map((option) => {
          const checked = option === value;
          const id = `${name}-${option}`;
          return (
            <label
              key={option}
              htmlFor={id}
              title={labels[option]}
              className={cn(
                'relative grid size-8 cursor-pointer place-items-center border-r border-border last:border-r-0',
                'transition-colors duration-150 ease-hm-out',
                checked
                  ? 'bg-amber text-on-amber'
                  : 'text-text-2 hover:bg-amber/10 hover:text-foreground',
                'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
              )}
            >
              <input
                id={id}
                type="radio"
                name={name}
                value={option}
                checked={checked}
                onChange={(event) => {
                  onChange(option, event.currentTarget.parentElement ?? event.currentTarget);
                }}
                className="sr-only"
              />
              <svg
                aria-hidden
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="square"
                className="size-4"
              >
                {ICONS[option]}
              </svg>
              <span className="sr-only">{labels[option]}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
