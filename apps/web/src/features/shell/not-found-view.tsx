import Link from 'next/link';
import { buttonVariants, cn, HudFrame, MonoLabel } from '@hiremind/ui';
import { RequestedPath } from './requested-path';

export interface NotFoundCopy {
  readonly code: string;
  readonly title: string;
  readonly body: string;
  readonly home: string;
}

export interface NotFoundLink {
  readonly href: string;
  readonly label: string;
}

/**
 * Página 404 de Mission Control: código en ámbar, la ruta pedida como línea de terminal, título,
 * explicación y salidas útiles (la primera es la acción principal). Sin hooks propios: la usan
 * app/not-found.tsx (servidor), los 404 de careers y la carcasa de /admin (cliente) para que una
 * ruta prohibida se vea igual que una inexistente.
 *
 * `inset`: dentro de un marco que ya tiene barra y pie (careers), sin ocupar toda la pantalla.
 */
export function NotFoundView({
  copy,
  links,
  after,
  inset = false,
}: {
  copy: NotFoundCopy;
  /** Salidas antes del inicio (p. ej. "Ver las vacantes de la empresa": la acción principal). */
  links?: readonly NotFoundLink[];
  /** Salidas después del inicio (secundarias). */
  after?: readonly NotFoundLink[];
  inset?: boolean;
}) {
  const exits: NotFoundLink[] = [
    ...(links ?? []),
    { href: '/', label: copy.home },
    ...(after ?? []),
  ];
  const Wrapper = inset ? 'div' : 'main';
  return (
    <Wrapper
      className={cn(
        'mx-auto flex max-w-xl flex-col justify-center px-6',
        inset ? 'min-h-[60vh] py-16' : 'min-h-screen py-16',
      )}
    >
      <HudFrame lockOn className="space-y-6 p-8 sm:p-10">
        <div className="space-y-2">
          <MonoLabel className="text-amber-text">{copy.code}</MonoLabel>
          <RequestedPath status="404" />
        </div>
        <div className="space-y-3">
          <h1 className="text-balance font-condensed text-4xl font-semibold tracking-tight sm:text-5xl">
            {copy.title}
          </h1>
          <p className="text-pretty text-text-2">{copy.body}</p>
        </div>
        <div className="flex flex-wrap gap-3 pt-1">
          {exits.map((exit, index) => (
            <Link
              key={exit.href}
              href={exit.href}
              className={buttonVariants({ variant: index === 0 ? 'primary' : 'outline' })}
            >
              {exit.label}
            </Link>
          ))}
        </div>
      </HudFrame>
    </Wrapper>
  );
}
