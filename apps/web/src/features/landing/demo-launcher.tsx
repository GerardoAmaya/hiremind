'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type ReactNode } from 'react';
import { Button, cn, Notice } from '@hiremind/ui';
import { demoApi } from '@/lib/api/demo';
import { isApiError } from '@/lib/api/errors';
import { demoStartProblem, type DemoStartProblem } from '@/lib/demo/demo';
import { getTurnstileToken } from '@/lib/demo/turnstile';

/** Evento que pide a la entrevista de ejemplo de la landing que empiece a reproducirse. */
export const PLAY_SAMPLE_EVENT = 'hm:play-sample';

export function playSample(): void {
  window.dispatchEvent(new Event(PLAY_SAMPLE_EVENT));
}

type LaunchState =
  { status: 'idle' } | { status: 'starting' } | { status: 'error'; problem: DemoStartProblem };

/**
 * Botón principal "Probar el demo (2 min)": crea la empresa demo (POST /demo/start), que deja la
 * sesión iniciada, y entra a la consola. Si no se puede (cuota, capacidad, demo apagado), lo dice
 * en claro y ofrece la entrevista de ejemplo pregrabada, que no gasta nada.
 */
export function DemoLauncher({
  turnstileSiteKey,
  size = 'lg',
  className,
  secondary,
  align = 'start',
}: {
  turnstileSiteKey?: string | undefined;
  size?: 'md' | 'lg';
  className?: string;
  /** Acción junto al botón principal; por defecto, el enlace a la entrevista de ejemplo. */
  secondary?: ReactNode;
  /** 'center' centra la fila de acciones (cierre de la landing). */
  align?: 'start' | 'center';
}) {
  const t = useTranslations('landing.demo');
  const locale = useLocale();
  const router = useRouter();
  const noticeId = useId();
  const captchaRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<LaunchState>({ status: 'idle' });

  const start = async () => {
    setState({ status: 'starting' });
    try {
      let turnstileToken: string | undefined;
      if (turnstileSiteKey && captchaRef.current) {
        // Si el desafío no carga se intenta igual: la API decide (captcha_failed si lo exige).
        turnstileToken = await getTurnstileToken(turnstileSiteKey, captchaRef.current).catch(
          () => undefined,
        );
      }
      await demoApi.start({ locale, ...(turnstileToken ? { turnstileToken } : {}) });
      router.push('/app');
    } catch (error) {
      const problem = demoStartProblem(isApiError(error) ? error.code : 'internal');
      setState({ status: 'error', problem });
      requestAnimationFrame(() => document.getElementById(noticeId)?.focus());
    }
  };

  const starting = state.status === 'starting';
  const problem = state.status === 'error' ? state.problem : null;
  const canRetry = problem === 'retry' || problem === 'captcha';

  return (
    <div className={cn('space-y-3', className)}>
      <div
        className={cn('flex flex-wrap items-center gap-3', align === 'center' && 'justify-center')}
      >
        <Button
          size={size}
          onClick={() => void start()}
          loading={starting}
          aria-describedby={problem ? noticeId : undefined}
        >
          {starting ? t('starting') : problem && canRetry ? t('retry') : t('cta')}
        </Button>
        {secondary ?? (
          <a
            href="#sample"
            onClick={playSample}
            className="font-mono text-xs uppercase tracking-[0.12em] text-text-2 underline-offset-4 hover:text-amber-text hover:underline"
          >
            {t('watchSample')} →
          </a>
        )}
      </div>
      <div ref={captchaRef} />
      <div aria-live="polite">
        {starting ? <p className="label-mono text-text-3">{t('startingDetail')}</p> : null}
        {problem ? (
          <Notice
            id={noticeId}
            tone={problem === 'retry' || problem === 'captcha' ? 'fail' : 'warn'}
          >
            <p className="font-medium">{t(`problems.${problem}.title`)}</p>
            <p className="mt-1 text-text-2">{t(`problems.${problem}.body`)}</p>
            <a
              href="#sample"
              onClick={playSample}
              className="mt-2 inline-block font-mono text-xs uppercase tracking-[0.12em] text-amber-text underline underline-offset-4"
            >
              {t('fallback')}
            </a>
          </Notice>
        ) : null}
      </div>
    </div>
  );
}
