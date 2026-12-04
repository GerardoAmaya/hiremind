import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_SECONDS } from '@hiremind/shared';
import {
  CountUp,
  HudFrame,
  MonoLabel,
  SegmentedMeter,
  StatusIndicator,
  TerminalLog,
  type TerminalLine,
} from '@hiremind/ui';
import { ThemePreferenceSwitch } from '@/features/theme/theme-preference';
import { LocaleSwitch } from './locale-switch';
import { LocalClock } from './local-clock';

interface AuthShellProps {
  /** Etiqueta del paso, p. ej. "01 // Acceso". */
  readonly step: string;
  readonly headline: string;
  readonly lede: string;
  readonly children: ReactNode;
}

/**
 * Pantalla de identidad dividida: a la izquierda la consola de estado (valores reales del
 * contrato: TTL de tokens, controles activos), a la derecha el formulario dentro de un visor HUD.
 */
export async function AuthShell({ step, headline, lede, children }: AuthShellProps) {
  const t = await getTranslations('shell');
  const tc = await getTranslations('common');

  const lines: TerminalLine[] = [
    { id: 'tls', tag: 'tls', text: t('log.tls') },
    { id: 'auth', tag: 'auth', text: t('log.auth') },
    { id: 'rls', tag: 'rls', text: t('log.rls') },
    { id: 'rbac', tag: 'rbac', text: t('log.rbac') },
    { id: 'csp', tag: 'csp', text: t('log.csp') },
  ];

  return (
    <div className="grid grid-cols-1 min-h-screen lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <a
        href="#auth-form"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:bg-amber focus:px-3 focus:py-2 focus:text-on-amber"
      >
        {tc('skipToForm')}
      </a>

      {/* Consola de estado */}
      <section
        aria-label={t('panelLabel')}
        className="relative flex flex-col justify-between gap-10 border-b border-border px-6 py-6 sm:px-10 lg:border-b-0 lg:border-r lg:py-10"
      >
        <header className="flex items-center justify-between gap-4">
          <Link href="/" className="label-mono text-amber-text hover:text-foreground">
            {tc('brand')}
          </Link>
          <LocalClock label={t('clock')} />
        </header>

        <div className="hm-stagger max-w-xl space-y-6">
          <MonoLabel className="block text-amber-text">{step}</MonoLabel>
          <h1 className="text-balance font-condensed text-4xl font-semibold leading-[1.02] tracking-tight sm:text-6xl">
            {headline}
          </h1>
          <p className="max-w-md text-base text-text-2 sm:text-lg">{lede}</p>
        </div>

        <div className="hidden space-y-6 lg:block">
          <TerminalLog
            label={t('logLabel')}
            lines={lines}
            prompt={t('prompt')}
            className="border border-border p-4"
          />
          {/* La telemetría entra cuando el registro termina de imprimirse (~1.3 s): primero el
              arranque, luego las lecturas. Todo se apaga con prefers-reduced-motion. */}
          <dl className="hm-stagger grid grid-cols-3 border border-border bg-panel [--hm-stagger-base:1300ms]">
            <Readout
              label={t('telemetry.access')}
              value={t('telemetry.minutes', { value: ACCESS_TOKEN_TTL_SECONDS / 60 })}
            />
            <Readout
              label={t('telemetry.refresh')}
              value={t('telemetry.days', { value: REFRESH_TOKEN_TTL_SECONDS / 86_400 })}
            />
            <div className="space-y-2 p-4">
              <dt className="label-mono text-text-3">{t('telemetry.isolation')}</dt>
              <dd className="space-y-2">
                <CountUp
                  value={100}
                  suffix="%"
                  delayMs={1500}
                  durationMs={520}
                  className="block font-condensed text-2xl font-medium"
                />
                <SegmentedMeter
                  value={1}
                  segments={12}
                  tone="pass"
                  label={t('telemetry.isolation')}
                  animate
                  className="[--hm-meter-delay:1500ms]"
                />
              </dd>
            </div>
          </dl>
        </div>

        <footer className="hidden items-center justify-between lg:flex">
          <StatusIndicator tone="pass" live label={t('nominal')} className="text-text-2" />
          <MonoLabel>{t('build')}</MonoLabel>
        </footer>
      </section>

      {/* Formulario */}
      <section className="flex flex-col px-6 py-6 sm:px-10 lg:py-10">
        <div className="flex items-center justify-end gap-3">
          <ThemePreferenceSwitch />
          <LocaleSwitch />
        </div>
        <div className="flex flex-1 items-center justify-center py-10">
          <HudFrame id="auth-form" lockOn className="w-full max-w-md animate-hm-rise p-6 sm:p-8">
            {children}
          </HudFrame>
        </div>
      </section>
    </div>
  );
}

function Readout({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-2 border-r border-border p-4">
      <dt className="label-mono text-text-3">{label}</dt>
      <dd className="font-condensed text-2xl font-medium tabular-nums">{value}</dd>
    </div>
  );
}
