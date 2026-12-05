'use client';

import Link from 'next/link';
import { motion, useReducedMotion } from 'motion/react';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { APPLICATION_MOTIVATION_MAX, type CandidateSession, type Locale } from '@hiremind/shared';
import { Button, Checkbox, Icon, Notice, TextArea } from '@hiremind/ui';
import { candidateAccountApi } from '@/lib/api/candidate-account';
import { isApiError } from '@/lib/api/errors';
import { careersPath } from '@/lib/api/careers';
import { getTurnstileToken } from '@/lib/demo/turnstile';
import { initialsOf, signInHref } from '@/lib/candidate/paths';

export interface AccountApplyPanelProps {
  readonly session: CandidateSession;
  readonly slug: string;
  readonly jobId: string;
  readonly jobTitle: string;
  readonly orgName: string;
  readonly consentVersion: string;
  readonly turnstileSiteKey?: string | undefined;
  readonly onGuest: () => void;
}

type Failure = 'captcha' | 'rate' | 'gone' | 'invalid' | 'session' | 'network';
type Phase = 'form' | 'sending' | 'sent' | 'already';

function failureOf(error: unknown): Failure {
  if (!isApiError(error)) return 'network';
  if (error.code === 'captcha_failed') return 'captcha';
  if (error.status === 401) return 'session';
  if (error.status === 404) return 'gone';
  if (error.status === 429) return 'rate';
  if (error.status === 400) return 'invalid';
  return 'network';
}

/**
 * "Aplicar con mi perfil": la aplicación sale con el nombre, el correo verificado y el CV de la
 * cuenta. Igual que como invitado: casilla de consentimiento para esta empresa, motivación opcional,
 * Turnstile y límites; sin correo de confirmación (el correo de la cuenta ya está verificado).
 */
