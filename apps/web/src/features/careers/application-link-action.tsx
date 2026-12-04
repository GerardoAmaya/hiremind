'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Button, Icon, Notice, SignalLock, Skeleton } from '@hiremind/ui';
import { careersApi } from '@/lib/api/careers';
import { ApiError } from '@/lib/api/errors';
import { useHashToken } from '@/lib/careers/hash-token';

type Phase =
  | { kind: 'ready' }
  | { kind: 'working' }
  | { kind: 'confirmed'; org: string; job: string }
  | { kind: 'deleted' }
  | { kind: 'invalid' }
  | { kind: 'failed' };

/** 400 = link inválido o vencido; lo demás (red, 429, 5xx) se puede reintentar. */
function failurePhase(error: unknown): Phase {
  return error instanceof ApiError && error.status === 400
    ? { kind: 'invalid' }
    : { kind: 'failed' };
}

/**
 * Acción de un link del correo de aplicación: confirmar el correo o borrar los datos. Nunca se
 * ejecuta sola al abrir la página (los escáneres de correo abren links): pide un clic.
 */
export function ApplicationLinkAction({ action }: { action: 'confirm' | 'delete' }) {
  const t = useTranslations(action === 'confirm' ? 'careers.confirm' : 'careers.delete');
  const tl = useTranslations('careers.link');
  const token = useHashToken();
  const [phase, setPhase] = useState<Phase>({ kind: 'ready' });
  const heading = useRef<HTMLHeadingElement>(null);

  // Al cambiar de estado, el foco va al nuevo título (lectores de pantalla y teclado).
  useEffect(() => {
    if (phase.kind !== 'ready' && phase.kind !== 'working') heading.current?.focus();
  }, [phase.kind]);

  if (token === undefined) {
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-5 w-full" />
      </div>
    );
  }

  const run = async () => {
    if (!token) return;
    setPhase({ kind: 'working' });
    try {
      if (action === 'confirm') {
        const result = await careersApi.confirm(token);
        setPhase({ kind: 'confirmed', org: result.organizationName, job: result.jobTitle });
      } else {
        await careersApi.deleteData(token);
        setPhase({ kind: 'deleted' });
      }
    } catch (error) {
      setPhase(failurePhase(error));
    }
  };

  if (token === null || phase.kind === 'invalid') {
    return (
      <div className="space-y-4">
        <span className="inline-flex size-12 items-center justify-center border border-fail/60 text-fail">
          <Icon name="warning" size={22} />
        </span>
        <h1
          ref={heading}
          tabIndex={-1}
          className="font-condensed text-4xl font-semibold focus:outline-none"
        >
          {tl('invalidTitle')}
        </h1>
        <p className="max-w-[52ch] text-text-2">{tl('invalidBody')}</p>
      </div>
    );
  }

  if (phase.kind === 'confirmed') {
    return (
      <div className="space-y-6">
        <SignalLock tone="candidate" />
        <h1
          ref={heading}
          tabIndex={-1}
          className="font-condensed text-4xl font-semibold focus:outline-none sm:text-5xl"
        >
          {t('doneTitle')}
        </h1>
        <p className="max-w-[52ch] text-lg text-text-2">
          {t.rich('doneBody', {
            job: phase.job,
            org: phase.org,
            strong: (chunks) => <strong className="font-medium text-foreground">{chunks}</strong>,
          })}
        </p>
        <ol className="space-y-2 border-l border-candidate/40 pl-4 text-sm text-text-2">
          <li>{t('next1')}</li>
          <li>{t('next2')}</li>
        </ol>
      </div>
    );
  }

  if (phase.kind === 'deleted') {
    return (
      <div className="space-y-6">
        <SignalLock tone="amber" />
        <h1
          ref={heading}
          tabIndex={-1}
          className="font-condensed text-4xl font-semibold focus:outline-none"
        >
          {t('doneTitle')}
        </h1>
        <p className="max-w-[52ch] text-text-2">{t('doneBody')}</p>
      </div>
    );
  }

  const working = phase.kind === 'working';
  return (
    <div className="space-y-6">
      <h1 className="font-condensed text-4xl font-semibold sm:text-5xl">{t('title')}</h1>
      <p className="max-w-[52ch] text-lg text-text-2">{t('body')}</p>
      {phase.kind === 'failed' ? (
        <Notice tone="fail" role="alert">
          {tl('failed')}
        </Notice>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant={action === 'delete' ? 'danger' : 'primary'}
          loading={working}
          onClick={() => void run()}
        >
          <Icon name={action === 'delete' ? 'trash' : 'mailCheck'} />
          {working ? t('working') : t('cta')}
        </Button>
        {action === 'delete' ? (
          <Link
            href="/privacy"
            className="text-sm text-text-2 underline underline-offset-4 hover:text-foreground"
          >
            {t('privacyLink')}
          </Link>
        ) : null}
      </div>
    </div>
  );
}
