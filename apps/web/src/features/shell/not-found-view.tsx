import Link from 'next/link';
import { buttonVariants, HudFrame, MonoLabel } from '@hiremind/ui';

export interface NotFoundCopy {
  readonly code: string;
  readonly title: string;
  readonly body: string;
  readonly home: string;
}

/**
 * Página 404 neutra. Sin hooks: la usan app/not-found.tsx (servidor) y la carcasa de /admin
 * (cliente) para que una ruta prohibida se vea igual que una inexistente.
 */
export function NotFoundView({ copy }: { copy: NotFoundCopy }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6 py-16">
      <HudFrame className="space-y-5 p-8">
        <MonoLabel className="text-amber-text">{copy.code}</MonoLabel>
        <h1 className="font-condensed text-4xl font-semibold tracking-tight">{copy.title}</h1>
        <p className="text-text-2">{copy.body}</p>
        <Link href="/" className={buttonVariants({ variant: 'outline' })}>
          {copy.home}
        </Link>
      </HudFrame>
    </main>
  );
}