export function AccountApplyPanel({
  session,
  slug,
  jobId,
  jobTitle,
  orgName,
  consentVersion,
  turnstileSiteKey,
  onGuest,
}: AccountApplyPanelProps) {
  const t = useTranslations('candidateAccount.apply');
  const ta = useTranslations('careers.apply');
  const locale = useLocale() as Locale;
  const reduce = useReducedMotion();
  const uid = useId();
  const { account } = session;
  const [motivation, setMotivation] = useState('');
  const [consent, setConsent] = useState(false);
  const [consentError, setConsentError] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [phase, setPhase] = useState<Phase>('form');
  const captchaRef = useRef<HTMLDivElement>(null);
  const focusOnMount = (node: HTMLHeadingElement | null) => {
    node?.focus();
  };
  // Volver a esta vacante después de subir el CV o de entrar otra vez.
  const jobPath = careersPath(slug, jobId);
  const profileHref = `/candidate/profile?${new URLSearchParams({ returnTo: jobPath }).toString()}`;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFailure(null);
    if (!consent) {
      setConsentError(ta('errors.consent'));
      document.getElementById(`${uid}-consent`)?.focus();
      return;
    }
    setPhase('sending');
    let turnstileToken: string | undefined;
    if (turnstileSiteKey && captchaRef.current) {
      turnstileToken = await getTurnstileToken(turnstileSiteKey, captchaRef.current).catch(
        () => undefined,
      );
    }
    try {
      await candidateAccountApi.apply(slug, jobId, {
        consentVersion,
        motivation,
        locale,
        turnstileToken,
      });
      setPhase('sent');
    } catch (error) {
      if (isApiError(error) && error.status === 409) {
        setPhase('already');
        return;
      }
      setFailure(failureOf(error));
      setPhase('form');
    }
  };

  if (phase === 'sent' || phase === 'already') {
    return (
      <Frame>
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={reduce ? { duration: 0 } : { duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          className="space-y-5 px-6 py-8"
        >
          <span className="inline-flex size-12 items-center justify-center border border-candidate/60 text-candidate">
            <Icon name={phase === 'sent' ? 'check' : 'inbox'} size={24} />
          </span>
          <h2
            ref={focusOnMount}
            tabIndex={-1}
            className="font-condensed text-3xl font-medium focus:outline-none"
          >
            {phase === 'sent' ? t('sentTitle') : t('alreadyTitle')}
          </h2>
          <p className="text-text-2">
            {phase === 'sent'
              ? t.rich('sentBody', {
                  title: jobTitle,
                  org: orgName,
                  strong: (chunks) => (
                    <strong className="font-medium text-foreground">{chunks}</strong>
                  ),
                })
              : t('alreadyBody')}
          </p>
          <Link
            href="/candidate/applications"
            className="inline-flex h-10 items-center gap-2 border border-candidate/60 px-4 text-sm text-candidate hover:bg-candidate/10"
          >
            <Icon name="inbox" />
            {t('toApplications')}
          </Link>
        </motion.div>
      </Frame>
    );
  }

  const sending = phase === 'sending';

  return (
    <Frame>
      <form
        noValidate
        onSubmit={(event) => void onSubmit(event)}
        aria-labelledby={`${uid}-title`}
        className="space-y-6 px-6 py-7"
        data-testid="account-apply"
      >
        <header className="space-y-1">
          <h2 id={`${uid}-title`} className="font-condensed text-2xl font-medium">
            {t('title')}
          </h2>
          <p className="text-sm text-text-3">{jobTitle}</p>
        </header>

        <section aria-label={t('asYou')} className="border border-border bg-inset">
          <div className="flex items-center gap-3 px-4 py-3">
            <span
              aria-hidden
              className="inline-flex size-10 shrink-0 items-center justify-center bg-candidate/15 font-mono text-sm text-candidate"
            >
              {initialsOf(account.name)}
            </span>
            <div className="min-w-0">
              <p className="truncate font-medium">{account.name}</p>
              <p className="truncate font-mono text-xs text-text-3">{account.email}</p>
            </div>
          </div>
          <p className="flex items-center gap-2 border-t border-border px-4 py-2.5 text-sm">
            {account.hasCv ? (
              <>
                <Icon name="file" className="text-candidate" />
                <span className="text-text-2">{t('cvReady')}</span>
              </>
            ) : (
              <>
                <Icon name="warning" className="text-amber-text" />
                <span className="text-text-2">{t('cvMissing')}</span>
              </>
            )}
            <Link
              href={profileHref}
              className="ml-auto shrink-0 text-candidate underline-offset-4 hover:underline"
            >
              {account.hasCv ? t('editProfile') : t('uploadCv')}
            </Link>
          </p>
        </section>

        <TextArea
          id={`${uid}-motivation`}
          label={ta('motivation')}
          rows={4}
          value={motivation}
          maxLength={APPLICATION_MOTIVATION_MAX}
          disabled={sending}
          aside={
            <span className="font-mono text-xs tabular-nums text-text-3">
              {motivation.length}/{APPLICATION_MOTIVATION_MAX}
            </span>
          }
          onChange={(event) => {
            setMotivation(event.target.value);
          }}
        />

        <Checkbox
          id={`${uid}-consent`}
          checked={consent}
          disabled={sending}
          onChange={(event) => {
            setConsent(event.target.checked);
            if (event.target.checked) setConsentError(undefined);
          }}
          label={ta('consent', { org: orgName })}
          detail={
            <>
              {ta('consentDetail')}{' '}
              <Link href="/privacy" className="text-candidate underline underline-offset-4">
                {ta('consentLink')}
              </Link>
            </>
          }
          error={consentError}
        />

        {failure ? (
          <Notice tone="fail" role="alert">
            {t(`failures.${failure}`)}
            {failure === 'session' ? (
              <>
                {' '}
                <Link
                  href={signInHref(jobPath)}
                  className="font-medium text-foreground underline underline-offset-4"
                >
                  {t('signInAgain')}
                </Link>
              </>
            ) : null}
          </Notice>
        ) : null}

        <div ref={captchaRef} className="empty:hidden" />

        <Button type="submit" className="w-full" loading={sending} disabled={!account.hasCv}>
          <Icon name="send" />
          {sending ? ta('sending') : t('submit')}
        </Button>
        <p className="text-xs text-text-3">
          {t('noConfirm')}{' '}
          <button
            type="button"
            onClick={onGuest}
            className="text-text-2 underline underline-offset-4 hover:text-foreground"
          >
            {t('guest')}
          </button>
        </p>
      </form>
    </Frame>
  );
}

function Frame({ children }: { readonly children: ReactNode }) {
  return (
    <div className="relative border border-candidate/45 bg-panel">
      <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-candidate" />
      {children}
    </div>
  );
}
