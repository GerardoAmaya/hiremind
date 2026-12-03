import Link from 'next/link';
import { connection } from 'next/server';
import { buttonVariants, HudFrame, MonoLabel } from '@hiremind/ui';

const ROUNDS = [
  { code: 'R1', name: 'Conductual', detail: 'Voz con Lucía · STAR' },
  { code: 'R2', name: 'Reto técnico', detail: '3 HUs · 60 min · tests ocultos' },
  { code: 'R3', name: 'Code review', detail: 'Diff verificado línea a línea' },
  { code: 'R4', name: 'Defensa', detail: 'Voz con Jason · tu propio código' },
];

export default async function HomePage() {
  // Render por petición: la CSP usa un nonce distinto en cada respuesta.
  await connection();
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center gap-10 px-6 py-16">
      <header className="flex items-center justify-between">
        <MonoLabel className="text-amber-text">HireMind // Mission Control</MonoLabel>
        <MonoLabel>Build F0 · Fundaciones</MonoLabel>
      </header>

      <section className="space-y-5">
        <h1 className="font-condensed text-5xl font-semibold tracking-tight text-foreground sm:text-7xl">
          La entrevista técnica,
          <br />
          <span className="text-amber-text">con evidencia.</span>
        </h1>
        <p className="max-w-xl text-lg text-text-2">
          Avatares por voz, un reto real con tests ocultos y un informe donde cada puntaje cita su
          línea de código o su minuto de audio.
        </p>
      </section>

      <HudFrame className="grid divide-y divide-border sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {ROUNDS.map((round) => (
          <div key={round.code} className="space-y-1 p-5">
            <MonoLabel className="text-amber-text">{round.code}</MonoLabel>
            <p className="font-condensed text-xl font-medium">{round.name}</p>
            <p className="font-mono text-xs text-text-3">{round.detail}</p>
          </div>
        ))}
      </HudFrame>

      <div className="flex flex-wrap items-center gap-4">
        <Link href="/lab/voice" className={buttonVariants({ size: 'lg' })}>
          Probar la voz en vivo
        </Link>
        <MonoLabel>Prueba de latencia · meta ≤ 1 s</MonoLabel>
      </div>
    </main>
  );
}
