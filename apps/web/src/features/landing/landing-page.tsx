import Link from 'next/link';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import {
  buttonVariants,
  cn,
  Icon,
  type IconName,
  MonoLabel,
  PhoneFrame,
  ScrollReveal,
  TerminalLog,
  type TerminalLine,
} from '@hiremind/ui';
import { LocaleSwitch } from '@/features/auth/locale-switch';
import { ThemePreferenceSwitch } from '@/features/theme/theme-preference';
import { DemoLauncher } from './demo-launcher';
import { FlowTimeline } from './flow-timeline';
import { HeroConversation, type HeroLabels } from './hero-conversation';
import { SampleReplay } from './sample-replay';

export const REPO_URL = 'https://github.com/GerardoAmaya/hiremind';

const SECURITY = [
  'owasp',
  'isolation',
  'auth',
  'consent',
  'delete',
  'retention',
  'signed',
  'logs',
] as const;
const STACK = [
  'Next.js',
  'NestJS',
  'PostgreSQL · Neon',
  'Prisma',
  'Cloud Tasks',
  'Gemini Live',
  'Groq',
  'Claude',
  'Three.js · TalkingHead',
  'Cloudflare R2',
  'GitHub Actions',
  'Vercel',
  'Cloud Run',
] as const;

/**
 * Teléfonos de la sección móvil, en orden de lectura. El punto de la leyenda sigue el código de
 * color del sistema: cian para lo que ve el candidato, ámbar para lo del reclutador.
 */
const PHONES = [
  { id: 'careers', src: '/landing/phone-empleos.webp', side: 'left', tone: 'candidate' },
  { id: 'room', src: '/landing/phone-sala.webp', side: 'center', tone: 'candidate' },
  { id: 'report', src: '/landing/phone-informe.webp', side: 'right', tone: 'recruiter' },
] as const;

/**
 * Landing pública: la puerta del portafolio. Servidor salvo tres islas de cliente (botón del demo,
 * línea de tiempo y entrevista de ejemplo), que reciben solo los textos que usan. Sin 3D en la
 * carga inicial: el avatar es un video pregrabado que solo corre a la vista; el resto es CSS.
 */
