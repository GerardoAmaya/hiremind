'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, buttonVariants, MonoLabel, Notice } from '@hiremind/ui';
import type { TicketErrorKind } from '@/lib/api/behavioral';
import { CANDIDATE_HOME } from '@/lib/candidate/token';
import type { RecoveryDecision, RoomOutcome } from '@/lib/voice/room';

export function TicketError({
  kind,
  organization,
}: {
  kind: TicketErrorKind;
  organization: string;
}) {
  const t = useTranslations('behavioral.ticketError');
  return (
    <Notice tone={kind === 'rate_limited' ? 'warn' : 'fail'}>{t(kind, { organization })}</Notice>
  );
}

/**
 * Cierre sin éxito de una llamada de voz: corte de conexión, cuota agotada o micrófono caído.
 * Tras un corte, `checkRecovery` le pregunta a la API si quedan reconexiones (cada ronda tiene su
 * propio resumen: conductual en GET /candidate/interview, defensa en GET /candidate/defense).
 */
export function Outcome({
  outcome,
  organization,
  starting,
  ticketError,
  checkRecovery,
  onReconnect,
  onBackToCheck,
}: {
  outcome: RoomOutcome;
  organization: string;
  starting: boolean;
  ticketError: TicketErrorKind | null;
  checkRecovery: (signal: AbortSignal) => Promise<RecoveryDecision>;
  onReconnect: () => void;
  onBackToCheck: () => void;
}) {
  const t = useTranslations('behavioral.outcome');
  const [decision, setDecision] = useState<RecoveryDecision | 'checking'>('checking');

  useEffect(() => {
    if (outcome.kind !== 'dropped') return;
    const controller = new AbortController();
    checkRecovery(controller.signal)
      .then(setDecision)
      .catch(() => {
        // Sin red se ofrece reconectar: el ticket responde 409 si ya no se puede.
        if (!controller.signal.aborted) setDecision('reconnect');
      });
    return () => {
      controller.abort();
    };
  }, [outcome, checkRecovery]);

  if (outcome.kind === 'quota') {
    return (
      <Panel tone="fail" title={t('quotaTitle')} body={t('quotaBody', { organization })} back />
    );
  }
  if (outcome.kind === 'mic') {
    return (
      <Panel tone="fail" title={t('micTitle')} body={t(`micBody.${outcome.error}`)}>
        <Button onClick={onBackToCheck}>{t('backToCheck')}</Button>
      </Panel>
    );
  }
  if (decision === 'checking') {
    return (
      <p role="status" className="label-mono text-text-3">
        {t('checking')}
      </p>
    );
  }
  if (decision === 'finished') {
    return <Panel tone="pass" title={t('savedTitle')} body={t('savedBody')} back />;
  }
  if (decision === 'contact') {
    return (
      <Panel tone="fail" title={t('contactTitle')} body={t('contactBody', { organization })} back />
    );
  }
  return (
    <Panel
      tone="warn"
      title={t('droppedTitle')}
      body={t(
        `droppedBody.${outcome.reason === 'provider_error' || outcome.reason === 'provider_unavailable' ? 'provider' : 'network'}`,
      )}
    >
      {ticketError ? <TicketError kind={ticketError} organization={organization} /> : null}
      <Button size="lg" onClick={onReconnect} loading={starting} className="w-full sm:w-auto">
        {starting ? t('reconnecting') : t('reconnect')}
      </Button>
    </Panel>
  );
}

export function Panel({
  tone,
  title,
  body,
  back = false,
  children,
}: {
  tone: 'pass' | 'warn' | 'fail';
  title: string;
  body: string;
  back?: boolean;
  children?: ReactNode;
}) {
  const t = useTranslations('behavioral');
  return (
    <div
      className="space-y-4 border border-border bg-panel p-5"
      role={tone === 'fail' ? 'alert' : 'status'}
    >
      <p className="font-condensed text-2xl font-semibold">{title}</p>
      <p className="text-text-2">{body}</p>
      {children ? <div className="space-y-3">{children}</div> : null}
      {back ? (
        <Link href={CANDIDATE_HOME} className={buttonVariants({ variant: 'outline' })}>
          {t('backHome')}
        </Link>
      ) : null}
    </div>
  );
}

/** Mensaje de pantalla completa (sesión inválida, ronda cerrada, sin reconexiones). */
export function Message({
  label,
  title,
  body,
  back = false,
}: {
  label: string;
  title: string;
  body: string;
  back?: boolean;
}) {
  const t = useTranslations('behavioral');
  return (
    <div className="space-y-5">
      <MonoLabel className="block text-amber-text">{label}</MonoLabel>
      <h1 className="font-condensed text-3xl font-semibold sm:text-4xl">{title}</h1>
      <p className="text-text-2">{body}</p>
      {back ? (
        <Link href={CANDIDATE_HOME} className={buttonVariants({ variant: 'outline' })}>
          {t('backHome')}
        </Link>
      ) : null}
    </div>
  );
}
