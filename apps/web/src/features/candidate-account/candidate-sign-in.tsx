'use client';

import Link from 'next/link';
import { motion, useReducedMotion } from 'motion/react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { emailSchema, type CandidateAuthErrorCode, type Locale } from '@hiremind/shared';
import {
  AuthDivider,
  Button,
  Checkbox,
  GoogleSignInLink,
  Icon,
  Notice,
  Skeleton,
  TextField,
} from '@hiremind/ui';
import { candidateAccountApi, candidateGoogleHref } from '@/lib/api/candidate-account';
import { isApiError } from '@/lib/api/errors';

export interface CandidateSignInProps {
  readonly returnTo: string | null;
  readonly error: CandidateAuthErrorCode | null;
  readonly deleted: boolean;
}

type Phase = { kind: 'form' } | { kind: 'sending' } | { kind: 'sent'; email: string };

// Una sola consulta de proveedores por carga de página.
let providersRequest: Promise<boolean> | null = null;
function googleAvailable(): Promise<boolean> {
  providersRequest ??= candidateAccountApi
    .providers()
    .then((value) => value.google)
    .catch(() => {
      providersRequest = null;
      return false;
    });
  return providersRequest;
}

/**
 * Entrada a la cuenta de candidato: Google o link mágico por correo, sin contraseñas. La casilla
 * de la política solo es obligatoria para crear la cuenta: con Google se envía si está marcada y,
 * si la cuenta no existía y falta, la API vuelve con consent_required.
 */
export function CandidateSignIn({ returnTo, error, deleted }: CandidateSignInProps) {
  const t = useTranslations('candidateAccount.signIn');
  const locale = useLocale() as Locale;
  const reduce = useReducedMotion();
  const uid = useId();
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; consent?: string }>({});
  const [failure, setFailure] = useState<'rate' | 'network' | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  const [google, setGoogle] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    void googleAvailable().then((value) => {
      if (active) setGoogle(value);
    });
    return () => {
      active = false;
    };
  }, []);

  const focusOnMount = (node: HTMLHeadingElement | null) => {
    node?.focus();
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFailure(null);
    const next: { email?: string; consent?: string } = {};
    if (!emailSchema.safeParse(email).success) next.email = t('errors.email');
    if (!consent) next.consent = t('errors.consent');
    setErrors(next);
    if (next.email || next.consent) {
      document.getElementById(next.email ? `${uid}-email` : `${uid}-consent`)?.focus();
      return;
    }
    setPhase({ kind: 'sending' });
    try {
      await candidateAccountApi.requestMagicLink({ email, locale, returnTo });
      setPhase({ kind: 'sent', email: email.trim().toLowerCase() });
    } catch (cause) {
      setFailure(isApiError(cause) && cause.status === 429 ? 'rate' : 'network');
      setPhase({ kind: 'form' });
    }
  };

  const sending = phase.kind === 'sending';

  return (
    <div className="relative border border-candidate/45 bg-panel">
      <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-candidate" />
      {phase.kind === 'sent' ? (
        // "Enviado" solo existe en el cliente: motion nunca llega al HTML SSR (CSP sin style).
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={reduce ? { duration: 0 } : { duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          className="space-y-5 px-6 py-8 sm:px-8"
        >
          <span className="inline-flex size-12 items-center justify-center border border-candidate/60 text-candidate">
            <Icon name="mailCheck" size={24} />
          </span>
          <h2
            ref={focusOnMount}
            tabIndex={-1}
            className="font-condensed text-3xl font-medium focus:outline-none"
          >
            {t('sentTitle')}
          </h2>
          <p className="text-text-2">
            {t.rich('sentBody', {
              email: phase.email,
              strong: (chunks) => <strong className="font-medium text-foreground">{chunks}</strong>,
            })}
          </p>
          <ul className="space-y-2 border-l border-candidate/40 pl-4 text-sm text-text-2">
            <li>{t('sentStep1')}</li>
            <li>{t('sentStep2')}</li>
          </ul>
          <p className="text-sm text-text-3">{t('sentSpam')}</p>
          <Button
            variant="ghost"
            size="sm"
            className="-ml-3"
            onClick={() => {
              setPhase({ kind: 'form' });
            }}
          >
            {t('sentRetry')}
          </Button>
        </motion.div>
      ) : (
        <form
          noValidate
          onSubmit={(event) => void onSubmit(event)}
          aria-labelledby={`${uid}-title`}
          className="space-y-6 px-6 py-7 sm:px-8"
        >
          <header className="space-y-1">
            <h2 id={`${uid}-title`} className="font-condensed text-2xl font-medium">
              {t('panelTitle')}
            </h2>
            <p className="text-sm text-text-3">{t('panelLead')}</p>
          </header>

          {deleted ? <Notice tone="pass">{t('deleted')}</Notice> : null}
          {error ? (
            <Notice tone={error === 'google_cancelled' ? 'info' : 'fail'}>
              {t(`errors.google.${error}`)}
            </Notice>
          ) : null}

          <Checkbox
            id={`${uid}-consent`}
            checked={consent}
            disabled={sending}
            onChange={(event) => {
              setConsent(event.target.checked);
              if (event.target.checked) setErrors((prev) => ({ ...prev, consent: undefined }));
            }}
            label={t('consent')}
            detail={
              <>
                {t('consentDetail')}{' '}
                <Link href="/privacy" className="text-candidate underline underline-offset-4">
                  {t('consentLink')}
                </Link>
              </>
            }
            error={errors.consent}
          />

          {google === null ? (
            <div aria-hidden className="space-y-6">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="mx-auto h-3 w-24" />
            </div>
          ) : google ? (
            <div className="space-y-6">
              <GoogleSignInLink
                href={candidateGoogleHref({ consent, locale, returnTo })}
                label={t('google')}
              />
              <AuthDivider label={t('or')} />
            </div>
          ) : null}

          <TextField
            id={`${uid}-email`}
            type="email"
            label={t('email')}
            autoComplete="email"
            inputMode="email"
            value={email}
            maxLength={254}
            disabled={sending}
            hint={t('emailHint')}
            onChange={(event) => {
              setEmail(event.target.value);
            }}
            {...(errors.email ? { error: errors.email } : {})}
          />

          {failure ? (
            <Notice tone="fail" role="alert">
              {t(`failures.${failure}`)}
            </Notice>
          ) : null}

          <Button type="submit" className="w-full" loading={sending}>
            <Icon name="send" />
            {sending ? t('sending') : t('submit')}
          </Button>
        </form>
      )}
    </div>
  );
}