export async function LandingPage({
  signedIn,
  turnstileSiteKey,
}: {
  signedIn: boolean;
  turnstileSiteKey?: string | undefined;
}) {
  const t = await getTranslations('landing');
  const messages = await getMessages();
  // Solo los namespaces que usan las islas: el resto de la app no viaja en esta página.
  const clientMessages = { landing: messages.landing, common: messages.common };

  const securityLines: TerminalLine[] = SECURITY.map((id) => ({
    id,
    tag: t(`security.items.${id}.tag`),
    text: t(`security.items.${id}.text`),
    status: 'ok',
  }));

  return (
    <NextIntlClientProvider messages={clientMessages}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-amber focus:px-3 focus:py-2 focus:text-on-amber"
      >
        {t('skip')}
      </a>
      <header className="sticky top-0 z-30 border-b border-border bg-background/95">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          {/* "#top" sube al inicio de la página (el HTML lo resuelve aunque no exista ese id). */}
          <a href="#top" className="label-mono flex items-center gap-2 text-amber-text">
            <span aria-hidden className="size-2 bg-amber" />
            HireMind AI
          </a>
          <nav aria-label={t('nav.label')} className="hidden items-center gap-6 md:flex">
            {(['flow', 'sample', 'security'] as const).map((id) => (
              <a
                key={id}
                href={`#${id}`}
                className="font-mono text-xs uppercase tracking-[0.12em] text-text-2 hover:text-amber-text"
              >
                {t(`nav.${id}`)}
              </a>
            ))}
          </nav>
          <div className="flex items-center gap-3">
            <div className="hidden items-center gap-3 sm:flex">
              <ThemePreferenceSwitch />
              <LocaleSwitch />
            </div>
            <Link
              href={signedIn ? '/app' : '/login'}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              {signedIn ? t('nav.console') : t('nav.login')}
            </Link>
          </div>
        </div>
      </header>

      <main id="main" className="mx-auto max-w-6xl px-4 sm:px-6">
        {/* Hero */}
        <section
          aria-labelledby="hero-title"
          className="grid grid-cols-1 gap-10 py-14 sm:py-20 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-center"
        >
          <div className="space-y-7">
            <MonoLabel className="text-amber-text">{t('eyebrow')}</MonoLabel>
            <h1
              id="hero-title"
              className="text-balance font-condensed text-5xl font-semibold leading-[0.95] tracking-tight sm:text-7xl"
            >
              {t('titleLead')} <span className="text-amber-text">{t('titleAccent')}</span>
            </h1>
            <p className="max-w-xl text-lg text-text-2">{t('lede')}</p>
            <DemoLauncher
              turnstileSiteKey={turnstileSiteKey}
              secondary={
                <Link
                  href={signedIn ? '/app' : '/login'}
                  className={buttonVariants({ variant: 'outline', size: 'lg' })}
                >
                  {signedIn ? t('nav.console') : t('heroLogin')}
                </Link>
              }
            />
            <ul className="flex flex-wrap gap-x-5 gap-y-2 font-mono text-xs text-text-3">
              <li>· {t('facts.noSignup')}</li>
              <li>· {t('facts.fictional')}</li>
              <li>· {t('facts.liveRound')}</li>
            </ul>
          </div>
          <HeroConsole
            labels={{
              live: t('hero.live'),
              room: t('hero.room'),
              interviewer: t('hero.interviewer'),
              question: t('hero.question'),
              candidate: t('hero.candidate'),
              answer: t('hero.answer'),
              notesTitle: t('hero.notes.title'),
              note1: t('hero.notes.n1'),
              note2: t('hero.notes.n2'),
              note3: t('hero.notes.n3'),
              noteMissing: t('hero.notes.missing'),
              notesFooter: t('hero.notes.footer'),
            }}
          />
        </section>

        {/* Flujo */}
        <section id="flow" aria-labelledby="flow-title" className="scroll-mt-20 space-y-6 py-14">
          <SectionHead
            index="01"
            id="flow-title"
            eyebrow={t('flow.eyebrow')}
            title={t('flow.title')}
            lede={t('flow.lede')}
          />
          <FlowTimeline />
        </section>

        {/* Entrevista de ejemplo */}
        <section
          id="sample"
          aria-labelledby="sample-title"
          className="scroll-mt-20 space-y-6 py-14"
        >
          <SectionHead
            index="02"
            id="sample-title"
            eyebrow={t('sample.eyebrow')}
            title={t('sample.title')}
            lede={t('sample.lede')}
          />
          <SampleReplay />
        </section>

        {/* En el teléfono */}
        <section aria-labelledby="mobile-title" className="scroll-mt-20 py-14">
          <SectionHead
            index="03"
            id="mobile-title"
            eyebrow={t('mobile.eyebrow')}
            title={t('mobile.title')}
            lede={t('mobile.lede')}
            icon="smartphone"
            align="center"
          />
          <div className="relative">
            {/* Luz ámbar detrás de los aparatos: los despega de la cuadrícula. */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-[12%] -z-10 mx-auto h-3/4 max-w-4xl bg-[radial-gradient(closest-side,color-mix(in_oklab,var(--hm-amber)_9%,transparent),transparent)]"
            />
            {/* Tres capturas reales en móvil. Hasta md es un carrusel con imán: la sala de Lucía
                va primero y las otras asoman a los lados. Desde md, las tres juntas: la del centro
                al frente y las laterales solapadas, giradas y un poco más abajo. */}
            <div
              role="group"
              aria-label={t('mobile.gallery')}
              tabIndex={0}
              className="-mx-4 mt-10 flex snap-x snap-mandatory gap-4 overflow-x-auto px-[max(14vw,calc(50vw-150px))] pb-6 pt-2 [scrollbar-width:none] sm:-mx-6 md:mx-0 md:mt-14 md:justify-center md:gap-0 md:overflow-visible md:px-0 md:pb-16"
            >
              {PHONES.map(({ id, src, side, tone }) => (
                <figure
                  key={id}
                  data-reveal="card"
                  className={cn(
                    'w-[72vw] max-w-[300px] shrink-0 snap-center md:w-[250px] lg:w-[290px]',
                    side === 'center' && 'z-10 order-first md:order-none',
                    side === 'left' && 'md:-mr-8 md:translate-y-10 md:[--hm-reveal-index:1]',
                    side === 'right' && 'md:-ml-8 md:translate-y-10 md:[--hm-reveal-index:2]',
                  )}
                >
                  <PhoneFrame
                    className={cn(
                      side === 'left' && 'md:-rotate-6 md:scale-90',
                      side === 'right' && 'md:rotate-6 md:scale-90',
                    )}
                  >
                    <PhoneShot src={src} alt={t(`mobile.alt.${id}`)} />
                  </PhoneFrame>
                  {/* Las laterales bajan 2.5rem: la leyenda del centro baja lo mismo y quedan en línea. */}
                  <figcaption
                    className={cn(
                      'label-mono mt-5 flex items-center justify-center gap-2 text-text-2',
                      side === 'center' && 'md:mt-[3.75rem]',
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn('size-1.5', tone === 'candidate' ? 'bg-candidate' : 'bg-amber')}
                    />
                    {t(`mobile.caption.${id}`)}
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        {/* Seguridad y privacidad */}
        <section
          id="security"
          aria-labelledby="security-title"
          className="grid grid-cols-1 scroll-mt-20 gap-8 py-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start"
        >
          <SectionHead
            index="04"
            id="security-title"
            eyebrow={t('security.eyebrow')}
            title={t('security.title')}
            lede={t('security.lede')}
          />
          <TerminalLog
            label={t('security.terminalLabel')}
            lines={securityLines}
            prompt={t('security.prompt')}
            animated={false}
          />
        </section>

        {/* Cierre */}
        <section
          aria-labelledby="cta-title"
          className="my-14 flex flex-col gap-6 border border-amber/60 bg-panel p-6 sm:p-10 lg:flex-row lg:items-center lg:justify-between"
        >
          <div className="space-y-2">
            <h2
              id="cta-title"
              className="text-balance font-condensed text-3xl font-semibold sm:text-4xl"
            >
              {t('closing.title')}
            </h2>
            <p className="max-w-xl text-text-2">{t('closing.body')}</p>
          </div>
          <DemoLauncher turnstileSiteKey={turnstileSiteKey} size="md" className="shrink-0" />
        </section>
      </main>

      {/* Revela títulos y teléfonos al entrar en pantalla (mejora progresiva, sin estilos inline). */}
      <ScrollReveal />

      <footer className="border-t border-border">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <div className="space-y-3">
            <p className="label-mono text-amber-text">HireMind AI</p>
            <p className="text-sm text-text-2">{t('footer.about')}</p>
            <a
              href={REPO_URL}
              rel="noopener noreferrer"
              target="_blank"
              className="inline-flex items-center gap-2 font-mono text-xs text-foreground underline-offset-4 hover:text-amber-text hover:underline"
            >
              <GithubGlyph />
              {t('footer.repo')}
              <span className="sr-only">{t('footer.newTab')}</span>
            </a>
          </div>
          <div className="space-y-3">
            <p className="label-mono text-text-3">{t('footer.stack')}</p>
            <ul className="flex flex-wrap gap-2">
              {STACK.map((item) => (
                <li
                  key={item}
                  className="border border-border px-2 py-1 font-mono text-xs text-text-2"
                >
                  {item}
                </li>
              ))}
            </ul>
            <p className="font-mono text-xs text-text-3">
              {t('footer.legal')} ·{' '}
              <Link
                href="/privacy"
                className="underline-offset-4 hover:text-amber-text hover:underline"
              >
                {t('footer.privacy')}
              </Link>
            </p>
          </div>
        </div>
      </footer>
    </NextIntlClientProvider>
  );
}

/**
 * Captura dentro del marco de teléfono. <img> a propósito: next/image con `fill` escribe estilos
 * en línea y la CSP de la app solo admite estilos con nonce. Son WebP de unos 55 KB al doble del
 * ancho en que se muestran (nítidas en pantallas de alta densidad) y cargan en diferido porque la
 * sección queda debajo del primer pantallazo.
 */
function PhoneShot({ src, alt }: { src: string; alt: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- next/image (fill) rompería la CSP de estilos
    <img
      src={src}
      alt={alt}
      width={780}
      height={1688}
      loading="lazy"
      decoding="async"
      className="absolute inset-0 size-full object-cover object-top"
    />
  );
}

function SectionHead({
  index,
  id,
  eyebrow,
  title,
  lede,
  icon,
  align = 'start',
}: {
  index: string;
  id: string;
  eyebrow: string;
  title: string;
  lede: string;
  icon?: IconName;
  align?: 'start' | 'center';
}) {
  return (
    <div
      data-reveal="block"
      className={cn('max-w-2xl space-y-3', align === 'center' && 'mx-auto text-center')}
    >
      <p
        className={cn(
          'label-mono flex items-center gap-2 text-amber-text',
          align === 'center' && 'justify-center',
        )}
      >
        {icon !== undefined && <Icon name={icon} size={14} />}
        {`${index} // ${eyebrow}`}
      </p>
      <h2
        id={id}
        className="text-balance font-condensed text-4xl font-semibold leading-tight tracking-tight sm:text-5xl"
      >
        {title}
      </h2>
      <p className="text-pretty text-text-2">{lede}</p>
    </div>
  );
}

/** Consola del hero: sala en vivo + evidencia STAR. Lucía es un video corto (sin WebGL ni 3D). */
function HeroConsole({ labels }: { labels: HeroLabels }) {
  return (
    <div aria-hidden>
      <HeroConversation labels={labels} />
    </div>
  );
}

function GithubGlyph() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-current">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}
