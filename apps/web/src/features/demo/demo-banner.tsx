'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { DEMO_LIVE_ROUND_SECONDS, DEMO_LIVE_ROUNDS_PER_VISITOR } from '@hiremind/shared';
import { Button, buttonVariants, cn, Notice } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useTours } from '@/features/tour/tour-provider';
import { demoApi } from '@/lib/api/demo';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import {
  bannerCollapsedKey,
  formatRemaining,
  isSafeCandidatePath,
  secondsUntil,
} from '@/lib/demo/demo';
import { useDemo } from './demo-context';

/** Reloj de pared que avanza cada segundo (solo en el cliente). */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, []);
  return now;
}

function readCollapsed(organizationId: string): boolean {
  try {
    return window.sessionStorage.getItem(bannerCollapsedKey(organizationId)) === '1';
  } catch {
    return false;
  }
}

function writeCollapsed(organizationId: string, collapsed: boolean): void {
  try {
    if (collapsed) window.sessionStorage.setItem(bannerCollapsedKey(organizationId), '1');
    else window.sessionStorage.removeItem(bannerCollapsedKey(organizationId));
  } catch {
    // Almacenamiento bloqueado: el banner simplemente vuelve a abrirse al recargar.
  }
}

/**
 * Banda fija del demo: tiempo que le queda a la empresa demo, rondas en vivo restantes, el
 * recorrido guiado y la ronda en vivo (o la grabación de ejemplo cuando ya se usó). Se puede plegar
 * a una píldora; nunca desaparece del todo mientras la demo existe.
 */
export function DemoBanner({ organizationId }: { organizationId: string }) {
  const t = useTranslations('demo.banner');
  const apiErrorText = useApiErrorText();
  const demo = useDemo();
  const { start, activeId } = useTours();
  const now = useNow();
  const [collapsed, setCollapsed] = useState(() => readCollapsed(organizationId));
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<ApiErrorCode | null>(null);

  if (!demo) return null;
  const left = secondsUntil(demo.expiresAt, now);
  const expired = left === 0;
  const remaining = demo.info?.liveRound.remaining ?? null;
  const total = DEMO_LIVE_ROUNDS_PER_VISITOR;
  const liveSeconds = demo.info?.liveRound.limitSeconds ?? DEMO_LIVE_ROUND_SECONDS;
  const sampleHref = demo.info
    ? `/app/interviews/${encodeURIComponent(demo.info.sampleInterviewId)}#behavioral-round`
    : null;
  const roundsUsed = remaining === 0;

  const toggle = (next: boolean) => {
    setCollapsed(next);
    writeCollapsed(organizationId, next);
  };

  const openLiveRound = async () => {
    setError(null);
    setOpening(true);
    // La pestaña se abre en el mismo gesto del clic (si no, el navegador la bloquea) y luego
    // se dirige al link; sin opener para que la nueva página no controle esta.
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    try {
      const link = await demoApi.liveRoundLink();
      if (!isSafeCandidatePath(link.candidatePath)) throw new Error('unexpected path');
      if (tab) tab.location.href = link.candidatePath;
      else window.location.assign(link.candidatePath);
    } catch (caught) {
      tab?.close();
      const code: ApiErrorCode = isApiError(caught) ? caught.code : 'invalid_response';
      if (code === 'demo_live_round_used') demo.markLiveRoundUsed();
      setError(code);
    } finally {
      setOpening(false);
    }
  };

  const clock = (
    <span role="timer" aria-label={t('timeLeftLabel')} className="font-mono tabular-nums">
      {formatRemaining(left)}
    </span>
  );

  if (collapsed) {
    return (
      <div className="mb-6 flex justify-end">
        <button
          type="button"
          onClick={() => {
            toggle(false);
          }}
          aria-expanded={false}
          className="label-mono inline-flex h-8 items-center gap-2 border border-amber/60 bg-panel px-3 text-amber-text transition-colors hover:bg-panel-raised"
        >
          <span aria-hidden className="size-1.5 bg-amber" />
          {t('pill')} · {clock}
          <span className="sr-only">{t('expand')}</span>
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label={t('label')}
      data-tour="demo-banner"
      className="relative mb-8 border border-amber/60 bg-panel"
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-amber" />
      <div className="flex flex-col gap-4 py-4 pl-6 pr-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="label-mono text-amber-text">{t('eyebrow')}</p>
          <p className="text-sm text-text-2">{t('lede')}</p>
        </div>
        <dl className="flex shrink-0 gap-6 font-mono text-xs">
          <div className="space-y-1">
            <dt className="label-mono text-text-3">{t('timeLeft')}</dt>
            <dd className={cn('text-lg', expired ? 'text-fail' : 'text-foreground')}>{clock}</dd>
          </div>
          <div className="space-y-1">
            <dt className="label-mono text-text-3">{t('liveRounds')}</dt>
            <dd className="text-lg text-candidate">
              {remaining === null ? '–' : t('roundsValue', { remaining, total })}
            </dd>
          </div>
        </dl>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              start('demo');
            }}
            disabled={activeId !== null || expired}
          >
            {t('tour')}
          </Button>
          {roundsUsed && sampleHref ? (
            <Link
              href={sampleHref}
              data-tour="demo-live"
              className={buttonVariants({ size: 'sm' })}
            >
              {t('watchSample')}
            </Link>
          ) : (
            <Button
              size="sm"
              data-tour="demo-live"
              onClick={() => void openLiveRound()}
              loading={opening}
              disabled={expired}
            >
              {t('liveRound', { minutes: Math.round(liveSeconds / 60) })}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              toggle(true);
            }}
            aria-expanded
          >
            {t('collapse')}
          </Button>
        </div>
      </div>
      {expired ? (
        <div className="border-t border-border px-6 py-3">
          <Notice tone="warn">
            {t('expired')}{' '}
            <Link href="/" className="text-amber-text underline">
              {t('backHome')}
            </Link>
          </Notice>
        </div>
      ) : error ? (
        <div className="border-t border-border px-6 py-3">
          <Notice tone={error === 'demo_live_round_used' ? 'info' : 'fail'}>
            {apiErrorText(error)}
            {error === 'demo_live_round_used' && sampleHref ? (
              <>
                {' '}
                <Link href={sampleHref} className="text-amber-text underline">
                  {t('watchSample')}
                </Link>
              </>
            ) : null}
          </Notice>
        </div>
      ) : null}
    </section>
  );
}

/**
 * Aviso para acciones que el demo bloquea (invitar correos reales, conectar GitHub): explica por
 * qué en lugar de dejar que la API responda 403.
 */
export function DemoLockNotice({ feature }: { feature: 'invites' | 'github' }) {
  const t = useTranslations('demo.locks');
  return (
    <Notice tone="info" label={t('label')}>
      {t(feature)}
    </Notice>
  );
}
