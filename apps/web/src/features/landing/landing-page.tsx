import Link from 'next/link';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import {
  buttonVariants,
  HudFrame,
  MonoLabel,
  StatusChip,
  TerminalLog,
  type TerminalLine,
} from '@hiremind/ui';
import { LocaleSwitch } from '@/features/auth/locale-switch';
import { DemoLauncher } from './demo-launcher';
import { FlowTimeline } from './flow-timeline';
import { LuciaLoop } from './lucia-loop';
import { SampleReplay } from './sample-replay';

export const REPO_URL = 'https://github.com/GerardoAmaya/hiremind';

const ROLES = ['engineering', 'qa', 'product', 'accounting', 'audit', 'hr'] as const;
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
            {(['flow', 'sample', 'roles', 'security'] as const).map((id) => (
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
            <div className="hidden sm:block">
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
          className="grid gap-10 py-14 sm:py-20 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-center"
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
              grading: t('hero.grading'),
              hu1: t('hero.hu1'),
              hu2: t('hero.hu2'),
              review: t('hero.review'),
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

        {/* Roles */}
        <section id="roles" aria-labelledby="roles-title" className="scroll-mt-20 space-y-6 py-14">
          <SectionHead
            index="03"
            id="roles-title"
            eyebrow={t('roles.eyebrow')}
            title={t('roles.title')}
            lede={t('roles.lede')}
          />
          <div
            role="region"
            aria-label={t('roles.title')}
            tabIndex={0}
            className="overflow-x-auto border border-border bg-panel"
          >
            <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
              <caption className="sr-only">{t('roles.caption')}</caption>
              <thead>
                <tr className="border-b border-border bg-code">
                  {(['role', 'voice', 'challenge', 'signal'] as const).map((col) => (
                    <th
                      key={col}
                      scope="col"
                      className="label-mono px-4 py-2.5 font-normal text-code-foreground/70"
                    >
                      {t(`roles.columns.${col}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ROLES.map((role, i) => (
                  <tr key={role} className="border-b border-border align-top last:border-b-0">
                    <th scope="row" className="px-4 py-3 font-normal">
                      <span className="mr-2 font-mono text-xs text-amber-text">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <span className="font-condensed text-lg font-medium">
                        {t(`roles.items.${role}.name`)}
                      </span>
                    </th>
                    <td className="px-4 py-3 text-text-2">{t(`roles.items.${role}.voice`)}</td>
                    <td className="px-4 py-3 text-text-2">{t(`roles.items.${role}.challenge`)}</td>
                    <td className="px-4 py-3 font-mono text-xs text-text-3">
                      {t(`roles.items.${role}.signal`)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Seguridad y privacidad */}
        <section
          id="security"
          aria-labelledby="security-title"
          className="grid scroll-mt-20 gap-8 py-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start"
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

function SectionHead({
  index,
  id,
  eyebrow,
  title,
  lede,
}: {
  index: string;
  id: string;
  eyebrow: string;
  title: string;
  lede: string;
}) {
  return (
    <div className="max-w-2xl space-y-3">
      <p className="label-mono text-amber-text">{`${index} // ${eyebrow}`}</p>
      <h2
        id={id}
        className="text-balance font-condensed text-4xl font-semibold leading-tight tracking-tight sm:text-5xl"
      >
        {title}
      </h2>
      <p className="text-text-2">{lede}</p>
    </div>
  );
}

/** Consola del hero: sala en vivo + calificación. Lucía es un video corto (sin WebGL ni 3D). */
function HeroConsole({
  labels,
}: {
  labels: Record<
    | 'live'
    | 'room'
    | 'interviewer'
    | 'question'
    | 'candidate'
    | 'answer'
    | 'grading'
    | 'hu1'
    | 'hu2'
    | 'review',
    string
  >;
}) {
  return (
    <div aria-hidden className="space-y-3">
      <HudFrame className="p-5">
        <div className="flex items-center justify-between">
          <span className="label-mono text-text-3">{labels.room}</span>
          <StatusChip tone="fail" label={labels.live} live />
        </div>
        <div className="mt-5 grid grid-cols-[5rem_minmax(0,1fr)] gap-4">
          <LuciaLoop bars={9} frameClassName="w-20" />
          <div className="hm-type-in space-y-3 text-sm">
            <p className="border-l-2 border-amber pl-3">
              <span className="label-mono block text-amber-text">{labels.interviewer}</span>
              {labels.question}
            </p>
            <p className="border-l-2 border-candidate pl-3 text-text-2">
              <span className="label-mono block text-candidate">{labels.candidate}</span>
              {labels.answer}
            </p>
          </div>
        </div>
      </HudFrame>
      <div className="border border-border bg-code p-4 font-mono text-xs leading-6 text-code-foreground">
        <p className="text-code-foreground/60">$ {labels.grading}</p>
        <div className="hm-type-in">
          <p>
            <span className="text-pass">PASS</span> {labels.hu1}
          </p>
          <p>
            <span className="text-fail">FAIL</span> {labels.hu2}
          </p>
          <p>
            <span className="text-amber">REVIEW</span> {labels.review}
            <span className="ml-1 inline-block h-3 w-1.5 animate-hm-blink bg-amber align-middle" />
          </p>
        </div>
      </div>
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
