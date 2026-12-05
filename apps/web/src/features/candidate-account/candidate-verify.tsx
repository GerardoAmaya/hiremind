'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import {
  candidateTokenRequestSchema,
  sanitizeCandidateReturnTo,
  type CandidateMagicLinkPreview,
} from '@hiremind/shared';
import { Button, Checkbox, Icon, Notice, SignalLock, Skeleton } from '@hiremind/ui';
import { candidateAccountApi } from '@/lib/api/candidate-account';
import { isApiError } from '@/lib/api/errors';
import { setCandidateSession } from '@/lib/candidate/session';
import { CANDIDATE_PRIVACY_PATH, CANDIDATE_SIGN_IN_PATH } from '@/lib/candidate/paths';
import { useHashToken } from '@/lib/careers/hash-token';

/** Token del link mágico (va en el fragmento #, nunca llega a servidores ni logs). */
export function parseCandidateHashToken(hash: string): string | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const parsed = candidateTokenRequestSchema.shape.token.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

type Phase = 'ready' | 'working' | 'invalid' | 'failed';
/** Vista previa del link: undefined mientras carga; null si falló la red (se puede confirmar). */
type Preview = CandidateMagicLinkPreview | null | undefined;

/**
 * Canje del link mágico. No se canjea solo al abrir la página: los escáneres de correo abren
 * links y gastarían el único uso. Antes del clic muestra a qué correo (enmascarado) entra, para
 * que un link ajeno no meta a nadie en la cuenta de otra persona (login CSRF). Si la cuenta es
 * nueva y el link se pidió sin la casilla, pide aceptar la política aquí.
 */
export function CandidateVerify() {
  const t = useTranslations('candidateAccount.verify');
  const ts = useTranslations('candidateAccount.signIn');
  const uid = useId();
  const token = useHashToken(parseCandidateHashToken);
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>('ready');
  const [preview, setPreview] = useState<Preview>(undefined);
  const [consent, setConsent] = useState(false);
  const [consentError, setConsentError] = useState<string | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (phase === 'invalid' || phase === 'failed') heading.current?.focus();
  }, [phase]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    candidateAccountApi
      .previewMagicLink(token)
      .then((value) => {
        if (active) setPreview(value);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isApiError(error) && error.status === 400) setPhase('invalid');
        else setPreview(null);
      });
    return () => {
      active = false;
    };
  }, [token]);

  if (token === undefined) {
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-5 w-full" />
      </div>
    );
  }

  const consentRequired = preview?.consentRequired === true;

  const run = async () => {
    if (!token) return;
    if (consentRequired && !consent) {
      setConsentError(t('consentError'));
      document.getElementById(`${uid}-consent`)?.focus();
      return;
    }
    setPhase('working');
    try {
      const verified = await candidateAccountApi.verifyMagicLink(token, consent);
      setCandidateSession({ account: verified.account });
      router.replace(sanitizeCandidateReturnTo(verified.returnTo) ?? '/candidate/profile');
    } catch (error) {
      setPhase(isApiError(error) && error.status === 400 ? 'invalid' : 'failed');
    }
  };

  if (token === null || phase === 'invalid') {
    return (
      <div className="space-y-5">
        <span className="inline-flex size-12 items-center justify-center border border-fail/60 text-fail">
          <Icon name="warning" size={22} />
        </span>
        <h1
          ref={heading}
          tabIndex={-1}
          className="font-condensed text-4xl font-semibold focus:outline-none"
        >
          {t('invalidTitle')}
        </h1>
        <p className="max-w-[52ch] text-text-2">{t('invalidBody')}</p>
        <Link
          href={CANDIDATE_SIGN_IN_PATH}
          className="inline-flex h-10 items-center gap-2 border border-candidate/60 px-4 text-sm text-candidate hover:bg-candidate/10"
        >
          <Icon name="send" />
          {t('retry')}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SignalLock tone="candidate" />
      <h1
        ref={heading}
        tabIndex={-1}
        className="font-condensed text-4xl font-semibold focus:outline-none sm:text-5xl"
      >
        {t('title')}
      </h1>
      <p className="max-w-[52ch] text-lg text-text-2">{t('body')}</p>

      {/* A qué cuenta entra: el correo enmascarado del link, antes de cualquier clic. */}
      <div
        className="max-w-[52ch] space-y-2 border-l-2 border-candidate/60 py-1 pl-4"
        aria-live="polite"
        aria-busy={preview === undefined}
      >
        {preview === undefined ? (
          <>
            <span className="sr-only">{t('asLoading')}</span>
            <Skeleton className="h-5 w-64" />
          </>
        ) : preview ? (
          <p className="text-text-2" data-testid="verify-as">
            {t.rich('as', {
              email: preview.email,
              strong: (chunks) => (
                <strong className="font-mono font-medium text-foreground">{chunks}</strong>
              ),
            })}
          </p>
        ) : null}
        <p className="text-sm text-text-3">{t('notMe')}</p>
      </div>

      {consentRequired ? (
        <div className="max-w-[52ch] space-y-3">
          <Notice tone="info">{t('consentNeeded')}</Notice>
          <Checkbox
            id={`${uid}-consent`}
            checked={consent}
            disabled={phase === 'working'}
            onChange={(event) => {
              setConsent(event.target.checked);
              if (event.target.checked) setConsentError(undefined);
            }}
            label={ts('consent')}
            detail={
              <>
                {ts('consentDetail')}{' '}
                <Link
                  href={CANDIDATE_PRIVACY_PATH}
                  className="text-candidate underline underline-offset-4"
                >
                  {ts('consentLink')}
                </Link>
              </>
            }
            error={consentError}
          />
        </div>
      ) : null}

      {phase === 'failed' ? (
        <Notice tone="fail" role="alert">
          {t('failed')}
        </Notice>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="lg"
          loading={phase === 'working'}
          disabled={preview === undefined}
          onClick={() => void run()}
        >
          <Icon name="userCheck" />
          {phase === 'working' ? t('working') : t('action')}
        </Button>
        <Link
          href={CANDIDATE_SIGN_IN_PATH}
          className="inline-flex h-12 items-center px-3 text-sm text-text-2 underline-offset-4 hover:text-foreground hover:underline"
        >
          {t('notMeAction')}
        </Link>
      </div>
    </div>
  );
}
