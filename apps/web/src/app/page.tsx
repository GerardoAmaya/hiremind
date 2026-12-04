import Link from 'next/link';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { buttonVariants, HudFrame, MonoLabel } from '@hiremind/ui';

const ROUNDS = ['r1', 'r2', 'r3', 'r4'] as const;

export default async function HomePage() {
  // Render por petición: la CSP usa un nonce distinto en cada respuesta.
  await connection();
  const t = await getTranslations('landing');
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center gap-10 px-6 py-16">
      <header className="flex items-center justify-between">
        <MonoLabel className="text-amber-text">{t('brand')}</MonoLabel>
        <MonoLabel>{t('build')}</MonoLabel>
      </header>

      <section className="space-y-5">
        <h1 className="font-condensed text-5xl font-semibold tracking-tight text-foreground sm:text-7xl">
          {t('titleLead')}
          <br />
          <span className="text-amber-text">{t('titleAccent')}</span>
        </h1>
        <p className="max-w-xl text-lg text-text-2">{t('lede')}</p>
      </section>

      <HudFrame className="grid divide-y divide-border sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {ROUNDS.map((round) => (
          <div key={round} className="space-y-1 p-5">
            <MonoLabel className="text-amber-text">{round.toUpperCase()}</MonoLabel>
            <p className="font-condensed text-xl font-medium">{t(`rounds.${round}.name`)}</p>
            <p className="font-mono text-xs text-text-3">{t(`rounds.${round}.detail`)}</p>
          </div>
        ))}
      </HudFrame>

      <div className="flex flex-wrap items-center gap-4">
        <Link href="/login" className={buttonVariants({ size: 'lg' })}>
          {t('cta')}
        </Link>
        <MonoLabel>{t('latency')}</MonoLabel>
      </div>
    </main>
  );
}
