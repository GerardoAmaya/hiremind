import Link from 'next/link';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import {
  buttonVariants,
  cn,
  CountUp,
  Icon,
  type IconName,
  PhoneFrame,
  ScrollReveal,
  TerminalLog,
  type TerminalLine,
  WindowFrame,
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
  { id: 'careers', side: 'left', tone: 'candidate' },
  { id: 'room', side: 'center', tone: 'candidate' },
  { id: 'report', side: 'right', tone: 'recruiter' },
] as const;

/** Cifras del proceso (las mismas que cuenta el resto de la página). */
const STATS = [
  { id: 'stages', value: 5 },
  { id: 'roles', value: 6 },
  { id: 'stories', value: 3 },
  { id: 'languages', value: 2 },
] as const;

/** Ancho de página y márgenes laterales: cada banda lo aplica a su contenido. */
const CONTAINER = 'mx-auto w-full max-w-6xl px-4 sm:px-6';

/**
 * Landing pública: la puerta del portafolio. Servidor salvo las islas de cliente (botón del demo,
 * línea de tiempo, entrevista de ejemplo y consola del hero), que reciben solo los textos que usan.
 * Sin 3D en la carga inicial: el avatar es un video pregrabado que solo corre a la vista; el
 * ambiente (luces, brillo del titular, marcatextos) es CSS y las capturas cargan en diferido.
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
        <div className={cn(CONTAINER, 'flex h-14 items-center justify-between gap-4')}>
          {/* "#top" sube al inicio de la página (el HTML lo resuelve aunque no exista ese id). */}
          <a href="#top" className="label-mono flex items-center gap-2 text-amber-text">
            <span aria-hidden className="size-2 bg-amber" />
            HireMind AI
          </a>
          <nav aria-label={t('nav.label')} className="hidden items-center gap-6 lg:flex">
            {(['flow', 'product', 'sample', 'security'] as const).map((id) => (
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

      <main id="main">
        {/* Hero: dos luces derivan detrás de la cuadrícula; el contenido va encima. */}
        <div className="relative isolate overflow-hidden">
          <div aria-hidden className="hm-aurora -z-10">
            <span className="hm-aurora-amber" />
            <span className="hm-aurora-cyan" />
          </div>
          <section
            aria-labelledby="hero-title"
            className={cn(
              CONTAINER,
              'grid grid-cols-1 gap-10 py-14 sm:py-24 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-center',
            )}
          >
            <div className="hm-stagger space-y-7">
              <p className="label-mono inline-flex items-center gap-2.5 border border-border bg-panel px-3 py-1.5 text-amber-text">
                <span aria-hidden className="relative flex size-1.5">
                  <span className="absolute inline-flex size-full animate-hm-ping bg-amber opacity-75 motion-reduce:hidden" />
                  <span className="relative size-1.5 bg-amber" />
                </span>
                {t('eyebrow')}
              </p>
              <h1
                id="hero-title"
                className="text-balance font-condensed text-5xl font-semibold leading-[0.95] tracking-tight sm:text-7xl"
              >
                {t('titleLead')} <span className="hm-shimmer-text">{t('titleAccent')}</span>
              </h1>
              <p className="max-w-xl text-pretty text-lg text-text-2">
                {t.rich('lede', {
                  mark: (chunks) => <span className="hm-marker">{chunks}</span>,
                })}
              </p>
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
        </div>

        {/* Cifras: franja de telemetría entre el hero y el recorrido. */}
        <div className="border-y border-border bg-panel">
          <dl className={cn(CONTAINER, 'grid grid-cols-2 md:grid-cols-4')}>
            {STATS.map(({ id, value }, index) => (
              <div
                key={id}
                className={cn(
                  'flex flex-col-reverse gap-1 px-1 py-6 md:px-6 md:py-7',
                  index > 0 && 'md:border-l md:border-border',
                  index % 2 === 1 && 'max-md:border-l max-md:border-border max-md:pl-5',
                  index > 1 && 'max-md:border-t max-md:border-border',
                )}
              >
                <dt>
                  <span className="label-mono block text-amber-text">{t(`stats.${id}.label`)}</span>
                  <span className="mt-1 block text-sm text-text-2">{t(`stats.${id}.note`)}</span>
                </dt>
                <dd className="font-condensed text-5xl font-semibold leading-none tracking-tight tabular-nums sm:text-6xl">
                  <CountUp value={value} mode="css" />
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div className={CONTAINER}>
          {/* Flujo */}
          <section id="flow" aria-labelledby="flow-title" className="scroll-mt-20 space-y-6 py-20">
            <SectionHead
              index="01"
              id="flow-title"
              eyebrow={t('flow.eyebrow')}
              title={t('flow.title')}
              lede={t('flow.lede')}
            />
            <FlowTimeline />
          </section>

          {/* Por dentro: capturas reales de la consola, en ventanas. */}
          <section id="product" aria-labelledby="product-title" className="scroll-mt-20 py-20">
            <SectionHead
              index="02"
              id="product-title"
              eyebrow={t('product.eyebrow')}
              title={t('product.title')}
              lede={t('product.lede')}
            />
            <div className="mt-14 space-y-24">
              {/* Informe: texto arriba en dos columnas, captura a todo el ancho. */}
              <div>
                <div data-reveal="block" className="grid gap-6 lg:grid-cols-12 lg:gap-12">
                  <FeatureText
                    className="lg:col-span-6"
                    icon="report"
                    eyebrow={t('product.report.eyebrow')}
                    title={t('product.report.title')}
                    body={t('product.report.body')}
                  />
                  <FeaturePoints
                    className="lg:col-span-5 lg:col-start-8 lg:self-end"
                    points={[
                      t('product.report.p1'),
                      t('product.report.p2'),
                      t('product.report.p3'),
                    ]}
                  />
                </div>
                <WindowFrame
                  data-reveal="card"
                  title={t('product.report.window')}
                  className="mt-8 lg:mt-10"
                >
                  <Shot name="report" alt={t('product.report.alt')} width={1600} height={1115} />
                </WindowFrame>
              </div>

              {/* Historias STAR: captura a la izquierda, texto a la derecha. */}
              <div className="grid items-center gap-8 lg:grid-cols-12 lg:gap-12">
                <WindowFrame
                  data-reveal="card"
                  title={t('product.star.window')}
                  className="lg:col-span-8"
                >
                  <Shot name="star" alt={t('product.star.alt')} width={1762} height={1428} />
                </WindowFrame>
                <div data-reveal="block" className="space-y-5 max-lg:order-first lg:col-span-4">
                  <FeatureText
                    icon="mic"
                    eyebrow={t('product.star.eyebrow')}
                    title={t('product.star.title')}
                    body={t('product.star.body')}
                  />
                  <FeaturePoints
                    tone="candidate"
                    points={[t('product.star.p1'), t('product.star.p2')]}
                  />
                </div>
              </div>

              {/* Code review: texto a la izquierda, diff a la derecha. */}
              <div className="grid items-center gap-8 lg:grid-cols-12 lg:gap-12">
                <div data-reveal="block" className="space-y-5 lg:col-span-4">
                  <FeatureText
                    icon="code"
                    eyebrow={t('product.review.eyebrow')}
                    title={t('product.review.title')}
                    body={t('product.review.body')}
                  />
                  <FeaturePoints points={[t('product.review.p1'), t('product.review.p2')]} />
                </div>
                <WindowFrame
                  data-reveal="card"
                  title={t('product.review.window')}
                  className="lg:col-span-8"
                >
                  <Shot name="diff" alt={t('product.review.alt')} width={1762} height={1440} />
                </WindowFrame>
              </div>

              {/* Tests ocultos y rúbrica: dos ventanas más chicas, cada una con su pie. */}
              <div className="grid gap-8 md:grid-cols-2">
                {(
                  [
                    { id: 'tests', height: 1606 },
                    { id: 'rubric', height: 1768 },
                  ] as const
                ).map(({ id, height }, index) => (
                  <div
                    key={id}
                    data-reveal="card"
                    className={cn('space-y-4', index === 1 && 'md:[--hm-reveal-index:1]')}
                  >
                    <WindowFrame title={t(`product.${id}.window`)}>
                      <Shot
                        name={id === 'rubric' ? 'review' : id}
                        alt={t(`product.${id}.alt`)}
                        width={1450}
                        height={height}
                      />
                    </WindowFrame>
                    <p className="flex gap-2.5 text-sm text-text-2">
                      <span aria-hidden className="mt-[0.45rem] size-1.5 shrink-0 bg-amber" />
                      {t(`product.${id}.caption`)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Entrevista de ejemplo */}
          <section
            id="sample"
            aria-labelledby="sample-title"
            className="scroll-mt-20 space-y-6 py-20"
          >
            <SectionHead
              index="03"
              id="sample-title"
              eyebrow={t('sample.eyebrow')}
              title={t('sample.title')}
              lede={t('sample.lede')}
            />
            <SampleReplay />
          </section>

          {/* En el teléfono */}
          <section aria-labelledby="mobile-title" className="scroll-mt-20 py-20">
            <SectionHead
              index="04"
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
                {PHONES.map(({ id, side, tone }) => (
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
                      <PhoneShot name={id} alt={t(`mobile.alt.${id}`)} />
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
                        className={cn(
                          'size-1.5',
                          tone === 'candidate' ? 'bg-candidate' : 'bg-amber',
                        )}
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
            className="grid grid-cols-1 scroll-mt-20 gap-8 py-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start"
          >
            <SectionHead
              index="05"
              id="security-title"
              eyebrow={t('security.eyebrow')}
              title={t('security.title')}
              lede={t('security.lede')}
            />
            <div data-reveal="card">
              <TerminalLog
                label={t('security.terminalLabel')}
                lines={securityLines}
                prompt={t('security.prompt')}
                animated={false}
              />
            </div>
          </section>
        </div>

        {/* Cierre: centrado, con una luz ámbar que respira detrás. */}
        <div className="relative isolate overflow-hidden border-t border-border">
          <div aria-hidden className="hm-aurora hm-aurora-full -z-10">
            <span className="hm-aurora-center" />
          </div>
          <section
            aria-labelledby="cta-title"
            data-reveal="block"
            className={cn(CONTAINER, 'flex flex-col items-center gap-6 py-24 text-center sm:py-32')}
          >
            <p className="label-mono text-amber-text">{t('closing.eyebrow')}</p>
            <h2
              id="cta-title"
              className="max-w-3xl text-balance font-condensed text-5xl font-semibold leading-[0.98] tracking-tight sm:text-6xl"
            >
              {t('closing.title')}
            </h2>
            <p className="max-w-xl text-pretty text-lg text-text-2">{t('closing.body')}</p>
            <DemoLauncher turnstileSiteKey={turnstileSiteKey} align="center" className="mt-2" />
            <ul className="flex flex-wrap justify-center gap-x-5 gap-y-2 font-mono text-xs text-text-3">
              <li>· {t('facts.noSignup')}</li>
              <li>· {t('facts.fictional')}</li>
              <li>· {t('facts.liveRound')}</li>
            </ul>
          </section>
        </div>
      </main>

      {/* Revela títulos, capturas y teléfonos al entrar en pantalla (mejora progresiva, sin estilos inline). */}
      <ScrollReveal />

      <footer className="border-t border-border">
        <div
          className={cn(CONTAINER, 'grid gap-8 py-10 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]')}
        >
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
            <ul data-reveal="stagger" className="flex flex-wrap gap-2">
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
 * Captura de la consola dentro de una ventana: cuatro variantes (móvil o escritorio, tema oscuro o
 * claro) y solo se descarga la que se ve (las demás están en display: none y cargan en diferido).
 * <img> a propósito: next/image escribe estilos en línea y la CSP solo admite estilos con nonce.
 */
function Shot({
  name,
  alt,
  width,
  height,
}: {
  name: string;
  alt: string;
  width: number;
  height: number;
}) {
  return (
    <>
      <div className="md:hidden">
        {(['dark', 'light'] as const).map((theme) => (
          // eslint-disable-next-line @next/next/no-img-element -- next/image rompería la CSP de estilos
          <img
            key={theme}
            src={`/landing/shot-${name}-m-${theme}.webp`}
            alt={alt}
            width={780}
            height={1400}
            loading="lazy"
            decoding="async"
            className={cn('h-auto w-full', theme === 'dark' ? 'hm-shot-dark' : 'hm-shot-light')}
          />
        ))}
      </div>
      <div className="hidden md:block">
        {(['dark', 'light'] as const).map((theme) => (
          // eslint-disable-next-line @next/next/no-img-element -- next/image rompería la CSP de estilos
          <img
            key={theme}
            src={`/landing/shot-${name}-${theme}.webp`}
            alt={alt}
            width={width}
            height={height}
            loading="lazy"
            decoding="async"
            className={cn('h-auto w-full', theme === 'dark' ? 'hm-shot-dark' : 'hm-shot-light')}
          />
        ))}
      </div>
    </>
  );
}

/**
 * Captura dentro del marco de teléfono, en el tema de la página. <img> a propósito (ver Shot). Son
 * WebP de unos 50 KB al doble del ancho en que se muestran (nítidas en pantallas de alta densidad).
 */
function PhoneShot({ name, alt }: { name: string; alt: string }) {
  return (
    <>
      {(['dark', 'light'] as const).map((theme) => (
        // eslint-disable-next-line @next/next/no-img-element -- next/image (fill) rompería la CSP de estilos
        <img
          key={theme}
          src={`/landing/phone-${name}-${theme}.webp`}
          alt={alt}
          width={780}
          height={1688}
          loading="lazy"
          decoding="async"
          className={cn(
            'absolute inset-0 size-full object-cover object-top',
            theme === 'dark' ? 'hm-shot-dark' : 'hm-shot-light',
          )}
        />
      ))}
    </>
  );
}

/** Texto de una función de la sección "por dentro": etiqueta con ícono, título y párrafo. */
function FeatureText({
  icon,
  eyebrow,
  title,
  body,
  className,
}: {
  icon: IconName;
  eyebrow: string;
  title: string;
  body: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <p className="label-mono flex items-center gap-2 text-amber-text">
        <Icon name={icon} size={14} />
        {eyebrow}
      </p>
      <h3 className="mt-3 text-balance font-condensed text-3xl font-semibold leading-tight tracking-tight">
        {title}
      </h3>
      <p className="mt-3 text-pretty text-text-2">{body}</p>
    </div>
  );
}

/** Lista corta de hechos con marca cuadrada (ámbar; cian cuando habla de lo que dijo el candidato). */
function FeaturePoints({
  points,
  tone = 'amber',
  className,
}: {
  points: readonly string[];
  tone?: 'amber' | 'candidate';
  className?: string;
}) {
  return (
    <ul className={cn('space-y-2.5 text-sm', className)}>
      {points.map((point) => (
        <li key={point} className="flex gap-2.5">
          <span
            aria-hidden
            className={cn(
              'mt-[0.45rem] size-1.5 shrink-0',
              tone === 'candidate' ? 'bg-candidate' : 'bg-amber',
            )}
          />
          <span className="text-pretty">{point}</span>
        </li>
      ))}
    </ul>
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
    <div aria-hidden className="hm-float">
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
