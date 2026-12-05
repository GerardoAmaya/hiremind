import { cn } from '../cn';

/** Redes que se enlazan desde la página de una empresa. */
export type SocialNetworkName = 'linkedin' | 'github' | 'x' | 'instagram';

/**
 * Glifo de cada red: su abreviatura en Plex Mono dentro de un cuadro de línea fina (el vocabulario
 * de Mission Control, como las marcas de categoría). Sin logos de terceros ni emojis; el nombre de
 * la red va siempre al lado como texto.
 */
const GLYPH: Record<SocialNetworkName, string> = {
  linkedin: 'in',
  github: 'gh',
  x: 'x',
  instagram: 'ig',
};

export interface SocialLinkItem {
  readonly network: SocialNetworkName;
  /** URL ya validada (https y dominio de la red); el componente no la revisa. */
  readonly href: string;
  /** Nombre visible de la red ("LinkedIn"). */
  readonly label: string;
}

export interface SocialLinksProps {
  readonly items: readonly SocialLinkItem[];
  /** Nombre accesible de la lista ("Redes de TechTeam"). */
  readonly label: string;
  /** Texto para lectores de pantalla: el enlace abre otra pestaña. */
  readonly newTabLabel: string;
  readonly className?: string | undefined;
}

/**
 * Enlaces a las redes de una empresa: glifo + nombre, en una fila que se parte. Abren en otra
 * pestaña con rel="noopener noreferrer nofollow" (la empresa los escribió; no se respaldan). El
 * acento es el de la marca (dentro de [data-careers-brand]; fuera, el ámbar). Sin enlaces no pinta
 * nada.
 */
export function SocialLinks({ items, label, newTabLabel, className }: SocialLinksProps) {
  if (items.length === 0) return null;
  return (
    <ul aria-label={label} className={cn('flex flex-wrap gap-x-5 gap-y-2', className)}>
      {items.map((item) => (
        <li key={item.network}>
          <a
            href={item.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="group inline-flex min-h-6 items-center gap-2 text-sm text-text-2 underline-offset-4 transition-colors duration-150 ease-hm-out hover:text-foreground"
          >
            <span
              aria-hidden
              className="inline-flex size-6 items-center justify-center border border-border font-mono text-[0.6875rem] lowercase leading-none text-brand-text transition-colors duration-150 ease-hm-out group-hover:border-brand-mark"
            >
              {GLYPH[item.network]}
            </span>
            <span className="group-hover:underline">{item.label}</span>
            <span className="sr-only"> {newTabLabel}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
